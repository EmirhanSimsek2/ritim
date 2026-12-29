// The one place that turns timestamps into Istanbul days and hours, and back. Turkey has been on fixed UTC+3 since
// 2016 (no DST), so a fixed offset is exact and needs no Intl, which is expensive under the Workers Free 10 ms limit.
const OFFSET_MS = 3 * 3_600_000;

/** Epoch ms → "YYYY-MM-DDTHH:mm:ss.sssZ" whose digits are the Istanbul wall clock. Throws on an invalid time. */
const wallClock = (ms: number): string => new Date(ms + OFFSET_MS).toISOString();

/** Istanbul wall time ("YYYY-MM-DD", "HH:mm") → epoch ms. */
export function istanbulMs(date: string, time = '00:00'): number {
  return Date.parse(`${date}T${time}:00Z`) - OFFSET_MS;
}

/** Epoch ms → Istanbul date "YYYY-MM-DD". */
export const istanbulDateOf = (ms: number): string => wallClock(ms).slice(0, 10);

/** Epoch ms → Istanbul clock time "HH:mm". */
export const istanbulTimeOf = (ms: number): string => wallClock(ms).slice(11, 16);

/** Istanbul hour, 0–23. */
export const istanbulHour = (now: Date = new Date()): number => Number(wallClock(now.valueOf()).slice(11, 13));

/** Istanbul date of a timestamp (ms or ISO); null when unparsable. */
export function istanbulDate(value: number | string): string | null {
  const ms = typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(ms) ? istanbulDateOf(ms) : null;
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
