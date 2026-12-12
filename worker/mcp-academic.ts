import {
  LETTER_SCALE,
  computeTotals,
  courseStatus,
  groupBySemester,
  latestGraded,
  normCode,
  prereqGraph,
  simulateGpa,
  summaryMismatches,
  type Academic,
} from '../src/lib/academic.ts';
import { activeTerm, academicWeekForDate } from '../src/lib/academics.ts';
import { addDays, calendarDay, eventsInRange } from '../src/lib/academic-calendar.ts';
import { today } from '../src/lib/model.ts';
import { loadMeta, registerMcpTool } from './mcp.ts';

// Read-only MCP tools for the Academic status tab (curriculum, attempts, prerequisites, GPA) and the academic
// calendar. Nothing here writes; the data is edited in the Ritim app.

const json = (data: unknown) => [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }];

export function academicStatusPayload(academic: Academic | undefined) {
  if (!academic || academic.courses.length === 0) {
    return { empty: true, note: 'Academic status is empty; set it up in the Ritim "Akademik durum" tab.' };
  }
  const totals = computeTotals(academic.courses);
  const graph = prereqGraph(academic.courses);
  const sim = simulateGpa(academic);
  const course = (c: Academic['courses'][number]) => {
    const info = graph.get(normCode(c.code));
    const latest = c.attempts.at(-1) ?? null;
    return {
      code: c.code,
      name: c.name,
      type: c.required ? 'Z (required)' : 'S (elective)',
      credit: c.credit,
      ects: c.ects,
      status: courseStatus(c),
      grade: latestGraded(c)?.grade ?? null,
      term: latest?.term ?? null,
      takenAs: c.takenAs || null,
      attempts: c.attempts,
      prereqs: c.prereqs,
      lockedBy: info?.missing.length ? info.missing : undefined,
      blocks: info?.blocks.length ? info.blocks : undefined,
      note: c.note || undefined,
    };
  };
  return {
    summary: {
      official: academic.summary,
      computedFromTable: totals,
      mismatches: summaryMismatches(academic, totals),
      gpaWeighting: 'ECTS (AGÜ: GPA = sum(points × ECTS) / sum(ECTS); latest graded attempt counts; S/U/EX/W/I excluded; NA = 0)',
    },
    letterScale: LETTER_SCALE.map(({ letter, points, confirmed }) => ({ letter, points, confirmed })),
    semesters: groupBySemester(academic.courses).map((s) => ({
      semester: s.year === null ? 'other (outside the curriculum plan)' : `year ${s.year} ${s.season}`,
      courses: s.courses.map(course),
    })),
    prerequisites: academic.courses
      .filter((c) => c.prereqs.length)
      .map((c) => ({ course: c.code, requires: c.prereqs, missing: graph.get(normCode(c.code))?.missing ?? [] })),
    blocking: academic.courses
      .map((c) => ({ course: c.code, status: courseStatus(c), blocks: graph.get(normCode(c.code))?.blocks ?? [] }))
      .filter((b) => b.blocks.length && b.status !== 'passed'),
    simulation: sim.courses.length
      ? { scenario: sim.courses, currentGpa: sim.base, projectedGpa: sim.gpa, gpaEcts: sim.gpaEcts, basis: sim.basis }
      : null,
    aiNotesAvailable: academic.aiNotes.trim().length > 0,
  };
}

registerMcpTool({
  name: 'get_academic_status',
  description:
    'Get the Ritim Academic status: official GPA (GANO, ECTS-weighted) and credit/ECTS summary, the curriculum per semester (year 1 fall → year 4 spring) with each course code, name, Z/S, credit, ECTS, status (passed/taking/failed/notTaken), latest letter grade, term and attempt history, prerequisites (lockedBy = unmet prerequisites, blocks = courses it gates), and the saved GPA scenario. Preparatory courses are excluded.',
  scope: 'mcp-read',
  inputSchema: { type: 'object', properties: {} },
  handler: async (_args, env) => {
    const { config } = await loadMeta(env);
    return json(academicStatusPayload(config.academic));
  },
});

registerMcpTool({
  name: 'get_ai_notes',
  description:
    'Get the free-form notes the student keeps for AI assistants in the Ritim Academic status tab (important context, e.g. why a course could not be taken). Read these before giving academic advice.',
  scope: 'mcp-read',
  inputSchema: { type: 'object', properties: {} },
  handler: async (_args, env) => {
    const { config } = await loadMeta(env);
    const notes = config.academic?.aiNotes.trim() ?? '';
    return json({ notes: notes || null, note: notes ? undefined : 'No AI notes yet.' });
  },
});

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

registerMcpTool({
  name: 'get_academic_calendar',
  description:
    'Get academic calendar events (term dates, holidays, breaks, make-up days, exams, registration, deadlines, grade announcements) overlapping a date range, plus today\'s status (classes off / half day / make-up day) and the active term week. Defaults to today … +60 days; at most 400 days.',
  scope: 'mcp-read',
  inputSchema: {
    type: 'object',
    properties: {
      from: { type: 'string', description: 'YYYY-MM-DD (default: today)' },
      to: { type: 'string', description: 'YYYY-MM-DD (default: from + 60 days)' },
    },
  },
  handler: async (args, env) => {
    const now = today();
    const from = typeof args.from === 'string' && DATE_RE.test(args.from) ? args.from : now;
    let to = typeof args.to === 'string' && DATE_RE.test(args.to) ? args.to : addDays(from, 60);
    if (to < from) throw Error('"to" must not be before "from".');
    if (to > addDays(from, 400)) to = addDays(from, 400);
    const { config } = await loadMeta(env);
    const calendar = config.academicCalendar;
    const day = calendarDay(calendar, now);
    const term = activeTerm(config);
    const week = academicWeekForDate(term, now);
    return json({
      today: now,
      todayStatus: {
        classesOff: day.off,
        halfDayFrom: day.offFrom,
        reason: day.offLabel,
        makeupDay: day.makeup ? { label: day.makeup.label, followsScheduleOf: day.makeup.makeupFor ?? null } : null,
      },
      term: { name: term.name, week: week.week, isBreak: week.isBreak },
      range: { from, to },
      source: calendar?.source || null,
      events: eventsInRange(calendar, from, to).map((e) => ({
        kind: e.kind,
        label: e.label,
        start: e.start,
        end: e.end,
        fromTime: e.fromTime,
        makeupFor: e.kind === 'makeup' ? (e.makeupFor ?? null) : undefined,
        unconfirmed: e.unconfirmed || undefined,
      })),
      note: calendar?.events.length ? undefined : 'Academic calendar is empty; load it in the Ritim "Dersler & takvim" tab.',
    });
  },
});
