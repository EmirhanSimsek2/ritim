import { foldTr } from './search.ts';

// Workers AI writes the Turkish suggestion title/summary itself and sometimes computes the weekday wrong
// ("18 Aralık 2026 Cumartesi" for a Friday). This pure helper rewrites any Turkish weekday name written next to an
// explicit date so it matches that date. Dates without a weekday and weekdays without a date are left alone.

const WEEKDAYS = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
const WEEKDAY_INDEX = new Map(WEEKDAYS.map((name, i) => [foldTr(name), i]));
const MONTHS = new Map(
  ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'].map(
    (name, i) => [foldTr(name), i + 1],
  ),
);

const L = 'A-Za-zÇĞİÖŞÜçğıöşüÂâÎîÛû';
const WORD = `(?<![${L}])([${L}]+)(?![${L}])`;
const SEP = '(\\s*,\\s*|\\s+)';
const DAY = '(?<!\\d)(\\d{1,2})';
// "18 Aralık [2026] Cuma" · "18.12.2026 Cuma" · "Cuma, 18 Aralık [2026]" · "Cuma 18.12.2026"
const NAMED_THEN_WEEKDAY = new RegExp(`${DAY}\\s+([${L}]+)(?:\\s+(\\d{4}))?${SEP}${WORD}`, 'g');
const NUMERIC_THEN_WEEKDAY = new RegExp(`${DAY}[./](\\d{1,2})[./](\\d{4})${SEP}${WORD}`, 'g');
const WEEKDAY_THEN_NAMED = new RegExp(`${WORD}${SEP}(\\d{1,2})\\s+([${L}]+)(?:\\s+(\\d{4}))?(?!\\d)`, 'g');
const WEEKDAY_THEN_NUMERIC = new RegExp(`${WORD}${SEP}(\\d{1,2})[./](\\d{1,2})[./](\\d{4})(?!\\d)`, 'g');

function weekdayOf(year: number, month: number, day: number): number | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? date.getUTCDay()
    : null;
}

/** A date written without a year: the occurrence closest to the reference date (YYYY-MM-DD). */
export function nearestYear(month: number, day: number, referenceDate: string): number {
  const refYear = Number(referenceDate.slice(0, 4));
  const ref = Date.parse(`${referenceDate}T12:00:00Z`);
  let best = refYear;
  for (const year of [refYear - 1, refYear, refYear + 1]) {
    if (Math.abs(Date.UTC(year, month - 1, day, 12) - ref) < Math.abs(Date.UTC(best, month - 1, day, 12) - ref)) best = year;
  }
  return best;
}

/** Correct weekday name, keeping the original's casing style (CUMA / cuma / Cuma). */
function rewrite(original: string, weekday: number | null): string {
  if (weekday === null || !WEEKDAY_INDEX.has(foldTr(original))) return original;
  const name = WEEKDAYS[weekday];
  if (WEEKDAY_INDEX.get(foldTr(original)) === weekday) return original;
  if (original === original.toLocaleUpperCase('tr') && original.length > 1) return name.toLocaleUpperCase('tr');
  if (original[0] === original[0].toLocaleLowerCase('tr')) return name.toLocaleLowerCase('tr');
  return name;
}

function namedDateWeekday(dayText: string, monthWord: string, yearText: string | undefined, referenceDate: string) {
  const month = MONTHS.get(foldTr(monthWord));
  if (!month) return null;
  const day = Number(dayText);
  return weekdayOf(yearText ? Number(yearText) : nearestYear(month, day, referenceDate), month, day);
}

export function fixWeekdayNames(text: string, referenceDate: string): string {
  if (!text) return text;
  return text
    .replace(NAMED_THEN_WEEKDAY, (all, d: string, m: string, y: string | undefined, sep: string, w: string) => {
      const fixed = rewrite(w, namedDateWeekday(d, m, y, referenceDate));
      return fixed === w ? all : all.slice(0, all.length - w.length) + fixed;
    })
    .replace(NUMERIC_THEN_WEEKDAY, (all, d: string, m: string, y: string, sep: string, w: string) => {
      const fixed = rewrite(w, weekdayOf(Number(y), Number(m), Number(d)));
      return fixed === w ? all : all.slice(0, all.length - w.length) + fixed;
    })
    .replace(WEEKDAY_THEN_NAMED, (all, w: string, sep: string, d: string, m: string, y: string | undefined) => {
      const fixed = rewrite(w, namedDateWeekday(d, m, y, referenceDate));
      return fixed + all.slice(w.length);
    })
    .replace(WEEKDAY_THEN_NUMERIC, (all, w: string, sep: string, d: string, m: string, y: string) => {
      const fixed = rewrite(w, weekdayOf(Number(y), Number(m), Number(d)));
      return fixed + all.slice(w.length);
    });
}

/** Apply fixWeekdayNames to a suggestion's title and summary. */
export function fixSuggestionWeekdays<T extends { title: string; summary: string }>(suggestion: T, referenceDate: string): T {
  const title = fixWeekdayNames(suggestion.title, referenceDate);
  const summary = fixWeekdayNames(suggestion.summary, referenceDate);
  return title === suggestion.title && summary === suggestion.summary ? suggestion : { ...suggestion, title, summary };
}
