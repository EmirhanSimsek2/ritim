import { z } from 'zod';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

const academicDateSchema = z
  .string()
  .regex(DATE_RE, 'Geçerli bir tarih gir.')
  .refine((s) => {
    const d = new Date(s + 'T12:00:00Z');
    return Number.isFinite(d.valueOf()) && d.toISOString().slice(0, 10) === s;
  }, 'Geçerli bir tarih gir.');

const academicTimeSchema = z.string().regex(TIME_RE, 'Saatleri kontrol et.');

export const COURSE_ID_RE = /^[A-Za-z0-9_-]{1,60}$/;

export const courseSchema = z.object({
  id: z.string().regex(COURSE_ID_RE, 'Ders kimliğini kontrol et.'),
  name: z.string().trim().min(1, 'Ders adı boş olamaz.').max(100),
  code: z.string().trim().max(30).default(''),
  color: z.string().regex(HEX_COLOR_RE, 'Geçerli bir renk seç.'),
  termId: z.string().min(1).max(60).optional(),
  archived: z.boolean().optional(),
  canvasCourseId: z.number().int().positive().nullable().optional(),
});

/** Canonical course code for cross-tab matching (e.g. "EE 204" and "EE204" -> "EE204"). */
export function normalizeCourseCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export const coursesSchema = z
  .array(courseSchema)
  .max(60)
  .refine(
    (list) => new Set(list.map((c) => c.id)).size === list.length,
    'Ders kimlikleri tekrarlanamaz.',
  );

export const academicHolidaySchema = z.object({
  date: academicDateSchema,
  label: z.string().trim().min(1).max(80),
});

export const academicTermSchema = z.object({
  id: z.string().min(1).max(60),
  name: z.string().trim().min(1, 'Dönem adı boş olamaz.').max(80),
  weekOneStart: academicDateSchema,
  totalWeeks: z.number().int().min(1).max(30).default(15),
  breakWeeks: z.array(z.number().int().min(1).max(30)).max(10).default([]),
  holidays: z.array(academicHolidaySchema).max(40).default([]),
  active: z.boolean().default(true),
});

export const academicTermsSchema = z
  .array(academicTermSchema)
  .max(20)
  .refine(
    (list) => new Set(list.map((t) => t.id)).size === list.length,
    'Dönem kimlikleri tekrarlanamaz.',
  );

export const scheduleSlotSchema = z
  .object({
    id: z.string().min(1).max(100),
    courseId: z.string().min(1).max(100),
    weekday: z.number().int().min(0).max(6),
    start: academicTimeSchema,
    end: academicTimeSchema,
    room: z.string().trim().max(60).default(''),
    kind: z.string().trim().max(40).default(''),
    skippedTerm: z.boolean().default(false),
  })
  .refine((slot) => slot.end > slot.start, 'Bitiş saati başlangıçtan sonra olmalı.');

export const scheduleSlotsSchema = z
  .array(scheduleSlotSchema)
  .max(100)
  .refine(
    (list) => new Set(list.map((s) => s.id)).size === list.length,
    'Ders oturumu kimlikleri tekrarlanamaz.',
  );

export const scheduleWeekSkipsSchema = z
  .record(
    academicDateSchema,
    z.record(z.string().min(1).max(100), z.enum(['skip', 'attend'])),
  )
  .refine(
    (map) => Object.keys(map).length <= 120,
    'En fazla 120 haftalık program işareti saklanabilir.',
  );

export type Course = z.infer<typeof courseSchema>;
export type AcademicHoliday = z.infer<typeof academicHolidaySchema>;
export type AcademicTerm = z.infer<typeof academicTermSchema>;
export type ScheduleSlot = z.infer<typeof scheduleSlotSchema>;
export type ScheduleWeekSkips = z.infer<typeof scheduleWeekSkipsSchema>;

/** Mevcut 6 dersin varsayılan listesi (eski kayıtların ID'leri korunur). */
export const DEFAULT_COURSES: Course[] = [
  { id: 'de', name: 'Differential Equations', code: 'MATH 207', color: '#6c7be4' },
  { id: 'eng', name: 'English 101', code: 'ENG 101', color: '#c98056' },
  { id: 'prog', name: 'Introduction to Programming', code: 'EE 101', color: '#389789' },
  { id: 'la', name: 'Linear Algebra', code: 'MATH 103/165', color: '#ae77bd' },
  { id: 'na', name: 'Numerical Analysis', code: 'MATH 261', color: '#ceab45' },
  { id: 'ss', name: 'Signals and Systems', code: 'EE 204', color: '#6b9eca' },
];

export const DEFAULT_COURSE_COLORS = [
  '#6c7be4',
  '#c98056',
  '#389789',
  '#ae77bd',
  '#ceab45',
  '#6b9eca',
  '#5e8f6e',
  '#c96b7e',
] as const;

export const DEFAULT_TERM: AcademicTerm = {
  id: 'fall-2026',
  name: '2026 Güz',
  weekOneStart: '2026-09-28',
  totalWeeks: 15,
  breakWeeks: [],
  holidays: [],
  active: true,
};

export const SCHEDULE_WEEKDAYS = [1, 2, 3, 4, 5, 6, 0] as const;

export function resolveCourses(
  state?: { courses?: readonly Course[] } | null,
): readonly Course[] {
  return state?.courses?.length ? state.courses : DEFAULT_COURSES;
}

export function activeCourses(
  state?: { courses?: readonly Course[] } | null,
): Course[] {
  return resolveCourses(state).filter((c) => !c.archived);
}

export function findCourse(
  id: string,
  courses: readonly Course[] = DEFAULT_COURSES,
): Course | undefined {
  return courses.find((c) => c.id === id);
}

export function activeTerm(
  state?: { terms?: readonly AcademicTerm[] } | null,
): AcademicTerm {
  const list = state?.terms;
  if (!list?.length) return DEFAULT_TERM;
  return list.find((t) => t.active) ?? list[list.length - 1];
}

function diffDays(fromDate: string, toDate: string): number {
  const a = new Date(fromDate + 'T12:00:00Z').valueOf();
  const b = new Date(toDate + 'T12:00:00Z').valueOf();
  return Math.round((b - a) / 86400000);
}

export type AcademicWeekInfo = {
  week: number | null;
  rawWeek: number | null;
  isBreak: boolean;
  holiday: string | null;
};

/**
 * Verilen tarih için aktif dönemin akademik hafta numarasını hesaplar.
 * Ara/tatil haftaları varsa ders hafta sayacı atlamadan gerçek ders haftasını döner.
 */
export function academicWeekForDate(
  term: AcademicTerm,
  date: string,
): AcademicWeekInfo {
  const holiday = term.holidays.find((h) => h.date === date)?.label ?? null;
  const days = diffDays(term.weekOneStart, date);
  if (days < 0) return { week: null, rawWeek: null, isBreak: false, holiday };
  const rawWeek = Math.floor(days / 7) + 1;
  if (rawWeek > term.totalWeeks + term.breakWeeks.length) {
    return { week: null, rawWeek, isBreak: false, holiday };
  }
  const breaks = new Set(term.breakWeeks);
  if (breaks.has(rawWeek)) {
    return { week: null, rawWeek, isBreak: true, holiday };
  }
  let passedBreaks = 0;
  for (const b of breaks) {
    if (b < rawWeek) passedBreaks++;
  }
  const week = rawWeek - passedBreaks;
  if (week < 1 || week > term.totalWeeks) {
    return { week: null, rawWeek, isBreak: false, holiday };
  }
  return { week, rawWeek, isBreak: false, holiday };
}

export type SlotSkipStatus = {
  skipped: boolean;
  reason: 'none' | 'week' | 'term';
};

/**
 * İki seviyeli üstü çizme çözümü:
 * - Haftalık işaret (`skip` / `attend`) dönem varsayılanını (`skippedTerm`) o hafta için geçersiz kılar.
 */
export function isSlotSkipped(
  slot: Pick<ScheduleSlot, 'id' | 'skippedTerm'>,
  week: string,
  skips?: ScheduleWeekSkips,
): SlotSkipStatus {
  const override = skips?.[week]?.[slot.id];
  if (override === 'skip') return { skipped: true, reason: 'week' };
  if (override === 'attend') return { skipped: false, reason: 'none' };
  if (slot.skippedTerm) return { skipped: true, reason: 'term' };
  return { skipped: false, reason: 'none' };
}

/** Tek oturumun o haftalık üstünü çizme durumunu tersine çevirir (geri alınabilir). */
export function toggleSlotWeekSkip(
  skips: ScheduleWeekSkips | undefined,
  week: string,
  slot: Pick<ScheduleSlot, 'id' | 'skippedTerm'>,
): ScheduleWeekSkips {
  const current = isSlotSkipped(slot, week, skips);
  const nextWeek = { ...(skips?.[week] ?? {}) };
  const desiredSkip = !current.skipped;
  if (desiredSkip === Boolean(slot.skippedTerm)) {
    delete nextWeek[slot.id];
  } else {
    nextWeek[slot.id] = desiredSkip ? 'skip' : 'attend';
  }
  const next: ScheduleWeekSkips = { ...(skips ?? {}) };
  if (Object.keys(nextWeek).length === 0) {
    delete next[week];
  } else {
    next[week] = nextWeek;
  }
  return next;
}

/**
 * v3.1 Paket 4: ders iptali maili → o haftada dersin tüm oturumlarını programdan çizer. Dönem boyu boş
 * işaretli oturumda olası "attend" istisnası kaldırılır (yine çizili görünür). Değişen oturum sayısını döndürür.
 */
export function skipCourseSlotsForWeek(
  skips: ScheduleWeekSkips | undefined,
  slots: readonly Pick<ScheduleSlot, 'id' | 'courseId' | 'skippedTerm'>[],
  courseId: string,
  week: string,
): { skips: ScheduleWeekSkips; count: number } {
  const nextWeek = { ...(skips?.[week] ?? {}) };
  let count = 0;
  for (const slot of slots) {
    if (slot.courseId !== courseId) continue;
    count++;
    if (slot.skippedTerm) delete nextWeek[slot.id];
    else nextWeek[slot.id] = 'skip';
  }
  const next: ScheduleWeekSkips = { ...(skips ?? {}) };
  if (Object.keys(nextWeek).length === 0) delete next[week];
  else next[week] = nextWeek;
  return { skips: next, count };
}

/** The course's sessions on the days `start`…`end` (at most 31 days), each with the Monday of its week. */
function courseSlotsOnDays<T extends Pick<ScheduleSlot, 'id' | 'courseId' | 'weekday'>>(
  slots: readonly T[],
  courseId: string,
  start: string,
  end: string,
): { slot: T; week: string }[] {
  const found: { slot: T; week: string }[] = [];
  const day = new Date(start + 'T12:00:00Z');
  for (let i = 0; i < 31 && (i === 0 || day.toISOString().slice(0, 10) <= end); i++) {
    const weekday = day.getUTCDay();
    const monday = new Date(day.valueOf() - ((weekday + 6) % 7) * 86_400_000).toISOString().slice(0, 10);
    for (const slot of slots) {
      if (slot.courseId === courseId && slot.weekday === weekday) found.push({ slot, week: monday });
    }
    day.setUTCDate(day.getUTCDate() + 1);
  }
  return found;
}

export function hasCourseOnDays(
  slots: readonly Pick<ScheduleSlot, 'id' | 'courseId' | 'weekday'>[],
  courseId: string,
  start: string,
  end: string = start,
): boolean {
  return courseSlotsOnDays(slots, courseId, start, end).length > 0;
}

/** Crosses out only the sessions on the cancelled day(s); the course's other days of that week stay. */
export function skipCourseSlotsOnDays(
  skips: ScheduleWeekSkips | undefined,
  slots: readonly Pick<ScheduleSlot, 'id' | 'courseId' | 'weekday' | 'skippedTerm'>[],
  courseId: string,
  start: string,
  end: string = start,
): { skips: ScheduleWeekSkips; count: number } {
  const next: ScheduleWeekSkips = { ...(skips ?? {}) };
  const found = courseSlotsOnDays(slots, courseId, start, end);
  for (const { slot, week } of found) {
    const marks = { ...(next[week] ?? {}) };
    // A session that is off all term is already crossed out; only its "attend" exception has to go.
    if (slot.skippedTerm) delete marks[slot.id];
    else marks[slot.id] = 'skip';
    if (Object.keys(marks).length === 0) delete next[week];
    else next[week] = marks;
  }
  return { skips: next, count: found.length };
}

/** Oturumu dönem boyu "genelde girmiyorum" (boş zaman) olarak işaretler veya geri açar. */
export function toggleSlotTermSkip(
  slots: readonly ScheduleSlot[],
  slotId: string,
): ScheduleSlot[] {
  return slots.map((slot) =>
    slot.id === slotId ? { ...slot, skippedTerm: !slot.skippedTerm } : slot,
  );
}

/** O gün ve saatteki eşleşen ders oturumunu bulur (Faz 4 ders fotoğrafı otomatik önerisi için). */
export function activeSlotAt(
  slots: readonly ScheduleSlot[],
  date: string,
  hhmm: string,
  week: string,
  skips?: ScheduleWeekSkips,
  toleranceMinutes = 20,
): ScheduleSlot | null {
  const weekday = new Date(date + 'T12:00:00Z').getUTCDay();
  const toMin = (t: string) => {
    const [h, m] = t.split(':').map(Number);
    return h * 60 + m;
  };
  const nowMin = toMin(hhmm);
  const candidates = slots
    .filter((s) => s.weekday === weekday)
    .filter((s) => {
      const start = toMin(s.start) - toleranceMinutes;
      const end = toMin(s.end) + toleranceMinutes;
      return nowMin >= start && nowMin <= end;
    })
    .sort((a, b) => {
      const aSkip = isSlotSkipped(a, week, skips).skipped ? 1 : 0;
      const bSkip = isSlotSkipped(b, week, skips).skipped ? 1 : 0;
      return aSkip - bSkip || a.start.localeCompare(b.start);
    });
  return candidates[0] ?? null;
}

export function makeCourseId(name: string, existingIds: readonly string[]): string {
  const base = name
    .toLowerCase()
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ı/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28) || 'course';
  if (!existingIds.includes(base)) return base;
  for (let i = 2; i < 1000; i++) {
    const candidate = `${base}-${i}`;
    if (!existingIds.includes(candidate)) return candidate;
  }
  return `course-${Date.now()}`;
}

export function sortSlots(slots: readonly ScheduleSlot[]): ScheduleSlot[] {
  const order = new Map<number, number>(SCHEDULE_WEEKDAYS.map((d, i) => [d, i]));
  return [...slots].sort(
    (a, b) =>
      (order.get(a.weekday) ?? 9) - (order.get(b.weekday) ?? 9) ||
      a.start.localeCompare(b.start) ||
      a.end.localeCompare(b.end),
  );
}
