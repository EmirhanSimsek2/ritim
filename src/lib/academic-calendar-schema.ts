import { z } from 'zod';

// Academic calendar schema only (imported by model.ts → first bundle). Helpers live in academic-calendar.ts.

export const CALENDAR_KINDS = [
  'term',
  'holiday',
  'break',
  'exam',
  'registration',
  'deadline',
  'grades',
  'makeup',
  'event',
] as const;
export type CalendarKind = (typeof CALENDAR_KINDS)[number];

/** Kinds that cancel classes on their days. */
export const OFF_KINDS: readonly CalendarKind[] = ['holiday', 'break'];

const calendarDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Geçerli bir tarih gir.')
  .refine((s) => {
    const d = new Date(s + 'T12:00:00Z');
    return Number.isFinite(d.valueOf()) && d.toISOString().slice(0, 10) === s;
  }, 'Geçerli bir tarih gir.');

const MAX_SPAN_DAYS = 200;

export const calendarEventSchema = z
  .object({
    id: z.string().regex(/^[A-Za-z0-9_-]{1,60}$/),
    kind: z.enum(CALENDAR_KINDS),
    label: z.string().trim().min(1, 'Etkinlik adı boş olamaz.').max(100),
    start: calendarDateSchema,
    end: calendarDateSchema,
    /** Off only from this time on (e.g. half-day holiday from 13:00). */
    fromTime: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
      .optional(),
    /** Make-up day: follows the class schedule of this date; null = not chosen yet. */
    makeupFor: calendarDateSchema.nullable().optional(),
    /** True while a detail (e.g. the half-day start time) is not confirmed. */
    unconfirmed: z.boolean().optional(),
  })
  .refine((e) => e.end >= e.start, 'Bitiş tarihi başlangıçtan önce olamaz.')
  .refine(
    (e) => (new Date(e.end + 'T12:00:00Z').valueOf() - new Date(e.start + 'T12:00:00Z').valueOf()) / 86400000 <= MAX_SPAN_DAYS,
    'Etkinlik en fazla 200 gün sürebilir.',
  )
  .refine((e) => e.kind === 'makeup' || e.makeupFor === undefined, 'Telafi tarihi yalnızca telafi gününde seçilir.');
export type CalendarEvent = z.infer<typeof calendarEventSchema>;

export const academicCalendarSchema = z.object({
  events: z
    .array(calendarEventSchema)
    .max(200)
    .refine((list) => new Set(list.map((e) => e.id)).size === list.length, 'Etkinlik kimlikleri tekrarlanamaz.'),
  source: z.string().trim().max(120),
});
export type AcademicCalendar = z.infer<typeof academicCalendarSchema>;
