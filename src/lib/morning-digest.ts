// Morning digest push (pure): upcoming exams from the Ritim list, unsubmitted Canvas assignments, pending urgent
// suggestions and a health line. Shared by the Worker cron and tests; push text is Turkish like the other pushes.
import type { Course } from './academics.ts';
import { isMailSyncSilent } from './mail-actions.ts';
import { examDay, examKind, isRange, isRangeSettled, rangeLabel } from './exam-range.ts';
import type { Exam } from './model.ts';
import { shiftDate } from './model.ts';
import { foldTr } from './search.ts';

export const DIGEST_DAY_OPTIONS = [3, 7, 14] as const;
export const DEFAULT_DIGEST_HOUR = 7;
export const DEFAULT_DIGEST_DAYS = 7;
/** Canvas counts as broken when its last success is older than this and the latest run failed. */
export const CANVAS_STALE_MS = 24 * 3_600_000;
const TITLE_MAX = 120;
const BODY_MAX = 300;

export type DigestAssignment = {
  /** Ritim course id when the Canvas course is mapped, else null. */
  courseId: string | null;
  /** Canvas course name, used when there is no Ritim course. */
  canvasCourse: string;
  name: string;
  /** "YYYY-MM-DD HH:mm" in Europe/Istanbul. */
  due: string;
  /** No online submission is ever recorded (on paper, in class, external tool): shown as upcoming, not as to-submit. */
  offline?: boolean;
};

/** Canvas submission types that never record an online submission in Canvas. */
const OFFLINE_SUBMISSION_TYPES = new Set(['none', 'on_paper', 'external_tool', 'not_graded']);

/** True when every submission type is offline; unknown / missing types count as online (listed as to-submit). */
export function isOfflineSubmission(types: readonly string[] | null | undefined): boolean {
  return Boolean(types?.length) && types!.every((t) => OFFLINE_SUBMISSION_TYPES.has(t));
}

export type DigestSuggestion = { courseId: string | null; title: string; startDate: string | null };

export type CanvasHealth = 'auth' | 'stale' | null;
export type DigestHealth = { canvas: CanvasHealth; mail: boolean };

export type DigestInput = {
  today: string;
  days: number;
  courses: readonly Course[];
  exams: readonly Exam[];
  assignments: readonly DigestAssignment[];
  suggestions: readonly DigestSuggestion[];
  health: DigestHealth;
  /** Canvas did not return every assignment this time. */
  incomplete?: boolean;
};

type Item = { date: string; text: string; courseId: string | null; label: string };

const WEEKDAYS = ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'];
const MONTHS = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);
}

/** "Bugün", "Yarın" or "Çar 17 Ara". */
export function digestDateLabel(date: string, today: string): string {
  const diff = daysBetween(today, date);
  if (diff === 0) return 'Bugün';
  if (diff === 1) return 'Yarın';
  const d = new Date(`${date}T12:00:00Z`);
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** Short course label: the Ritim code (first part of "MATH 103/165"), else its name, else the Canvas name. */
export function courseShortLabel(courseId: string | null, courses: readonly Course[], fallback = ''): string {
  const course = courseId ? courses.find((c) => c.id === courseId) : undefined;
  if (course) return (course.code?.split('/')[0].trim() || course.name).slice(0, 24);
  return fallback.replace(/-S\d+$/i, '').trim().slice(0, 24);
}

const norm = (s: string) => foldTr(s).replace(/[^a-z0-9]/g, '');

/** Same course, same day and one label contains the other ("Quiz 3" vs "Quiz 3 (online)"). */
function sameEvent(a: Item, b: Item): boolean {
  if (a.date !== b.date || !a.courseId || a.courseId !== b.courseId) return false;
  const x = norm(a.label);
  const y = norm(b.label);
  return Boolean(x && y) && (x.includes(y) || y.includes(x));
}

/** Mail/Canvas health from stored job state; same 48 h mail rule as the settings card. */
export function digestHealth({
  canvasEnabled,
  canvasConfigured,
  canvasStatus,
  mailDevices,
  now,
}: {
  canvasEnabled: boolean;
  canvasConfigured: boolean;
  canvasStatus: { lastOkAt: number | null; lastErrorAt: number | null; lastError: string | null } | null;
  mailDevices: readonly { lastUsedAt: number | null; createdAt: number }[];
  now: number;
}): DigestHealth {
  let canvas: CanvasHealth = null;
  if (canvasEnabled && canvasConfigured && canvasStatus?.lastErrorAt) {
    const failingNow = canvasStatus.lastErrorAt > (canvasStatus.lastOkAt ?? 0);
    if (failingNow && /\b401\b/.test(canvasStatus.lastError ?? '')) canvas = 'auth';
    else if (failingNow && now - (canvasStatus.lastOkAt ?? 0) > CANVAS_STALE_MS) canvas = 'stale';
  }
  const mail = mailDevices.length > 0 && mailDevices.every((d) => isMailSyncSilent(d.lastUsedAt, d.createdAt, now));
  return { canvas, mail };
}

function healthLines(health: DigestHealth): string[] {
  const lines: string[] = [];
  if (health.canvas === 'auth') lines.push("⚠ Canvas token'ı geçersiz: Ayarlar'dan yenile.");
  else if (health.canvas === 'stale') lines.push("⚠ Canvas'a 1 gündür ulaşılamıyor; ödev ve duyurular eksik olabilir.");
  if (health.mail) lines.push('⚠ AGÜ mail aktarımı 2 gündür çalışmadı.');
  return lines;
}

/** The digest push, or null when there is nothing to remind and nothing is broken (no push on empty days). */
export function buildMorningDigest(input: DigestInput): { title: string; body: string } | null {
  const { today, courses } = input;
  const last = shiftDate(today, Math.max(1, input.days));

  const exams: Item[] = input.exams
    // A range is open-ended information: silent once the exact day is known.
    .filter((e) => !isRangeSettled(e, input.exams))
    .map((e) => ({ e, day: examDay(e), open: isRange(e) && examKind(e) !== 'assignment' }))
    .filter(({ e, day, open }) => day && ((day >= today && day <= last) || (open && day < today && e.end >= today)))
    .map(({ e, day, open }) => {
      const date = day < today ? today : day;
      const course = courseShortLabel(e.course, courses, e.course);
      const range = open && day >= today ? ` (${rangeLabel(e.start, e.end)} arası)` : '';
      return { date, courseId: e.course, label: e.label, text: `${course} ${e.label}${range}` };
    });

  const assignments: Item[] = input.assignments
    .map((a) => ({ a, date: a.due.slice(0, 10) }))
    .filter(({ date }) => date >= today && date <= last)
    .map(({ a, date }) => {
      const course = courseShortLabel(a.courseId, courses, a.canvasCourse);
      const time = a.due.slice(11, 16);
      // Offline work cannot be "submitted" in Canvas, so it reads as upcoming like an exam, not as an open deadline.
      const note = a.offline ? (time ? ` (yaklaşan · ${time})` : ' (yaklaşan)') : time ? ` (${time})` : '';
      return { date, courseId: a.courseId, label: a.name, text: `${course} ${a.name}${note}` };
    })
    .filter((item) => !exams.some((e) => sameEvent(e, item)));

  const known = [...exams, ...assignments];
  const pending = input.suggestions
    .filter((s) => !s.startDate || (s.startDate >= today && s.startDate <= last))
    .map((s) => ({ date: s.startDate ?? '', courseId: s.courseId, label: s.title, text: '' }))
    .filter((s) => !known.some((k) => sameEvent(k, s)))
    .map((s) => {
      const course = courseShortLabel(s.courseId, courses);
      const when = s.date ? ` (${digestDateLabel(s.date, today)})` : '';
      return `${course ? `${course} ` : ''}${s.label}${when}`;
    });

  const health = healthLines(input.health);
  if (known.length === 0 && pending.length === 0 && health.length === 0) return null;
  // Only a note on a digest that goes out anyway; a lasting Canvas failure has its own line above.
  if (input.incomplete && !input.health.canvas) health.push("⚠ Canvas'tan bazı ödevler okunamadı; liste eksik olabilir.");

  const byDate = new Map<string, string[]>();
  for (const item of known.sort((a, b) => a.date.localeCompare(b.date))) {
    byDate.set(item.date, [...(byDate.get(item.date) ?? []), item.text]);
  }
  const lines = [...byDate].map(([date, texts]) => `${digestDateLabel(date, today)}: ${texts.join('; ')}`);
  if (pending.length) lines.push(`Onay bekliyor: ${pending.join('; ')}`);

  // Health first so truncation never hides it; the rest is cut at whole lines with a "+N daha" tail.
  const out = [...health];
  let length = out.join('\n').length;
  let dropped = 0;
  for (const [i, line] of lines.entries()) {
    const extra = (out.length ? 1 : 0) + line.length;
    const tailRoom = i < lines.length - 1 ? 12 : 0;
    if (length + extra + tailRoom > BODY_MAX) {
      dropped = lines.length - i;
      break;
    }
    out.push(line);
    length += extra;
  }
  // No content line fit (a single very long first line): keep a cut first line so the push is never only "+N".
  if (lines.length && out.length === health.length) {
    const tail = dropped > 1 ? `+${dropped - 1} satır daha` : '';
    const room = BODY_MAX - length - (out.length ? 1 : 0) - (tail ? tail.length + 1 : 0);
    if (room > 1) {
      out.push(lines[0].slice(0, room - 1) + '…');
      dropped -= 1;
    }
  }
  if (dropped) out.push(`+${dropped} satır daha`);

  const todayCount = known.filter((k) => k.date === today).length;
  const title =
    known.length === 0
      ? 'Ritim · Sabah özeti'
      : todayCount > 0
        ? `Ritim · Bugün ${todayCount}, ${input.days} günde ${known.length} iş`
        : `Ritim · ${input.days} günde ${known.length} iş`;
  return { title: title.slice(0, TITLE_MAX), body: out.join('\n') };
}
