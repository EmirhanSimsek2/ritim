// Canvas announcements → suggestion queue (pure): course mapping, the item fed to the shared mail/AI pipeline and
// the rule deciding which extracted suggestions are worth a pending card.
import type { Course } from './academics.ts';
import type { Gradebook } from './grades-schema.ts';
import type { ExtractedMailSuggestion, MailIngestItem } from './mail-suggestions.ts';
import { shiftDate, type Exam } from './model.ts';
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

/**
 * Course-code tokens ("MATH 103/165" → ["MATH103", "MATH165"], "EE204-S1" → ["EE204"]): 2+ letters then 2+ digits
 * (with optional `/digits` alternatives sharing the same prefix), not preceded by a letter/digit, so "EEE 204"
 * never yields "EE204" and a bare number like "165" never matches on its own.
 */
export function courseCodeTokens(text: string): string[] {
  const upper = foldTr(text).toUpperCase();
  const out: string[] = [];
  for (const m of upper.matchAll(/(?<![A-Z0-9])([A-Z]{2,})\s*-?\s*(\d{2,}(?:\s*\/\s*\d{2,})*)(?!\d)/g)) {
    const prefix = m[1];
    for (const num of m[2].split('/')) out.push(prefix + num.trim());
  }
  return out;
}

const codeTokens = courseCodeTokens;

export const nameWords = (s: string) => foldTr(s).split(/[^a-z0-9]+/).filter(Boolean);

/**
 * Whole-word containment: "Physics I" is in "Physics I - S1" but not in "Physics II". `suffixes` lets the last word
 * carry a Turkish ending ("Devre Analizinde"), for words of 4+ letters only, so a numeral stays exact.
 */
export function containsWords(haystack: readonly string[], needle: readonly string[], suffixes = false): boolean {
  if (needle.length === 0 || needle.length > haystack.length) return false;
  for (let i = 0; i + needle.length <= haystack.length; i++) {
    const same = (w: string, j: number) =>
      haystack[i + j] === w || (suffixes && j === needle.length - 1 && /^[a-z]{4,}$/.test(w) && haystack[i + j].startsWith(w));
    if (needle.every(same)) return true;
  }
  return false;
}

/**
 * Ritim course for a Canvas course: a gradebook course linked by canvasCourseId (matched to Ritim by code), else a
 * Ritim code token equal to one in the Canvas code/name, else the Ritim name as whole words in the Canvas name.
 * Null when unsure.
 */
export function matchRitimCourse(
  canvas: CanvasCourseRef,
  courses: readonly Course[],
  gradebook?: Gradebook | null,
): string | null {
  const active = courses.filter((c) => !c.archived);
  const direct = active.find((c) => c.canvasCourseId === canvas.id);
  if (direct) return direct.id;
  const byTokens = (tokens: readonly string[]) =>
    tokens.length ? active.find((c) => codeTokens(c.code ?? '').some((t) => tokens.includes(t))) : undefined;
  const linked = gradebook?.courses.find((g) => g.canvasCourseId === canvas.id);
  const fromGradebook = linked ? byTokens(codeTokens(linked.code)) : undefined;
  if (fromGradebook) return fromGradebook.id;

  const fromCode = byTokens(codeTokens(`${canvas.code} ${canvas.name}`));
  if (fromCode) return fromCode.id;

  const canvasWords = nameWords(canvas.name);
  const fromName = active
    .filter((c) => nameWords(c.name).join('').length >= 6 && containsWords(canvasWords, nameWords(c.name)))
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
const UNDATED_CANCELLATION_DAYS = 2;

/**
 * Only dated, still-upcoming exams/deadlines/cancellations become pending cards; a plain announcement
 * ("project is available") or a past date is noise. An exam of that course starting that day is skipped too; a
 * syllabus range ("Final · 4–8 Jan") is not a match, since the exact day inside it is what the user is missing.
 * Only an exam is skipped that way: a cancellation or a deadline on that day is news. A cancellation without a date
 * ("no lecture this week") is kept while its post is fresh; its date stays empty rather than guessed.
 */
export function keepCanvasSuggestion(
  s: Pick<ExtractedMailSuggestion, 'kind' | 'courseId' | 'startDate'>,
  today: string,
  exams: readonly (Pick<Exam, 'course' | 'start'> & Partial<Pick<Exam, 'end'>>)[],
  /** Istanbul day the announcement was posted. */
  postedOn: string | null = null,
): boolean {
  if (!CANVAS_KINDS.has(s.kind)) return false;
  if (!s.startDate) {
    return s.kind === 'cancellation' && postedOn !== null && postedOn >= shiftDate(today, -UNDATED_CANCELLATION_DAYS);
  }
  if (s.startDate < today) return false;
  if (s.kind !== 'exam' || !s.courseId) return true;
  return !exams.some((e) => e.course === s.courseId && e.start === s.startDate && (!e.end || e.end <= e.start));
}
