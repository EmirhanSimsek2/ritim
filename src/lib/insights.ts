// Haftalık bakış içgörüleri: zaten toplanan verilerden (uyku saati, odak puanı) basit karşılaştırmalar.
import { goalsAt } from './goals.ts';
import { getSleepHours, shiftDate, type TrackerState } from './model.ts';

export const RESTED_SLEEP_HOURS = 7;
export const INSIGHT_WINDOW_DAYS = 28;
/** Her grupta en az bu kadar gün yoksa sonuç gösterilmez (tek tük günden genelleme yapılmasın). */
export const MIN_DAYS_PER_GROUP = 3;

export type SleepFocusGroup = { days: number; focus: number };
export type SleepFocusInsight = {
  rested: SleepFocusGroup;
  short: SleepFocusGroup;
  windowDays: number;
  threshold: number;
};

/**
 * Son `windowDays` günde (bitiş dahil) uyku süresi ve odak puanı olan günleri iki gruba ayırır:
 * en az `threshold` (kullanıcının uyku hedefi, yoksa `RESTED_SLEEP_HOURS`) uyunanlar ve daha az
 * uyunanlar. Gün başına odak, o günkü çalışma kayıtlarının ortalamasıdır.
 */
export function sleepFocusInsight(
  state: TrackerState,
  endDate: string,
  windowDays = INSIGHT_WINDOW_DAYS,
): SleepFocusInsight | null {
  const goalSleep = goalsAt(state, endDate)?.sleepHours;
  const threshold = goalSleep !== null && goalSleep !== undefined && goalSleep > 0
    ? goalSleep
    : RESTED_SLEEP_HOURS;
  const startDate = shiftDate(endDate, -(windowDays - 1));
  const focusByDay = new Map<string, number[]>();
  for (const entry of state.entries) {
    if (entry.kind !== 'study' || entry.focus === null) continue;
    if (entry.date < startDate || entry.date > endDate) continue;
    const list = focusByDay.get(entry.date);
    if (list) list.push(entry.focus);
    else focusByDay.set(entry.date, [entry.focus]);
  }
  const rested: number[] = [];
  const short: number[] = [];
  for (const [date, scores] of focusByDay) {
    const sleep = getSleepHours(state.days[date], date);
    if (sleep === null) continue;
    const dayFocus = scores.reduce((a, b) => a + b, 0) / scores.length;
    (sleep >= threshold ? rested : short).push(dayFocus);
  }
  if (rested.length < MIN_DAYS_PER_GROUP || short.length < MIN_DAYS_PER_GROUP) return null;
  const avg = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
  return {
    rested: { days: rested.length, focus: avg(rested) },
    short: { days: short.length, focus: avg(short) },
    windowDays,
    threshold,
  };
}
