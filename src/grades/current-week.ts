/** The week the syllabus opens at: the current one, or the last planned week before it. */
export function weekToOpen(weeks: readonly { week: number }[], currentWeek: number | null): number | null {
  if (currentWeek === null) return null;
  const reached = weeks.map((w) => w.week).filter((week) => week <= currentWeek);
  return reached.length ? Math.max(...reached) : null;
}
