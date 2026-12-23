import {
  COURSES,
  blankDay,
  daySchema,
  shiftDate,
  today,
  type Course,
  type Learning,
  type TrackerState,
} from './model.ts';

export type LearningAction =
  | { type: 'add'; item: Learning }
  | { type: 'edit'; item: Learning }
  | { type: 'remove'; id: string };

// Called with the latest state at mutation time, preserving other day fields.
export function updateLearnings(
  state: TrackerState,
  date: string,
  action: LearningAction,
): TrackerState {
  if (date > today())
    throw Error('Gelecek bir günün öğrenme maddelerini değiştiremezsin.');
  const day = state.days[date] ?? blankDay();
  const items = day.learnings ?? [];
  const id = action.type === 'remove' ? action.id : action.item.id;
  const exists = items.some((item) => item.id === id);
  if (action.type === 'add' && exists)
    throw Error('Bu öğrenme maddesi zaten mevcut.');
  if (action.type !== 'add' && !exists)
    throw Error('Bu madde artık mevcut değil. Güncel listeyi kontrol et.');
  const learnings = action.type === 'add'
    ? [...items, action.item]
    : action.type === 'remove'
      ? items.filter((item) => item.id !== id)
      : items.map((item) => item.id === id ? action.item : item);
  const nextDay = daySchema.parse({ ...day, learnings });
  return { ...state, days: { ...state.days, [date]: nextDay } };
}

/** The user's own course name first, then the built-in list (old tags), then the tag itself. */
export function learningTagName(tag: string, courses: readonly Course[] = []) {
  return [...courses, ...COURSES].find((course) => course.id === tag)?.name ?? tag;
}

export function weekLearnings(state: TrackerState, week: string) {
  const end = shiftDate(week, 6);
  return Object.entries(state.days)
    .filter(([date, day]) => date >= week && date <= end && day.learnings?.length)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, day]) => ({ date, items: day.learnings }));
}

// ---- Aralıklı tekrar ----
// Öğrenilen bir madde 1, 3, 7 ve 30 gün sonra yeniden gösterilir. Ek veri saklanmaz: tekrar günü
// maddenin kaydedildiği tarihten hesaplanır, böylece eski istemciler ve yedekler etkilenmez.
export const REVIEW_INTERVALS = [1, 3, 7, 30] as const;

export type DueLearnings = { date: string; daysAgo: number; items: Learning[] };

/** `date` günü tekrar edilecek öğrenmeler (en yeni önce). Gelecek gün için boş döner. */
export function dueLearnings(state: TrackerState, date: string, todayDate = today()): DueLearnings[] {
  if (date > todayDate) return [];
  const due: DueLearnings[] = [];
  for (const daysAgo of REVIEW_INTERVALS) {
    const source = shiftDate(date, -daysAgo);
    const items = state.days[source]?.learnings ?? [];
    if (items.length) due.push({ date: source, daysAgo, items });
  }
  return due;
}
