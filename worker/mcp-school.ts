import {
  activeTerm,
  courseSchema,
  DEFAULT_COURSE_COLORS,
  isSlotSkipped,
  makeCourseId,
  resolveCourses,
  scheduleSlotSchema,
  toggleSlotWeekSkip,
} from '../src/lib/academics.ts';
import { GRADE_KINDS, newGradeId } from '../src/lib/grades.ts';
import { dateSchema, EXAM_KINDS, examSchema, weekStart } from '../src/lib/model.ts';
import { foldTr } from '../src/lib/search.ts';
import { registerMcpTool, textResult } from './mcp.ts';
import { check, editConfig, idArg, pickArgs, requireChange, type Config } from './mcp-edit.ts';

// MCP tools that change existing exams, class sessions, courses and manual grades. Only the sent fields change;
// deleting is in worker/mcp-delete.ts.

function knownCourse(config: Config, id: unknown): string {
  if (!resolveCourses(config).some((c) => c.id === id))
    throw Error('Bilinmeyen ders; list_courses_and_schedule ile kontrol et.');
  return id as string;
}

registerMcpTool({
  name: 'update_exam',
  description:
    'Change an existing exam, quiz or deadline; only the fields you send change. Use it when a date, time or title was corrected instead of adding a second record. To remove one use delete_record with type "exam".',
  scope: 'mcp-append',
  inputSchema: {
    type: 'object',
    properties: {
      examId: { type: 'string', description: 'Exam id from list_exams' },
      courseId: { type: 'string' },
      label: { type: 'string' },
      start: { type: 'string', description: 'YYYY-MM-DD, or empty when the day is not known' },
      end: { type: 'string', description: 'YYYY-MM-DD, or empty for a single day' },
      time: { type: 'string', description: 'HH:mm (Europe/Istanbul); empty string clears it' },
      kind: { type: 'string', enum: [...EXAM_KINDS] },
      note: { type: 'string', description: 'Replaces the whole note' },
    },
    required: ['examId'],
  },
  handler: async (args, env) => {
    const id = idArg(args, 'examId', 'list_exams');
    const { courseId, ...changes } = pickArgs(args, ['courseId', 'label', 'start', 'end', 'time', 'kind', 'note']);
    requireChange({ ...changes, ...(courseId === undefined ? {} : { courseId }) });
    if (changes.time === '') changes.time = undefined;
    return textResult(
      await editConfig(env, (config) => {
        const previous = config.exams.find((e) => e.id === id);
        if (!previous) throw Error('Bu kimlikle bir sınav yok; list_exams ile kontrol et.');
        const exam = check(examSchema, {
          ...previous,
          ...changes,
          ...(courseId === undefined ? {} : { course: knownCourse(config, courseId) }),
        });
        return {
          patch: { exams: config.exams.map((e) => (e.id === id ? exam : e)) },
          result: { ok: true, exam, previous },
        };
      }),
    );
  },
});

registerMcpTool({
  name: 'update_schedule_slot',
  description:
    'Change a weekly class session; only the fields you send change. Cancelled class or "I will not attend this week": send week + skipped (true crosses that week out, false brings it back). skippedTerm marks it as not attended all term. To remove a session use delete_record with type "schedule_slot".',
  scope: 'mcp-append',
  inputSchema: {
    type: 'object',
    properties: {
      slotId: { type: 'string', description: 'Slot id from list_courses_and_schedule' },
      courseId: { type: 'string' },
      weekday: { type: 'number', description: '1=Mon..6=Sat, 0=Sun' },
      start: { type: 'string', description: 'HH:MM' },
      end: { type: 'string', description: 'HH:MM' },
      room: { type: 'string' },
      kind: { type: 'string' },
      skippedTerm: { type: 'boolean' },
      week: { type: 'string', description: 'YYYY-MM-DD, any day of the week that "skipped" is about' },
      skipped: { type: 'boolean' },
    },
    required: ['slotId'],
  },
  handler: async (args, env) => {
    const id = idArg(args, 'slotId', 'list_courses_and_schedule');
    const changes = pickArgs(args, ['courseId', 'weekday', 'start', 'end', 'room', 'kind', 'skippedTerm']);
    const weekly = pickArgs(args, ['week', 'skipped']);
    requireChange({ ...changes, ...weekly });
    let week: string | null = null;
    if (Object.keys(weekly).length) {
      if (!dateSchema.safeParse(weekly.week).success || typeof weekly.skipped !== 'boolean')
        throw Error('Bir haftayı işaretlemek için week (YYYY-MM-DD) ve skipped (true/false) birlikte gerekli.');
      week = weekStart(weekly.week as string);
    }
    return textResult(
      await editConfig(env, (config) => {
        const slots = config.scheduleSlots ?? [];
        const previous = slots.find((s) => s.id === id);
        if (!previous) throw Error('Bu kimlikle bir ders oturumu yok; list_courses_and_schedule ile kontrol et.');
        if (changes.courseId !== undefined) knownCourse(config, changes.courseId);
        const slot = check(scheduleSlotSchema, { ...previous, ...changes });
        const patch: Partial<Config> = { scheduleSlots: slots.map((s) => (s.id === id ? slot : s)) };
        let skips = config.scheduleWeekSkips;
        if (week && isSlotSkipped(slot, week, skips).skipped !== weekly.skipped) {
          skips = toggleSlotWeekSkip(skips, week, slot);
          patch.scheduleWeekSkips = skips;
        }
        return {
          patch,
          result: { ok: true, slot, previous, ...(week ? { week, skipStatus: isSlotSkipped(slot, week, skips) } : {}) },
        };
      }),
    );
  },
});

registerMcpTool({
  name: 'save_course',
  description:
    'Add a course (omit courseId) or change one (send courseId; only the sent fields change). Courses are never deleted, because exams, notes and sessions refer to them: use archived: true for a dropped or finished course.',
  scope: 'mcp-append',
  inputSchema: {
    type: 'object',
    properties: {
      courseId: { type: 'string', description: 'Course id from list_courses_and_schedule; omit to add a new course' },
      name: { type: 'string', description: 'Required for a new course' },
      code: { type: 'string', description: 'e.g. "MATH 207"' },
      color: { type: 'string', description: '#rrggbb' },
      archived: { type: 'boolean' },
    },
  },
  handler: async (args, env) => {
    const changes = pickArgs(args, ['name', 'code', 'color', 'archived']);
    requireChange(changes);
    return textResult(
      await editConfig(env, (config) => {
        const courses = resolveCourses(config);
        if (args.courseId) {
          const id = knownCourse(config, args.courseId);
          const course = check(courseSchema, { ...courses.find((c) => c.id === id), ...changes });
          return { patch: { courses: courses.map((c) => (c.id === id ? course : c)) }, result: { ok: true, created: false, course } };
        }
        const label = String(changes.code || changes.name || '');
        const used = new Set(courses.map((c) => c.color));
        const course = check(courseSchema, {
          name: '',
          color: DEFAULT_COURSE_COLORS.find((c) => !used.has(c)) ?? DEFAULT_COURSE_COLORS[0],
          ...changes,
          id: makeCourseId(label, courses.map((c) => c.id)),
          termId: activeTerm(config).id,
        });
        return { patch: { courses: [...courses, course] }, result: { ok: true, created: true, course } };
      }),
    );
  },
});

registerMcpTool({
  name: 'save_grade',
  description:
    'Add a grade typed by hand to the Grades tab (omit itemId) or change one (send itemId from get_grades with includeItems). Canvas grades are read-only. To remove one use delete_record with type "grade".',
  scope: 'mcp-append',
  inputSchema: {
    type: 'object',
    properties: {
      course: { type: 'string', description: 'Course code as in get_grades, e.g. "MATH 207"; required for a new grade' },
      itemId: { type: 'string' },
      component: { type: 'string', description: `Component label as in get_grades, or its kind (${GRADE_KINDS.join(', ')})` },
      label: { type: 'string', description: 'e.g. "Quiz 2"' },
      score: { type: ['number', 'null'], description: 'null = not graded yet' },
      max: { type: 'number', description: 'Full score (default 100 for a new grade)' },
    },
  },
  handler: async (args, env) => {
    const { component, ...changes } = pickArgs(args, ['component', 'label', 'max'], ['score']);
    requireChange({ ...changes, ...(component === undefined ? {} : { component }) });
    return textResult(
      await editConfig(env, (config) => {
        const courses = config.gradebook?.courses ?? [];
        const code = (value: unknown) => foldTr(String(value ?? '')).replace(/\s+/g, '');
        const course = args.itemId
          ? courses.find((c) => c.items.some((i) => i.id === args.itemId))
          : courses.find((c) => c.id === args.course || (!!args.course && code(c.code) === code(args.course)));
        if (!course)
          throw Error(
            args.itemId
              ? 'Bu kimlikle elle girilmiş bir not yok; get_grades (includeItems: true) ile kontrol et.'
              : `Ders bulunamadı. Not durumundaki dersler: ${courses.map((c) => c.code).join(', ') || 'yok'}.`,
          );
        const previous = course.items.find((i) => i.id === args.itemId);
        let componentId = previous?.componentId;
        if (component !== undefined || !previous) {
          const query = foldTr(String(component ?? ''));
          const exact = course.components.filter((c) => c.id === component || foldTr(c.label) === query);
          const found = exact.length ? exact : course.components.filter((c) => c.kind === component);
          if (found.length !== 1)
            throw Error(`component tek bir bileşeni göstermeli: ${course.components.map((c) => c.label).join(', ') || 'yok'}.`);
          componentId = found[0].id;
        }
        const item = {
          ...(previous ?? { id: newGradeId(), label: '', score: null, max: 100 }),
          ...changes,
          componentId: componentId!,
        };
        const items = previous ? course.items.map((i) => (i.id === item.id ? item : i)) : [...course.items, item];
        return {
          // `mergeConfig` validates the whole gradebook, this item included.
          patch: { gradebook: { courses: courses.map((c) => (c === course ? { ...c, items } : c)) } },
          result: { ok: true, course: course.code, item, ...(previous ? { previous } : { created: true }) },
        };
      }),
    );
  },
});

