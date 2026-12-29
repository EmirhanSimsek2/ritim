import { containsWords, nameWords } from './canvas-announcements.ts';
import { cleanEmailBody } from './mail-text.ts';
import type { ExtractedMailSuggestion, MailIngestItem, MailSuggestionKind, MailSuggestionUrgency } from './mail-suggestions.ts';
import type { Course } from './model.ts';
import { foldTr } from './search.ts';
import { extractDatesFromText, extractTimesFromText } from './text-dates.ts';

// Stage 1, no AI: is the message about a course, which kind, which course, which day. New wordings go into
// `tests/fixtures/announcements.mjs` before a pattern here changes.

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
// "Question 3 of Quiz 2 has been canceled" is about points, not about a class.
const CANCELLED_QUESTION_RE = /\b(?:questions?\s+\d|\d+\.?\s*soru|soru\s+\d)[^.!?\n]{0,40}\b(?:cancel|iptal)\w*/gi;
// News about an exam that is over: grades, solutions, looking at the papers, a cancelled question. Kept narrow, since
// "the quiz next week is part of your grade" is an exam to come.
const EXAM_RESULT_RE = new RegExp(
  [
    '\\b(?:grades?|scores?|results?|solutions?|answer\\s+keys?)\\b.{0,60}\\b(?:published|posted|announced|available|uploaded|shared|entered|released|visible|out|on\\s+canvas)\\b',
    '\\b(?:published|posted|announced|uploaded|shared|entered|released)\\b.{0,60}\\b(?:grades?|scores?|results?|solutions?|answer\\s+keys?)\\b',
    '\\b(?:review|see|check|look\\s+at)\\b.{0,30}\\bpapers?\\b',
    '\\b(?:sonuc\\w*|(?<!ders\\s)notlar\\w*|puanlar\\w*|cozum\\w*|cevap\\s+anahtar\\w*)\\b.{0,60}\\b(?:aciklan|ilan\\s+edil|giril|yuklen|paylas|yayi[nm]lan)\\w*',
    '\\b(?:kagit|kagid)\\w*.{0,30}\\b(?:incele|gor|bak)\\w*',
    CANCELLED_QUESTION_RE.source,
  ].join('|'),
  'i',
);
const RESULT_TITLE_RE = /\b(?:grades?|scores?|results?|solutions?|sonuc\w*|notlari\w*|cozum\w*)\b/i;

/**
 * True when a post speaks of an exam only to give its results. One sentence about an exam to come is enough for false:
 * "Quiz 3 grades are posted. We will have Quiz 4 next week." The subject decides only when the body names no exam.
 */
export function isExamResultNews(subject: string, body: string): boolean {
  // The dot of an ordinal ("3. sorusu") does not end a sentence.
  const sentences = cleanEmailBody(body).split(/[!?\n]|(?<!\d)\.|\.(?!\s*\p{Ll})/u).map(foldTr);
  const about = sentences.filter((s) => EXAM_RE.test(s) || BARE_FINAL_RE.test(s));
  if (about.length) return about.every((s) => EXAM_RESULT_RE.test(s));
  return RESULT_TITLE_RE.test(foldTr(subject)) || sentences.some((s) => EXAM_RESULT_RE.test(s));
}
// Kampüs etkinliği / kariyer duyurusu: ders eşleşmesi ve sınav/ödev/iptal sinyali yoksa öneri açılmaz.
const EVENT_RE =
  /\b(konser\w*|concert\w*|konferans\w*|conference\w*|soylesi\w*|seminer\w*|seminar\w*|panel\w*|webinar\w*|etkinlik\w*|events?\b|festival\w*|turnuva\w*|tournament\w*|kan\s+bagis\w*|blood\s+donation|kariyer\s+(?:gun|merkez|fuar)\w*|career\s+(?:day|center|fair)\w*|kulub\w*|club\w*|sergi\w*|exhibition\w*|tiyatro\w*|theatre\w*)/i;
const ANNOUNCE_RE =
  /\b(duyuru\w*|announcement\w*|syllabus|ders\s+not\w*|slayt\w*|slides|notlar\s+aciklandi|grades\s+posted|ders\s+program\w*|ofis\s+saat\w*|office\s+hours)\b/i;

function escapeRe(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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
  const hasCancel =
    CANCEL_RE.test(combinedFolded.replace(CANCELLED_QUESTION_RE, ' ')) || CLASS_CHANGE_RE.test(combinedFolded);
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
