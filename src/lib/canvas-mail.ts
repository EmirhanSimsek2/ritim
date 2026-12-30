import { foldTr } from './search.ts';

// Canvas mails its announcements too: from `canvas@<school>`, the course as display name and "<title>: <course>" as
// subject. The announcement scan sees the same post through the API, so both need one key to end up on one card.

export type CanvasMail = {
  /** Canvas course name (the sender's display name). */
  course: string;
  /** Announcement title, or null for other Canvas mails ("Assignment Graded: …"). */
  title: string | null;
};

const CANVAS_ADDRESS_RE = /^(?:canvas|notifications)@/i;
const norm = (text: string) => foldTr(text).replace(/[^a-z0-9]+/g, '');

/** A Canvas notification about one course; null for any other mail and for digests ("AGU Canvas"). */
export function parseCanvasMail(sender: string, subject: string): CanvasMail | null {
  const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>/.exec(sender);
  if (!m || !m[1] || !CANVAS_ADDRESS_RE.test(m[2].trim())) return null;
  const course = m[1].trim();
  const at = subject.lastIndexOf(course);
  if (at < 0) return null;
  const title = /^([\s\S]*\S)\s*:\s*$/.exec(subject.slice(0, at))?.[1].trim();
  return { course, title: title && at + course.length === subject.trimEnd().length ? title : null };
}

/**
 * "Assignment Graded: Quiz 3, <course>" / "Grade Changed: …": the grade check already pushes this news with the score, so
 * the mail opens no card. An announcement with such a title is a post, not this notice.
 */
export const isCanvasGradeNotice = (mail: CanvasMail, subject: string): boolean =>
  mail.title === null && /^\s*(?:assignment graded|grade changed)\s*:/i.test(subject);

/** Same key for an announcement from either side; null when it is not a Canvas announcement. */
export function canvasPostKey(source: 'mail' | 'canvas', sender: string, subject: string): string | null {
  const post = source === 'canvas' ? { course: sender.split(' · ')[0], title: subject } : parseCanvasMail(sender, subject);
  const title = post?.title ? norm(post.title) : '';
  return post && title ? `${norm(post.course)}|${title}` : null;
}

const CLOCK_SKEW_MS = 5 * 60_000;
const MAIL_DELAY_MS = 24 * 3_600_000;

/**
 * Could this mail be the copy of a post with the same key? A copy arrives after the post: usually within a minute, but
 * the school's mail server has taken 12 hours. A post newer than the mail is news (a correction under the same title);
 * a correction whose mail is taken for a late copy still gets its card from the scan.
 */
export const isMailCopy = (postedAt: number, mailedAt: number): boolean =>
  mailedAt >= postedAt - CLOCK_SKEW_MS && mailedAt <= postedAt + MAIL_DELAY_MS;
