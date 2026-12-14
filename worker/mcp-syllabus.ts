import { academicWeekForDate, resolveCourses, type Course } from '../src/lib/academics.ts';
import { courseCodeTokens } from '../src/lib/canvas-announcements.ts';
import { today } from '../src/lib/model.ts';
import { foldTr } from '../src/lib/search.ts';
import {
  examsFor,
  gradeWeightsFor,
  sortSyllabusWeeks,
  syllabusProgress,
  termForCourse,
  weekDates,
} from '../src/lib/syllabus.ts';
import { loadMeta, registerMcpTool } from './mcp.ts';

// Read-only MCP tool for course syllabi (planned vs. actually covered topics, resources, notes,
// plus joined grade weights and exam dates). Nothing here writes; syllabi are edited in the Ritim app.

const json = (data: unknown) => [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }];

const compactCode = (s: string) => foldTr(s).replace(/\s+/g, '');

/** Match a free-text course query (Ritim id, code with/without spaces, or name) against one course. */
export function matchesCourseQuery(
  query: string,
  courseId: string,
  course: Course | undefined,
): boolean {
  const qFold = foldTr(query).trim();
  if (!qFold) return true;
  const qCompact = compactCode(query);

  if (foldTr(courseId) === qFold) return true;
  if (!course) return false;

  if (course.code && compactCode(course.code) === qCompact) return true;
  const qTokens = courseCodeTokens(query);
  if (qTokens.length && courseCodeTokens(course.code).some((t) => qTokens.includes(t))) return true;

  const nameFold = foldTr(course.name).trim();
  if (nameFold && (nameFold === qFold || nameFold.includes(qFold))) return true;
  return false;
}

const GUIDANCE =
  'In each week, "planned" is the syllabus plan and may be outdated; "actual" and "status" record what really happened and take precedence whenever they differ. Past weeks whose status is still "open" are unknown, NOT covered. For relevance to the student\'s department and curriculum, also read get_academic_status and get_ai_notes.';

registerMcpTool({
  name: 'get_syllabus',
  description:
    'Read-only. Get saved course syllabi from Ritim: weekly planned topics vs. actually covered topics (status and actual), progress summary, textbooks/resources, course notes, plus joined grade weights and exam dates. Optional "course" filters by Ritim course id, code, or name.',
  scope: 'mcp-read',
  inputSchema: {
    type: 'object',
    properties: {
      course: {
        type: 'string',
        description: 'Optional Ritim course id, code (e.g. "EE 204" or "EE204"), or course name.',
      },
    },
  },
  handler: async (args, env) => {
    const { config } = await loadMeta(env);
    const saved = config.syllabi?.courses ?? [];
    if (saved.length === 0) {
      return json({
        empty: true,
        note: 'No syllabus yet; add one in the Ritim "Not durumu" tab → İzlence.',
      });
    }

    const allCourses = resolveCourses(config);
    const byId = new Map(allCourses.map((c) => [c.id, c]));
    const rawFilter = typeof args.course === 'string' ? args.course.trim() : '';

    const matched = rawFilter
      ? saved.filter((s) => matchesCourseQuery(rawFilter, s.courseId, byId.get(s.courseId)))
      : saved;

    if (rawFilter && matched.length === 0) {
      const available = saved.map((s) => {
        const c = byId.get(s.courseId);
        return { id: s.courseId, code: c?.code ?? '', name: c?.name ?? s.courseId };
      });
      const codes = available.map((a) => (a.code ? `${a.code} (${a.id})` : a.id)).join(', ');
      return json({
        found: false,
        query: rawFilter,
        message: `Course "${rawFilter}" was not found in saved syllabi. Available courses: ${codes}.`,
        availableCourses: available,
      });
    }

    const now = today();
    const courses = matched.map((s) => {
      const courseObj = byId.get(s.courseId);
      const term = termForCourse(courseObj, config);
      const currentWeek = academicWeekForDate(term, now).week;
      const weights = gradeWeightsFor(s.courseId, allCourses, config.gradebook);
      const courseExams = examsFor(s.courseId, config.exams, allCourses, term.weekOneStart);
      return {
        course: {
          id: s.courseId,
          code: courseObj?.code ?? '',
          name: courseObj?.name ?? s.courseId,
        },
        term: {
          name: term.name,
          currentWeek,
          totalWeeks: term.totalWeeks,
        },
        weeks: sortSyllabusWeeks(s.weeks).map((w) => ({
          week: w.week,
          dates: weekDates(term, w.week),
          planned: w.planned,
          status: w.status,
          actual: w.actual,
          note: w.note,
        })),
        progress: syllabusProgress(s, currentWeek),
        resources: s.resources,
        note: s.note,
        source: s.source,
        gradeWeights: weights
          ? {
              code: weights.code,
              unconfirmed: weights.unconfirmed,
              components: weights.components,
              rules: weights.rules,
            }
          : null,
        ...(weights
          ? {}
          : { gradeWeightsHint: 'No grade weights matched in the gradebook; add or edit them in the Ritim "Not durumu" tab.' }),
        exams: courseExams.map((e) => ({
          id: e.id,
          label: e.label,
          start: e.start || null,
          end: e.end || null,
          note: e.note,
          source: e.source,
        })),
      };
    });

    return json({
      today: now,
      guidance: GUIDANCE,
      courses,
    });
  },
});
