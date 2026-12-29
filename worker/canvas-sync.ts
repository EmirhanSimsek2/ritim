import { resolveCourses, type Course } from '../src/lib/academics.ts';
import {
  announcementToIngestItem,
  istanbulDate,
  keepCanvasSuggestion,
  matchRitimCourse,
  type CanvasCourseRef,
} from '../src/lib/canvas-announcements.ts';
import { leftCourseFilter, type CourseFilter } from '../src/lib/course-filter.ts';
import type { Gradebook } from '../src/lib/grades-schema.ts';
import { isOfflineSubmission, type DigestAssignment } from '../src/lib/morning-digest.ts';
import type { Exam, TrackerState } from '../src/lib/model.ts';
import { CanvasError, createCanvasClient, htmlToText, localTime, type CanvasEnv } from './canvas-client.ts';
import { activeCourses, recentAnnouncements, upcomingAssignments, type CanvasCourse } from './canvas-queries.ts';
import { recordJob } from './job-status.ts';
import { ingestSuggestionItems, PUSH_STYLE, type MailIngestEnv, type SuggestionItem } from './mail-ingest.ts';
import { readPrefs } from './push.ts';
import { canvasAiKey, USAGE_BUDGET } from './usage-budget.ts';

// Cron jobs over Canvas: the announcement scan (new announcements → shared suggestion pipeline → pending cards)
// and the unsubmitted-assignment list for the morning digest. Read-only towards Canvas; never writes the state.

export interface CanvasSyncEnv extends MailIngestEnv, CanvasEnv {}

/** Istanbul hours (at :30, from the per-minute cron) of the announcement scan; the half hour before the digest is added on top. */
export const SCAN_HOURS = [7, 10, 13, 16, 19, 22] as const;
const FIRST_SCAN_DAYS = 7;
const SCAN_DAYS = 3;
/** AI calls (= new announcements) per run; the rest waits for the next run. */
export const MAX_ANNOUNCEMENTS_PER_RUN = 5;
/** D1 allows 100 bound parameters per query; the seen-check binds one per announcement. */
const MAX_SEEN_CHECK = 90;
const SEEN_PREFIX = 'canvas-seen:';

export function isScanHour(hour: number, digestHour: number): boolean {
  return (SCAN_HOURS as readonly number[]).includes(hour) || hour === (digestHour + 23) % 24;
}

export function istanbulHour(now: Date): number {
  return Number(
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Istanbul', hour: '2-digit', hourCycle: 'h23' }).format(now),
  );
}

type CanvasConfig = {
  courses: readonly Course[];
  exams: readonly Exam[];
  gradebook: Gradebook | null;
  /** Ignored or dropped courses: neither scanned nor in the digest. */
  isLeft: CourseFilter;
};

/** Read-only view of the tracker config (no row is created, unlike the MCP loader). */
export async function readCanvasConfig(env: Pick<CanvasSyncEnv, 'DB' | 'CANVAS_IGNORED_COURSES'>): Promise<CanvasConfig> {
  const row = await env.DB.prepare("SELECT config FROM tracker_meta WHERE id='owner'").first<{ config: string }>();
  let config: Partial<TrackerState> = {};
  try {
    config = row ? (JSON.parse(row.config) as Partial<TrackerState>) : {};
  } catch {
    config = {};
  }
  return {
    courses: resolveCourses(config),
    exams: config.exams ?? [],
    gradebook: config.gradebook ?? null,
    isLeft: leftCourseFilter(env.CANVAS_IGNORED_COURSES, config.academic?.courses),
  };
}

const followed = (courses: CanvasCourse[], isLeft: CourseFilter) =>
  courses.filter((c) => !isLeft({ code: c.course_code ?? '', name: c.name ?? '' }));

const courseRef = (c: CanvasCourse): CanvasCourseRef => ({ id: c.id, name: c.name ?? '', code: c.course_code ?? '' });

export type ScanResult = {
  ran: boolean;
  reason?: 'disabled' | 'not_configured' | 'not_due';
  error?: string;
  found: number;
  processed: number;
  created: number;
  pushed: number;
};

/**
 * Scans recent Canvas announcements; only unseen ones reach the AI (seen ids are kept in notification_sent_log
 * for 60 days, even when no card was created, so a skipped announcement is never paid for twice).
 */
export async function runCanvasAnnouncementScan(
  env: CanvasSyncEnv,
  { now = new Date(), fetchImpl = fetch, force = false }: { now?: Date; fetchImpl?: typeof fetch; force?: boolean } = {},
): Promise<ScanResult> {
  const empty = { found: 0, processed: 0, created: 0, pushed: 0 };
  // Called every minute: no database read before the half hour.
  if (!force && now.getUTCMinutes() !== 30) return { ran: false, reason: 'not_due', ...empty };
  const prefs = await readPrefs(env);
  if (!prefs.canvasEnabled) return { ran: false, reason: 'disabled', ...empty };
  if (!env.CANVAS_TOKEN?.trim()) return { ran: false, reason: 'not_configured', ...empty };
  if (!force && !isScanHour(istanbulHour(now), prefs.digestHour)) {
    return { ran: false, reason: 'not_due', ...empty };
  }

  const nowMs = now.valueOf();
  try {
    const client = createCanvasClient(env, fetchImpl);
    // Backfill 7 days until the scan itself has seen an announcement; job_status.canvas is also set by the digest's
    // assignment fetch, so it cannot tell whether a scan ever ran.
    const scannedBefore = await env.DB.prepare(
      "SELECT 1 FROM notification_sent_log WHERE dedupe_key LIKE 'canvas-seen:%' LIMIT 1",
    ).first();
    const days = scannedBefore ? SCAN_DAYS : FIRST_SCAN_DAYS;
    const config = await readCanvasConfig(env);
    const courses = followed((await activeCourses(client)).courses, config.isLeft);
    const { items } = await recentAnnouncements(client, courses, days, nowMs);
    const recent = items.filter((a) => typeof a.id === 'number').slice(0, MAX_SEEN_CHECK);

    let unseen = recent;
    if (recent.length) {
      const keys = recent.map((a) => `${SEEN_PREFIX}${a.id}`);
      const { results } = await env.DB.prepare(
        `SELECT dedupe_key FROM notification_sent_log WHERE dedupe_key IN (${keys.map(() => '?').join(',')})`,
      )
        .bind(...keys)
        .all<{ dedupe_key: string }>();
      const seen = new Set(results.map((r) => r.dedupe_key));
      unseen = recent.filter((a) => !seen.has(`${SEEN_PREFIX}${a.id}`));
    }
    // Oldest first, so a backlog is worked through in posting order.
    const batch = unseen.reverse().slice(0, MAX_ANNOUNCEMENTS_PER_RUN);

    let created = 0;
    let pushed = 0;
    if (batch.length) {
      const byContext = new Map(courses.map((c) => [`course_${c.id}`, c]));
      const today = istanbulDate(nowMs)!;
      const ingestItems: SuggestionItem[] = batch.map((a) => {
        const course = byContext.get(a.context_code ?? '');
        const item = announcementToIngestItem(
          {
            id: a.id,
            canvasCourseId: course?.id ?? 0,
            title: a.title ?? '',
            text: htmlToText(a.message, 4_000),
            postedAt: a.posted_at ?? new Date(nowMs).toISOString(),
            url: a.html_url ?? null,
            author: a.author?.display_name ?? null,
          },
          course?.name ?? course?.course_code ?? '',
        );
        return {
          ...item,
          referenceDate: istanbulDate(item.receivedAt) ?? today,
          courseHint: course ? matchRitimCourse(courseRef(course), config.courses, config.gradebook) : null,
          link: a.html_url ?? null,
        };
      });
      const result = await ingestSuggestionItems(
        env,
        ingestItems,
        {
          source: 'canvas',
          subBudget: { key: canvasAiKey, limit: USAGE_BUDGET.canvasAiNeuronsPerDay },
          keep: (s, item) => keepCanvasSuggestion(s, today, config.exams, istanbulDate(item.receivedAt)),
          pushEnabled: async () => true,
          ...PUSH_STYLE.canvas,
        },
        nowMs,
        fetchImpl,
      );
      created = result.created;
      pushed = result.pushed;
      await env.DB.batch(
        batch.map((a) =>
          env.DB.prepare('INSERT OR IGNORE INTO notification_sent_log(dedupe_key,sent_at) VALUES(?,?)').bind(
            `${SEEN_PREFIX}${a.id}`,
            nowMs,
          ),
        ),
      );
    }
    await recordJob(env.DB, 'canvas', nowMs);
    return { ran: true, found: recent.length, processed: batch.length, created, pushed };
  } catch (cause) {
    if (!(cause instanceof CanvasError)) throw cause;
    await recordJob(env.DB, 'canvas', nowMs, cause.message);
    return { ran: true, error: cause.message, ...empty };
  }
}

/** Unsubmitted Canvas assignments due within `days` for the digest; a Canvas failure is recorded, not thrown. */
export async function loadDigestAssignments(
  env: CanvasSyncEnv,
  config: CanvasConfig,
  days: number,
  nowMs: number,
  fetchImpl: typeof fetch = fetch,
): Promise<{ assignments: DigestAssignment[]; incomplete: boolean; error?: string }> {
  if (!env.CANVAS_TOKEN?.trim()) return { assignments: [], incomplete: false };
  try {
    const client = createCanvasClient(env, fetchImpl);
    const courses = followed((await activeCourses(client)).courses, config.isLeft);
    const { items, errors, partial } = await upcomingAssignments(client, courses, days + 1, nowMs);
    const mapped = new Map(courses.map((c) => [c.id, matchRitimCourse(courseRef(c), config.courses, config.gradebook)]));
    const assignments = items
      .filter(({ assignment: a }) => !a.submission?.submitted_at && !a.submission?.excused)
      .map(({ course, assignment: a }) => ({
        courseId: mapped.get(course.id) ?? null,
        canvasCourse: course.name ?? course.course_code ?? '',
        name: a.name ?? '',
        due: localTime(a.due_at) ?? '',
        offline: isOfflineSubmission(a.submission_types),
      }))
      .filter((a) => a.name && a.due);
    await recordJob(env.DB, 'canvas', nowMs);
    // 403 / 404: the course has no assignment list for students, which is not a gap.
    const incomplete = partial || errors.some((e) => !/^Canvas 40[34]:/.test(e.error));
    return { assignments, incomplete };
  } catch (cause) {
    if (!(cause instanceof CanvasError)) throw cause;
    await recordJob(env.DB, 'canvas', nowMs, cause.message);
    return { assignments: [], incomplete: true, error: cause.message };
  }
}
