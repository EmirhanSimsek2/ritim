import { z } from 'zod';
import { dateSchema, type Course } from './model.ts';
import { foldTr } from './search.ts';
import { containsWords, nameWords } from './canvas-announcements.ts';
import { nearestYear } from './weekday-text.ts';
import { groundedSummary, groundingFacts, namesADay, numbersBacked, statesHour, type SourceMessage } from './ai-grounding.ts';

export const MAIL_SUGGESTION_KINDS = ['exam', 'deadline', 'cancellation', 'announcement'] as const;
export type MailSuggestionKind = (typeof MAIL_SUGGESTION_KINDS)[number];

export const MAIL_SUGGESTION_URGENCIES = ['high', 'normal'] as const;
export type MailSuggestionUrgency = (typeof MAIL_SUGGESTION_URGENCIES)[number];

export const MAIL_SUGGESTION_STATUSES = ['pending', 'accepted', 'dismissed'] as const;
export type MailSuggestionStatus = (typeof MAIL_SUGGESTION_STATUSES)[number];

export const SUGGESTION_SOURCES = ['mail', 'canvas'] as const;
export type SuggestionSource = (typeof SUGGESTION_SOURCES)[number];

export const MAX_MAIL_BATCH = 10;
export const MAX_MAIL_BODY_CHARS = 4_000;
/** POST /api/mail-ingest gövde sınırı (worker) — Apps Script bunun altında kalacak şekilde keser. */
export const MAX_MAIL_INGEST_BYTES = 80_000;
/** Apps Script'te mail başına bayt tavanı: MAX_MAIL_BATCH × bu değer + JSON zarfı < MAX_MAIL_INGEST_BYTES. */
export const MAX_SCRIPT_ITEM_BYTES = 7_000;

/** Clock time "HH:mm" (Europe/Istanbul), same format as `Exam.time`. */
const clockSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const mailSuggestionSchema = z.object({
  id: z.string().min(1).max(100),
  kind: z.enum(MAIL_SUGGESTION_KINDS),
  urgency: z.enum(MAIL_SUGGESTION_URGENCIES),
  courseId: z.string().min(1).max(100).nullable(),
  title: z.string().trim().min(1).max(160),
  summary: z.string().trim().max(400),
  startDate: dateSchema.nullable(),
  endDate: dateSchema.nullable(),
  /** Start (exam, class) or due time on `startDate`; null when the message gives none. */
  startTime: clockSchema.nullable().default(null),
  sender: z.string().trim().max(200),
  subject: z.string().trim().max(300),
  receivedAt: z.number().int().min(0),
  status: z.enum(MAIL_SUGGESTION_STATUSES),
  createdAt: z.number().int().min(0),
  resolvedAt: z.number().int().min(0).nullable(),
  /** Where the suggestion came from: an AGÜ mail (Apps Script) or a Canvas announcement (cron scan). */
  source: z.enum(SUGGESTION_SOURCES).default('mail'),
  /** Canvas announcement URL for `source: 'canvas'`. */
  link: z.string().max(500).nullable().default(null),
});
export type MailSuggestion = z.infer<typeof mailSuggestionSchema>;

const receivedAtSchema = z
  .union([z.number(), z.string()])
  .optional()
  .transform((val) => {
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) return Math.trunc(val);
    if (typeof val === 'string' && val.trim()) {
      const parsed = Date.parse(val);
      if (Number.isFinite(parsed) && parsed > 0) return Math.trunc(parsed);
    }
    return Date.now();
  });

export const MAX_MAIL_ATTACHMENTS = 15;
export const MAX_ATTACHMENT_NAME_CHARS = 120;

// v3.1 Paket 4: ek dosya adları (ör. "Vize_Programi.pdf") sinyal sayılır. Eski Apps Script bu alanı göndermez;
// fazla uzun/çok sayıda ad partiyi reddetmek yerine kırpılır (400 → betik partiyi atlar, mail kaybolurdu).
const attachmentsSchema = z
  .array(z.string())
  .optional()
  .transform((list) =>
    (list ?? [])
      .map((name) => name.trim().slice(0, MAX_ATTACHMENT_NAME_CHARS))
      .filter(Boolean)
      .slice(0, MAX_MAIL_ATTACHMENTS),
  );

export const mailIngestItemSchema = z.object({
  messageId: z.string().trim().min(1).max(200),
  sender: z.string().trim().max(300).default(''),
  subject: z.string().trim().max(500).default(''),
  body: z.string().max(12_000).default(''),
  attachments: attachmentsSchema,
  receivedAt: receivedAtSchema,
});
export type MailIngestItem = z.infer<typeof mailIngestItemSchema>;

// Boş `emails` listesi = nabız (yeni mail yok ama betik çalışıyor): yalnızca "Son bağlantı" zamanı güncellenir.
export const mailIngestPayloadSchema = z.union([
  z.object({ emails: z.array(mailIngestItemSchema).max(MAX_MAIL_BATCH) }),
  mailIngestItemSchema.transform((item) => ({ emails: [item] })),
]);

export { MAIL_SILENT_WARN_MS, buildMailPlanBlock, isMailSyncSilent, mailSuggestionActions } from './mail-actions.ts';

export type ExtractedMailSuggestion = {
  kind: MailSuggestionKind;
  urgency: MailSuggestionUrgency;
  courseId: string | null;
  title: string;
  summary: string;
  startDate: string | null;
  endDate: string | null;
  startTime: string | null;
};

export type PreFilterResult =
  | { relevant: false; reason: string }
  | { relevant: true; strongSignal: boolean; heuristic: ExtractedMailSuggestion };

// Türkçe sondan eklemeli: kökler `\w*` ile ekleri de kapsar (vizeler, finalleri, iptali, ödevlerinizi,
// ertelenmiştir). Eşleme `foldTr` ile katlanmış (küçük harf, ASCII) metin üzerinde yapılır.
const EXAM_RE =
  /\b(sinav\w*|vize\w*|midterm\w*|quiz\w*|butunleme\w*|exam\w*|make-?up\s+(?:exam|quiz)\w*|finaller\w*|final(?:i|in|de|da|den|dan)\b)/i;
// Yalın "final" İngilizcede sık geçer ("final project", "final decision"); yalnızca ders eşleşmesiyle sınav sayılır.
const BARE_FINAL_RE =
  /\bfinal\b(?!\s+(?:project|proje\w*|report|rapor\w*|paper|version|presentation|sunum\w*|decision|karar\w*|showcase))/i;
const DEADLINE_RE =
  /\b(odev\w*|homework\w*|assignment\w*|hw\s?\d+|proje\w*|project\w*|teslim\w*|deadline\w*|due\s+(?:date|on|by|tomorrow|today|tonight|\d)|submission\w*|rapor\w*|report\w*|lab\s+(?:rapor|odev|report|teslim)\w*)/i;
// "moved to" / "due to" gibi genel İngilizce kalıplar bilinçli olarak yok (bülten yanlış pozitifleri).
const CANCEL_RE =
  /\b(iptal\w*|cancel\w*|ertelen\w*|postpone\w*|reschedul\w*|yapilmayacak\w*|yapilamayacak\w*|derslik\s+degis\w*|saat\w*\s+degis\w*|telafi\s+ders\w*|no\s+(?:regular\s+)?(?:class|lecture|lesson|recitation)\w*|class\s+(?:is\s+)?moved|room\s+change\w*|(?:yuz\s?yuze\s+)?egitime\s+ara\s+veril\w*|face-to-face\s+(?:education|classes)\s+(?:is\s+|are\s+)?suspended|(?:online|cevrim\s?ici)\s+(?:olarak\s+)?(?:\([^)]{0,40}\)\s+)?(?:yapilacak\w*|islenecek\w*)|uzaktan\s+(?:egitim|ogretim)\w*|(?:classes|lectures)\s+will\s+be\s+(?:held\s+)?online)/i;
// Wordings lecturers really use on Canvas: "We will not have a class today", "tomorrow's class (December 8) will be
// held online", "bugün ders yok". "lecture notes will be online" and "ders yoklaması" are not class changes.
const CLASS_CHANGE_RE =
  /\b(?:(?:will\s+not|won.?t|(?:are|is)\s+not\s+going\s+to)\s+(?:have|hold)\s+(?:(?:a|any|our|the)\s+)?(?:regular\s+)?(?:class|lecture|lesson|recitation)|(?:class|lecture|lesson|course)(?:es|s)?\b(?!\s+(?:notes?|slides?|record\w*|materials?|videos?|documents?|files?))[^.!?]{0,40}\s(?:will\s+be|is|are)\s+(?:held\s+)?online|ders(?:imiz|ler|lerimiz)?\s+(?:yok(?:tur)?|olmayacak\w*|islenmeyecek\w*))\b/i;
// Kampüs etkinliği / kariyer duyurusu: ders eşleşmesi ve sınav/ödev/iptal sinyali yoksa öneri açılmaz.
const EVENT_RE =
  /\b(konser\w*|concert\w*|konferans\w*|conference\w*|soylesi\w*|seminer\w*|seminar\w*|panel\w*|webinar\w*|etkinlik\w*|events?\b|festival\w*|turnuva\w*|tournament\w*|kan\s+bagis\w*|blood\s+donation|kariyer\s+(?:gun|merkez|fuar)\w*|career\s+(?:day|center|fair)\w*|kulub\w*|club\w*|sergi\w*|exhibition\w*|tiyatro\w*|theatre\w*)/i;
const ANNOUNCE_RE =
  /\b(duyuru\w*|announcement\w*|syllabus|ders\s+not\w*|slayt\w*|slides|notlar\s+aciklandi|grades\s+posted|ders\s+program\w*|ofis\s+saat\w*|office\s+hours)\b/i;

const MONTH_MAP: Record<string, number> = {
  ocak: 1, oca: 1, january: 1, jan: 1,
  subat: 2, sub: 2, february: 2, feb: 2,
  mart: 3, mar: 3, march: 3,
  nisan: 4, nis: 4, april: 4, apr: 4,
  mayis: 5, may: 5,
  haziran: 6, haz: 6, june: 6, jun: 6,
  temmuz: 7, tem: 7, july: 7, jul: 7,
  agustos: 8, agu: 8, august: 8, aug: 8,
  eylul: 9, eyl: 9, september: 9, sep: 9, sept: 9,
  ekim: 10, october: 10, oct: 10,
  kasim: 11, kas: 11, november: 11, nov: 11,
  aralik: 12, december: 12, dec: 12,
};
// "ara" (ara sınav) ve "eki" (ek + i) yaygın Türkçe sözcükler olduğundan ay kısaltması sayılmaz.

function escapeRe(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function toIsoDate(year: number, month: number, day: number): string | null {
  if (year < 2020 || year > 2099 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const iso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return dateSchema.safeParse(iso).success ? iso : null;
}

// "Quiz 3 - 8 Ocak" is a quiz number and a date, "14.00 - 8 Ocak" a time and a date: neither is a range.
const NOT_A_LABEL =
  '(?<!\\b(?:quiz\\w*|vize\\w*|midterm|exam|final|sinav\\w*|lab|hw|odev\\w*|homework|week|hafta|proje\\w*|project|assignment|unit|chapter|bolum|grup|group|section|sube|no)[\\s#:._-]*)(?<![\\d:.,/]\\s?)';
const DASH = '\\s*[-\u2013\u2014]\\s*';

/** Day ranges whose first day carries no month: "4-8 Ocak", "January 4–8, 2027", "04-08.01.2027", "04.01-08.01.2027". */
function dayRanges(folded: string, monthNames: string, referenceDate: string): [string, string][] {
  const out: [string, string][] = [];
  const push = (d1: string, m1: number, d2: string, m2: number, yearText: string | undefined) => {
    const year = yearText ? Number(yearText) : nearestYear(m2, Number(d2), referenceDate);
    const last = toIsoDate(year, m2, Number(d2));
    const first = toIsoDate(m1 > m2 ? year - 1 : year, m1, Number(d1));
    if (first && last && first < last) out.push([first, last]);
  };
  const each = (source: string, fn: (m: RegExpMatchArray) => void) => {
    for (const m of folded.matchAll(new RegExp(source, 'g'))) fn(m);
  };
  each(`${NOT_A_LABEL}\\b([0-3]?\\d)${DASH}([0-3]?\\d)\\s+(${monthNames})\\b(?:\\s+(20\\d{2}))?`, (m) =>
    push(m[1], MONTH_MAP[m[3]], m[2], MONTH_MAP[m[3]], m[4]),
  );
  each(`\\b(${monthNames})\\s+([0-3]?\\d)${DASH}([0-3]?\\d)\\b(?![:.]\\d)(?:,?\\s+(20\\d{2}))?`, (m) =>
    push(m[2], MONTH_MAP[m[1]], m[3], MONTH_MAP[m[1]], m[4]),
  );
  each(`${NOT_A_LABEL}\\b([0-3]?\\d)${DASH}([0-3]?\\d)[./]([01]?\\d)[./](20\\d{2})\\b`, (m) =>
    push(m[1], Number(m[3]), m[2], Number(m[3]), m[4]),
  );
  each(`${NOT_A_LABEL}\\b([0-3]?\\d)[./]([01]?\\d)${DASH}([0-3]?\\d)[./]([01]?\\d)[./](20\\d{2})\\b`, (m) =>
    push(m[1], Number(m[2]), m[3], Number(m[4]), m[5]),
  );
  return out;
}

/** Metindeki ISO, GG.AA.YYYY ve Türkçe/İngilizce ay adlı tarihleri kronolojik sırada çıkarır. */
export function extractDatesFromText(text: string, referenceDate: string): string[] {
  const found = new Set<string>();
  const add = (iso: string | null) => {
    if (iso) found.add(iso);
  };

  for (const m of text.matchAll(/\b(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/g)) {
    add(toIsoDate(Number(m[1]), Number(m[2]), Number(m[3])));
  }

  for (const m of text.matchAll(/\b([0-3]?\d)[./]([01]?\d)[./](20\d{2})\b/g)) {
    add(toIsoDate(Number(m[3]), Number(m[2]), Number(m[1])));
  }

  const folded = foldTr(text);
  const monthNames = Object.keys(MONTH_MAP).join('|');
  for (const [first, last] of dayRanges(folded, monthNames, referenceDate)) {
    add(first);
    add(last);
  }
  const dayFirst = new RegExp(`\\b([0-3]?\\d)\\s+(${monthNames})(?:\\s+(20\\d{2}))?\\b`, 'g');
  for (const m of folded.matchAll(dayFirst)) {
    const day = Number(m[1]);
    const month = MONTH_MAP[m[2]];
    // Yılsız tarih: referans güne en yakın yıl (Aralık'ta "10 Ocak" ileri, Ocak'ta "28 Aralık" geri).
    const year = m[3] ? Number(m[3]) : nearestYear(month, day, referenceDate);
    add(toIsoDate(year, month, day));
  }

  const monthFirst = new RegExp(`\\b(${monthNames})\\s+([0-3]?\\d)(?:st|nd|rd|th)?(?:,?\\s+(20\\d{2}))?\\b`, 'g');
  for (const m of folded.matchAll(monthFirst)) {
    const month = MONTH_MAP[m[1]];
    const day = Number(m[2]);
    const year = m[3] ? Number(m[3]) : nearestYear(month, day, referenceDate);
    add(toIsoDate(year, month, day));
  }

  return Array.from(found).sort();
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/**
 * Clock times in the text as sorted "HH:mm": 9:15 AM, 2 PM, 14:00, "saat 14.00", "at 15.00". A dotted time needs
 * "saat" / "at" before it, otherwise "18.12" (a date) would read as a time.
 */
export function extractTimesFromText(text: string): string[] {
  const found = new Set<string>();
  const rest = foldTr(text).replace(
    /\b(1[0-2]|0?[1-9])(?:[:.]([0-5]\d))?\s?([ap])\.?m\b/g,
    (_, h: string, min: string | undefined, half: string) => {
      found.add(`${pad2((Number(h) % 12) + (half === 'p' ? 12 : 0))}:${min ?? '00'}`);
      return ' ';
    },
  );
  for (const m of rest.matchAll(/(?<![\d:.])([01]?\d|2[0-3]):([0-5]\d)(?![\d:])/g)) found.add(`${pad2(Number(m[1]))}:${m[2]}`);
  for (const m of rest.matchAll(/\b(?:saat\w*|at)\s+([01]?\d|2[0-3])\.([0-5]\d)(?!\.?\d)/g)) {
    found.add(`${pad2(Number(m[1]))}:${m[2]}`);
  }
  return Array.from(found).sort();
}

function expandCodeVariants(code: string): string[] {
  const trimmed = code.trim();
  if (!trimmed) return [];
  if (!trimmed.includes('/')) return [trimmed];
  const parts = trimmed.split('/').map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return [trimmed];
  const prefixMatch = /^([A-Za-z]+\s*)/.exec(parts[0]);
  const prefix = prefixMatch ? prefixMatch[1] : '';
  const out = [trimmed];
  for (const part of parts) {
    if (/^\d+$/.test(part) && prefix) out.push(`${prefix}${part}`);
    else out.push(part);
  }
  return out;
}

function matchesCodeToken(rawText: string, token: string, allowCaseInsensitive: boolean): boolean {
  const clean = token.trim();
  if (clean.length < 2) return false;
  if (clean.length <= 2 || !allowCaseInsensitive) {
    const upper = clean.toLocaleUpperCase('en-US');
    return new RegExp(`(?<![A-Za-z0-9])${escapeRe(upper)}(?![A-Za-z0-9])`).test(rawText);
  }
  const flexCode = escapeRe(clean).replace(/([A-Za-z])(?:\s+)?(\d)/g, '$1\\s?$2');
  return new RegExp(`(?<![A-Za-z0-9])${flexCode}(?![A-Za-z0-9])`, 'i').test(rawText);
}

/**
 * Mail metnini state'teki derslerle eşleştirir.
 * - "MATH 103/165" gibi çoklu kodlar hem "MATH 103"/"MATH103" hem "MATH 165" ile eşleşir.
 * - 2 harfli kısa kod/kimliklerde (DE, LA, NA, SS) Türkçe "de" bağlacı gibi yanlış eşleşmeleri
 *   önlemek için büyük harf + tam sözcük eşleşmesi aranır.
 */
export function matchCourseFromText(rawText: string, courses: readonly Course[]): string | null {
  const words = nameWords(rawText);
  // Active courses first. Inside a group a code beats any name, and the longest name wins ("Physics II" over "Physics").
  for (const group of [courses.filter((c) => !c.archived), courses.filter((c) => c.archived)]) {
    const byCode = group.find(
      (course) =>
        expandCodeVariants(course.code).some((variant) => matchesCodeToken(rawText, variant, variant.length >= 3)) ||
        // Kısa ders kimliği (ör. DE, LA) yalnızca büyük harfli tam sözcükse eşleşir.
        (course.id.length >= 2 && course.id.length <= 6 && matchesCodeToken(rawText, course.id, /\d/.test(course.id))),
    );
    if (byCode) return byCode.id;
    const byName = group
      .filter((course) => course.name.trim().length >= 4 && containsWords(words, nameWords(course.name), true))
      .sort((a, b) => b.name.length - a.name.length)[0];
    if (byName) return byName.id;
  }
  return null;
}

/** Ham mail gövdesinden alıntıları, fazla boşlukları temizler ve güvenli uzunluğa keser. */
export function cleanEmailBody(raw: string): string {
  const lines = raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('>'));
  return lines
    .join('\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_MAIL_BODY_CHARS);
}

const SUMMARY_MAX_CHARS = 300;
const SUMMARY_TARGET_CHARS = 140;
// foldTr uygulanmış satıra göre: hitap, kapanış ve antet satırları özete girmez.
const SALUTATION_RE =
  /^(?:degerli|sayin|sevgili|kiymetli|merhaba|selam|iyi gunler|dear|hello|hi|greetings)\b/;
const SIGNOFF_RE =
  /^(?:saygilarimizla|saygilarimla|saygilar|iyi calismalar|bilgilerinize|best regards|kind regards|regards|sincerely)\b/;
const LETTERHEAD_RE = /^(?:t\.?\s?c\.?|abdullah gul universitesi|agu|ogrenci isleri|rektorluk)\b/;
const SHORT_DATE_RE = /\d{1,2}[./-]\d{1,2}[./-]\d{2,4}/;

function isFillerLine(line: string, subjectKey: string): boolean {
  const folded = foldTr(line);
  if (!/[\p{L}\d]/u.test(line)) return true; // "-----", "***"
  if (folded.length < 30 && /[,:]$/.test(line)) return true; // "Değerli Öğrencilerimiz,"
  if (SALUTATION_RE.test(folded) && folded.length < 60) return true;
  if (SIGNOFF_RE.test(folded)) return true;
  if (LETTERHEAD_RE.test(folded) && folded.length < 70) return true;
  if (SHORT_DATE_RE.test(folded) && folded.length < 40) return true;
  return Boolean(subjectKey) && folded.replace(/[^a-z0-9]+/g, '') === subjectKey;
}

/**
 * Kural tabanlı özet (AI yoksa/başarısızsa kartta görünen metin): antet, tarih, hitap ve
 * konu tekrarı satırlarını atlayıp ilk anlamlı cümleleri alır. Hitaptan sonra gelen ikinci
 * hitap/kapanış (ör. iki dilli maillerde "Dear students,") bölüm sonu sayılır.
 */
function summarizeEmail(subject: string, cleanedBody: string): string {
  const subjectKey = foldTr(subject).replace(/[^a-z0-9]+/g, '');
  const parts: string[] = [];
  let length = 0;
  for (const rawLine of cleanedBody.split(/\n+/)) {
    const line = rawLine.replace(/\s+/g, ' ').trim();
    if (!line) continue;
    if (isFillerLine(line, subjectKey)) {
      if (parts.length > 0) break;
      continue;
    }
    // "Değerli AGÜ Ailesi, yarın..." gibi aynı satırdaki hitabı da at.
    const text = SALUTATION_RE.test(foldTr(line))
      ? line.replace(/^[^,]{0,45},\s*/u, '')
      : line;
    parts.push(text);
    length += text.length + 1;
    if (length >= SUMMARY_TARGET_CHARS) break;
  }
  const candidate = (parts.join(' ') || cleanSubjectTitle(subject)).trim();
  if (candidate.length <= SUMMARY_MAX_CHARS) return candidate;
  const cut = candidate.slice(0, SUMMARY_MAX_CHARS - 3);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > SUMMARY_MAX_CHARS / 2 ? cut.slice(0, lastSpace) : cut).trimEnd()}...`;
}

function cleanSubjectTitle(subject: string): string {
  const stripped = subject
    .replace(/^(?:(?:re|fwd|fw|ynt|ilt)\s*:\s*)+/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  return (stripped || 'AGÜ Duyurusu').slice(0, 140);
}

/**
 * 1. Aşama (0 nöron): Alakasız bülten/reklam maillerini AI'ya gitmeden eler;
 * aday mailler için kural tabanlı yedek öneri üretir.
 */
export function preFilterEmail(
  item: Pick<MailIngestItem, 'sender' | 'subject' | 'body'> & { attachments?: readonly string[] },
  courses: readonly Course[],
  referenceDate: string,
  /** Known course (Canvas announcements come from a course), used instead of matching it from the text. */
  courseHint: string | null = null,
  /** Posted inside a course (Canvas): never dropped for lack of a keyword, the AI decides. */
  courseMessage = false,
): PreFilterResult {
  const cleanedBody = cleanEmailBody(item.body);
  // Ek dosya adları ("DE_Vize_Programi.pdf") ders kodu / sınav sinyali taşıyabilir; ayırıcılar boşluğa çevrilir.
  const attachmentText = (item.attachments ?? [])
    .map((name) => name.replace(/\.[a-z0-9]{1,5}$/i, '').replace(/[_\-.]+/g, ' '))
    .join('\n');
  const combinedRaw = `${item.subject}\n${attachmentText ? attachmentText + '\n' : ''}${cleanedBody}`;
  const combinedFolded = foldTr(combinedRaw);

  const courseId = courseHint ?? matchCourseFromText(combinedRaw, courses);
  const hasExam =
    EXAM_RE.test(combinedFolded) || (Boolean(courseId) && BARE_FINAL_RE.test(combinedFolded));
  const hasCancel = CANCEL_RE.test(combinedFolded) || CLASS_CHANGE_RE.test(combinedFolded);
  const hasDeadline = DEADLINE_RE.test(combinedFolded);
  const hasAnnounce = ANNOUNCE_RE.test(combinedFolded);
  const dates = extractDatesFromText(combinedRaw, referenceDate);
  const futureDates = dates.filter((d) => d >= referenceDate);

  if (!courseMessage && !courseId && !hasExam && !hasCancel && !hasDeadline && EVENT_RE.test(combinedFolded)) {
    return { relevant: false, reason: 'campus_event' };
  }

  const strongSignal = hasExam || hasCancel || (hasDeadline && (Boolean(courseId) || dates.length > 0));
  const weakSignal = hasDeadline || (hasAnnounce && (Boolean(courseId) || dates.length > 0));

  if (!strongSignal && !weakSignal && !courseMessage) {
    return { relevant: false, reason: 'no_academic_signal' };
  }

  let kind: MailSuggestionKind = 'announcement';
  if (hasCancel) kind = 'cancellation';
  else if (hasExam) kind = 'exam';
  else if (hasDeadline) kind = 'deadline';

  // Kural tabanlı yedek (AI yok / kota dolu) push tetikleyebildiği için "acil" dar tutulur:
  // ders eşleşmesi şart; sınav/ödevde gelecek tarih, iptalde tarih yoksa ("bugünkü ders") ya da gelecekse.
  const urgency: MailSuggestionUrgency =
    Boolean(courseId) &&
    (((kind === 'exam' || kind === 'deadline') && futureDates.length > 0) ||
      (kind === 'cancellation' && (dates.length === 0 || futureDates.length > 0)))
      ? 'high'
      : 'normal';

  // Geçmişteki bir tarihe (ör. "12 Kasım'daki vize sonuçları") değil, ilk gelecek tarihe odaklan.
  const startDate = futureDates[0] ?? dates[0] ?? null;
  const endDate = startDate ? (dates[dates.indexOf(startDate) + 1] ?? null) : null;
  // Birden çok saat ("11:30 to 12:30") hangisinin başlangıç olduğunu söylemez; tahmin edilmez.
  const times = startDate ? extractTimesFromText(combinedRaw) : [];

  return {
    relevant: true,
    strongSignal,
    heuristic: {
      kind,
      urgency,
      courseId,
      title: cleanSubjectTitle(item.subject),
      summary: summarizeEmail(item.subject, cleanedBody),
      startDate,
      endDate,
      startTime: times.length === 1 ? times[0] : null,
    },
  };
}

const aiResponseSchema = z.object({
  relevant: z.boolean().default(true),
  kind: z.enum(MAIL_SUGGESTION_KINDS).optional(),
  urgency: z.enum(MAIL_SUGGESTION_URGENCIES).optional(),
  courseId: z.string().max(100).nullable().optional(),
  title: z.string().max(160).optional(),
  // Sentences with their source; a malformed one must not throw away the whole answer.
  facts: z.unknown().optional(),
  startDate: z.string().nullable().optional(),
  endDate: z.string().nullable().optional(),
  // Any text: a malformed time must not throw away the whole answer.
  startTime: z.unknown().optional(),
});

const aiFactSchema = z.object({ quote: z.string().max(1_000), tr: z.string().max(600) });

function extractJsonObject(text: string): unknown | null {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return null;
  }
}

function normalizeOptionalDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  return dateSchema.safeParse(trimmed).success ? trimmed : null;
}

/**
 * Workers AI JSON çıktısını doğrular; bozuksa kural tabanlı `fallback`'a döner.
 * AI `relevant: false` derse `null` döner (gürültülü mail elenir).
 * What the message does not say is dropped (`ai-grounding.ts`): sentences without a quote, added advice, guessed
 * dates, times and numbers. If no sentence is left, the card shows the message's own words (`fallback.summary`).
 */
export function parseAiSuggestionJson(
  rawText: string,
  fallback: ExtractedMailSuggestion,
  validCourseIds: ReadonlySet<string>,
  message: SourceMessage,
): ExtractedMailSuggestion | null {
  const raw = extractJsonObject(rawText);
  if (!raw) return fallback;
  const parsed = aiResponseSchema.safeParse(raw);
  if (!parsed.success) return fallback;
  const data = parsed.data;
  if (data.relevant === false) return null;

  // "No lecture this week" names no day: a date given for it is a guess.
  const dated = namesADay(message.text);
  const datesIn = (text: string) => extractDatesFromText(text, message.referenceDate);
  const messageDates = datesIn(message.text);
  const kind = data.kind ?? fallback.kind;
  // An explicit null is an answer ("no date here"), a missing field is not. Only an exam or a deadline in a message
  // with one single upcoming date still takes it: losing that card would be worse than showing the date.
  const onlyDate =
    (kind === 'exam' || kind === 'deadline') && messageDates.filter((d) => d >= message.referenceDate).length === 1;
  const startDate =
    data.startDate === null && !onlyDate
      ? null
      : ((dated ? normalizeOptionalDate(data.startDate) : null) ?? fallback.startDate);
  const rawEnd = dated ? normalizeOptionalDate(data.endDate) : null;
  const endGuess = data.endDate === null || startDate !== fallback.startDate ? null : fallback.endDate;
  const end = rawEnd && startDate && rawEnd >= startDate ? rawEnd : endGuess;
  // One day is not a range.
  const endDate = end === startDate ? null : end;
  const courseId =
    data.courseId === null
      ? null
      : data.courseId && validCourseIds.has(data.courseId)
        ? data.courseId
        : fallback.courseId;

  const aiTime = clockSchema.safeParse(typeof data.startTime === 'string' ? data.startTime.trim() : null);
  const startTime = !startDate
    ? null
    : aiTime.success && aiTime.data && statesHour(message.text, aiTime.data)
      ? aiTime.data
      : fallback.startTime;

  const backed = groundingFacts(
    message,
    [...messageDates, startDate, endDate].filter((d): d is string => d !== null),
    [...extractTimesFromText(message.text), startTime].filter((t): t is string => t !== null),
    courseId,
  );
  const aiFacts = (Array.isArray(data.facts) ? data.facts : []).flatMap((f) => {
    const fact = aiFactSchema.safeParse(f);
    return fact.success ? [fact.data] : [];
  });
  const title = data.title?.trim().slice(0, 160);

  return {
    kind,
    urgency: data.urgency ?? fallback.urgency,
    courseId,
    title: title && numbersBacked(title, backed, datesIn(title)) ? title : fallback.title,
    summary: groundedSummary(aiFacts, message, backed, datesIn, 400) || fallback.summary,
    startDate,
    endDate,
    startTime,
  };
}

/**
 * Aynı duyurunun farklı message-id ile tekrar gönderilmesini yakalamak için anahtar:
 * gönderenin adresi (görünen ad yok sayılır) + Re:/Fwd: ve noktalama/boşluk farkı atılmış konu.
 * Konu boşsa tekrar sayılmaz (null).
 */
export function mailDuplicateKey(sender: string, subject: string): string | null {
  const address = (/<([^>]+)>/.exec(sender)?.[1] ?? sender).trim().toLowerCase();
  const normalizedSubject = foldTr(
    subject.replace(/^(?:(?:re|fwd|fw|ynt|ilt)\s*:\s*)+/i, ''),
  ).replace(/[^a-z0-9]+/g, '');
  if (!normalizedSubject) return null;
  return `${address}|${normalizedSubject}`;
}

/**
 * Message text reduced to its letters and digits, for telling a copy (same text) from a correction sent under the
 * same subject. Attachment names count: a new schedule may arrive only as a file.
 */
export function mailContentKey(body: string, attachments: readonly string[] = []): string {
  return foldTr([cleanEmailBody(body), ...attachments].join(' ')).replace(/[^\p{L}\p{N}]+/gu, '');
}

/** Tarihi tamamen geçmiş bir öneri (AI "high" dese bile) acil sayılmaz ve push tetiklemez. */
export function clampPastUrgency(
  suggestion: ExtractedMailSuggestion,
  referenceDate: string,
): ExtractedMailSuggestion {
  const lastDate = suggestion.endDate ?? suggestion.startDate;
  if (suggestion.urgency === 'high' && lastDate && lastDate < referenceDate) {
    return { ...suggestion, urgency: 'normal' };
  }
  return suggestion;
}

/** Ayarlar kartında kullanıcıya sunulan, ₺0 çalışan hazır Google Apps Script şablonu. */
export function buildAppsScriptSnippet(origin: string, token: string, gmailLabel = 'AGU'): string {
  const safeOrigin = origin.replace(/\/+$/, '');
  // Gmail aramasında etiket adındaki boşluklar "-" yazılır (label:AGU Dersler → label:AGU-Dersler).
  const safeLabel = gmailLabel.replace(/["'\\]/g, '').trim().replace(/\s+/g, '-') || 'AGU';
  return `// Ritim — Ücretsiz AGÜ Mail Aktarıcı (Google Apps Script)
// 1) Gmail'de AGÜ maillerine "${safeLabel}" etiketi basan bir filtre kur (veya altta from:agu.edu.tr kullan).
// 2) Bu kodu script.google.com'da yeni projeye yapıştır ve kaydet.
// 3) Tetikleyiciler (Triggers) -> syncAguMailsToPid -> Zaman odaklı -> 15 dakikada bir.

const PID_URL = '${safeOrigin}/api/mail-ingest';
const PID_TOKEN = '${token}';
const GMAIL_QUERY = 'label:${safeLabel} newer_than:7d';
// Etiket yerine doğrudan alan adı kullanmak istersen üstteki satırı şöyle değiştir:
// const GMAIL_QUERY = 'from:agu.edu.tr newer_than:7d';

// Mail başına en çok ${MAX_SCRIPT_ITEM_BYTES} bayt: 10 mail sunucunun ${MAX_MAIL_INGEST_BYTES} bayt sınırının altında kalır.
const MAX_ITEM_BYTES = ${MAX_SCRIPT_ITEM_BYTES};

// Yeni mail yokken bile en çok 6 saatte bir "nabız" gönderilir: Ritim'deki "Son aktarım" güncel kalır.
const PING_EVERY_MS = 6 * 60 * 60 * 1000;

function pidBytes_(value) {
  return Utilities.newBlob(JSON.stringify(value)).getBytes().length;
}

// Yalnızca HTML gövdeli duyurular boş gelmesin: stil/betik bloklarını at, etiketleri sıyır.
function pidHtmlToText_(html) {
  return String(html || '')
    .replace(/<(style|script|head)[^>]*>[\\s\\S]*?<\\/\\1>/gi, ' ')
    .replace(/<br\\s*\\/?>/gi, '\\n')
    .replace(/<\\/(p|div|li|tr|h[1-6])>/gi, '\\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \\t]+/g, ' ')
    .replace(/\\n\\s*\\n+/g, '\\n')
    .trim();
}

function pidPost_(payload) {
  const res = UrlFetchApp.fetch(PID_URL, {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + PID_TOKEN },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
  });
  return { code: res.getResponseCode(), text: res.getContentText() };
}

function syncAguMailsToPid() {
  const props = PropertiesService.getScriptProperties();
  const seenList = JSON.parse(props.getProperty('PID_SEEN_IDS') || '[]');
  const seen = new Set(seenList);

  const threads = GmailApp.search(GMAIL_QUERY, 0, 15);
  const emails = [];
  collect: for (const thread of threads) {
    for (const msg of thread.getMessages()) {
      const id = msg.getId();
      if (seen.has(id)) continue;
      let body = msg.getPlainBody() || '';
      if (!body.trim()) body = pidHtmlToText_(msg.getBody());
      const item = {
        messageId: id,
        sender: msg.getFrom().slice(0, 200),
        subject: msg.getSubject().slice(0, 300),
        body: body.slice(0, 4000),
        attachments: msg
          .getAttachments({ includeInlineImages: false })
          .map((a) => a.getName().slice(0, 120))
          .slice(0, 10),
        receivedAt: msg.getDate().getTime(),
      };
      // Emoji / Türkçe karakter yoğun gövdeler bayt olarak büyür: sığana kadar kısalt.
      while (item.body.length > 0 && pidBytes_(item) > MAX_ITEM_BYTES) {
        item.body = item.body.slice(0, Math.floor(item.body.length * 0.6));
      }
      emails.push(item);
      if (emails.length >= 10) break collect;
    }
  }
  if (!emails.length) {
    const lastPing = Number(props.getProperty('PID_LAST_PING') || 0);
    if (Date.now() - lastPing < PING_EVERY_MS) return;
    try {
      if (pidPost_({ emails: [] }).code === 200) props.setProperty('PID_LAST_PING', String(Date.now()));
    } catch (err) {
      Logger.log('Ritim nabiz gonderilemedi: ' + err);
    }
    return;
  }

  let code = 0;
  let text = '';
  try {
    const res = pidPost_({ emails });
    code = res.code;
    text = res.text;
  } catch (err) {
    Logger.log('Ritim mail-ingest ag hatasi, sonraki calismada yeniden denenecek: ' + err);
    return;
  }

  // Kalici istemci hatasi (400, 413...) ayni partiyi sonsuza dek tekrarlatmasin: parti atlanir.
  // 401/403 (anahtar iptal/yetki), 408 ve 429 (gunluk sinir) ile 5xx sonra yeniden denenir.
  const skipBatch = code >= 400 && code < 500 && code !== 401 && code !== 403 && code !== 408 && code !== 429;
  if (code === 200 || skipBatch) {
    const next = seenList.concat(emails.map((e) => e.messageId)).slice(-200);
    props.setProperty('PID_SEEN_IDS', JSON.stringify(next));
  }
  if (code === 200) props.setProperty('PID_LAST_PING', String(Date.now()));
  if (code !== 200) {
    Logger.log('Ritim mail-ingest hata ' + code + (skipBatch ? ' (parti atlandi)' : ' (yeniden denenecek)') + ': ' + text.slice(0, 300));
  }
}`;
}
