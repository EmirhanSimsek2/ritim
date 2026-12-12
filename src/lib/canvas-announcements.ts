// Canvas announcements → suggestion queue (pure): course mapping, the item fed to the shared mail/AI pipeline and
// the rule deciding which extracted suggestions are worth a pending card.
import type { Course } from './academics.ts';
import type { Gradebook } from './grades-schema.ts';
import type { ExtractedMailSuggestion, MailIngestItem } from './mail-suggestions.ts';
import type { Exam } from './model.ts';
import { foldTr } from './search.ts';

export type CanvasCourseRef = { id: number; name: string; code: string };

export type CanvasAnnouncementInput = {
  id: number;
  canvasCourseId: number;
  title: string;
  text: string;
  /** ISO timestamp from Canvas. */
  postedAt: string;
  url: string | null;
  author: string | null;
};

const normCode = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
const normName = (s: string) => foldTr(s).replace(/[^a-z0-9]/g, '');

/** Code parts with letters ("MATH 103/165" → ["MATH103"]); a bare number like "165" is too vague to match on. */
function codeParts(code: string): string[] {
  return code
    .split('/')
    .map(normCode)
    .filter((part) => /[A-Z]/.test(part) && /\d/.test(part));
}

/**
 * Ritim course for a Canvas course: a gradebook course linked by canvasCourseId (matched to Ritim by code), else a
 * Ritim code found in the Canvas code/name, else the Ritim name contained in the Canvas name. Null when unsure.
 */
export function matchRitimCourse(
  canvas: CanvasCourseRef,
  courses: readonly Course[],
  gradebook?: Gradebook | null,
): string | null {
  const active = courses.filter((c) => !c.archived);
  const byCode = (code: string) => {
    const parts = codeParts(code);
    return parts.length ? active.find((c) => codeParts(c.code ?? '').some((p) => parts.includes(p))) : undefined;
  };
  const linked = gradebook?.courses.find((g) => g.canvasCourseId === canvas.id);
  const fromGradebook = linked ? byCode(linked.code) : undefined;
  if (fromGradebook) return fromGradebook.id;

  const canvasCode = normCode(`${canvas.code} ${canvas.name}`);
  const fromCode = active.find((c) => codeParts(c.code ?? '').some((p) => canvasCode.includes(p)));
  if (fromCode) return fromCode.id;

  const canvasName = normName(canvas.name);
  const fromName = active
    .filter((c) => normName(c.name).length >= 6 && canvasName.includes(normName(c.name)))
    .sort((a, b) => b.name.length - a.name.length)[0];
  return fromName?.id ?? null;
}

const istanbulDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Istanbul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Europe/Istanbul calendar day of a timestamp (ms or ISO); null when unparsable. */
export function istanbulDate(value: number | string): string | null {
  const ms = typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(ms) ? istanbulDay.format(new Date(ms)) : null;
}

/** Stable dedupe id (hashed by the Worker like a mail Message-ID). */
export const announcementMessageId = (id: number) => `canvas:announcement:${id}`;

/** The item the shared pipeline understands: course name as sender so the pre-filter can match the course. */
export function announcementToIngestItem(
  a: CanvasAnnouncementInput,
  canvasCourseName: string,
): Pick<MailIngestItem, 'messageId' | 'sender' | 'subject' | 'body' | 'attachments' | 'receivedAt'> {
  const posted = Date.parse(a.postedAt);
  return {
    messageId: announcementMessageId(a.id),
    sender: [canvasCourseName, a.author].filter(Boolean).join(' · ').slice(0, 200),
    subject: (a.title || canvasCourseName).slice(0, 300),
    body: a.text.slice(0, 4_000),
    attachments: [],
    receivedAt: Number.isFinite(posted) ? posted : Date.now(),
  };
}

const CANVAS_KINDS = new Set(['exam', 'deadline', 'cancellation']);

/**
 * Only dated, still-upcoming exams/deadlines/cancellations become pending cards; a plain announcement
 * ("project is available") or a past date is noise. An exam of that course starting that day is skipped too; a
 * syllabus range ("Final · 4–8 Jan") is not a match, since the exact day inside it is what the user is missing.
 */
export function keepCanvasSuggestion(
  s: Pick<ExtractedMailSuggestion, 'kind' | 'courseId' | 'startDate'>,
  today: string,
  exams: readonly Pick<Exam, 'course' | 'start'>[],
): boolean {
  if (!CANVAS_KINDS.has(s.kind) || !s.startDate || s.startDate < today) return false;
  if (!s.courseId) return true;
  return !exams.some((e) => e.course === s.courseId && e.start === s.startDate);
}
