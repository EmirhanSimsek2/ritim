import { nearestYear } from './istanbul.ts';
import { dateSchema } from './model.ts';
import { foldTr } from './search.ts';

// Dates and clock times written in Turkish or English messages. Pure: a date without a year is read against the day
// the message was sent.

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
