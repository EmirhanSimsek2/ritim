import { activeTerm, resolveCourses } from '../src/lib/academics.ts';
import { goalsAt, goalSchedule, scheduleGoals } from '../src/lib/goals.ts';
import {
  addMilestoneCompletion,
  matchingGoalsForProject,
  milestoneCompletionSchema,
  milestoneGoalSchema,
  milestoneProgress,
  MILESTONE_PERIODS,
} from '../src/lib/milestone-goals.ts';
import { dateSchema, goalSchema, today, weekStart, type Goals, type TrackerState } from '../src/lib/model.ts';
import {
  activeProjects,
  createPart,
  createProject,
  createStep,
  defaultCreateStatus,
  needsWipSwap,
  projectSchema,
  PROJECT_KINDS,
  PROJECT_STATUSES,
  upsertProject,
  type Project,
} from '../src/lib/projects.ts';
import { loadMeta, registerMcpTool, textResult } from './mcp.ts';
import { check, editConfig, idArg, pastOrToday, pickArgs, requireChange } from './mcp-edit.ts';

// MCP tools that write projects and goals with the same rules as the app: WIP limit, past goal weeks stay as they were,
// no output record on a future day. Deleting is in worker/mcp-delete.ts.

/** Optional text fields of a project: an empty string clears them. */
const CLEARABLE = ['courseId', 'dueDate', 'location', 'parkNote'] as const;

const listOf = (value: unknown, name: string): unknown[] => {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw Error(`${name} bir liste olmalı.`);
  return value;
};

registerMcpTool({
  name: 'save_project',
  description:
    'Create a project (omit projectId) or change one (send projectId from list_projects; only the sent fields change). Can add steps and parts, and tick or rename existing steps. Only a limited number of projects can be active at once: when the limit is full, park another one first. To remove a project, step or part use delete_record.',
  scope: 'mcp-append',
  inputSchema: {
    type: 'object',
    properties: {
      projectId: { type: 'string' },
      name: { type: 'string', description: 'Required for a new project (max 60 characters)' },
      note: { type: 'string', description: 'Replaces the whole note' },
      status: { type: 'string', enum: [...PROJECT_STATUSES] },
      kind: { type: 'string', enum: [...PROJECT_KINDS] },
      courseId: { type: 'string', description: 'Empty string clears it' },
      dueDate: { type: 'string', description: 'YYYY-MM-DD; empty string clears it' },
      location: { type: 'string', description: 'Empty string clears it' },
      parkNote: { type: 'string', description: 'Where the work stopped; empty string clears it' },
      addSteps: { type: 'array', items: { type: 'string' } },
      updateSteps: {
        type: 'array',
        items: {
          type: 'object',
          properties: { id: { type: 'string' }, text: { type: 'string' }, done: { type: 'boolean' } },
          required: ['id'],
        },
      },
      addParts: {
        type: 'array',
        items: {
          type: 'object',
          properties: { name: { type: 'string' }, quantity: { type: 'number' } },
          required: ['name'],
        },
      },
    },
  },
  handler: async (args, env) => {
    const changes = pickArgs(args, ['name', 'note', 'status', 'kind', ...CLEARABLE]);
    const addSteps = listOf(args.addSteps, 'addSteps').map(String);
    const updateSteps = listOf(args.updateSteps, 'updateSteps') as { id?: unknown; text?: unknown; done?: unknown }[];
    const addParts = listOf(args.addParts, 'addParts') as { name?: unknown; quantity?: unknown }[];
    if (!addSteps.length && !updateSteps.length && !addParts.length) requireChange(changes);
    for (const key of CLEARABLE) if (changes[key] === '') changes[key] = undefined;
    const now = Date.now();
    return textResult(
      await editConfig(env, (config) => {
        const previous = args.projectId ? config.projects.find((p) => p.id === args.projectId) : undefined;
        if (args.projectId && !previous) throw Error('Bu kimlikle bir proje yok; list_projects ile kontrol et.');
        if (changes.courseId !== undefined && !resolveCourses(config).some((c) => c.id === changes.courseId))
          throw Error('Bilinmeyen ders; list_courses_and_schedule ile kontrol et.');
        const base: Project =
          previous ??
          createProject('', now, crypto.randomUUID(), {
            status: defaultCreateStatus(config.projects, config.projectWipLimit),
          });
        const steps = (base.steps ?? []).map((step) => {
          const change = updateSteps.find((s) => s?.id === step.id);
          return change ? { ...step, ...pickArgs(change, ['text', 'done']) } : step;
        });
        if (updateSteps.some((s) => !steps.some((step) => step.id === s?.id)))
          throw Error('updateSteps içinde bu projede olmayan bir adım var; list_projects ile kontrol et.');
        const project = check(projectSchema, {
          ...base,
          ...changes,
          ...(steps.length || addSteps.length
            ? { steps: [...steps, ...addSteps.map((text) => createStep(text, crypto.randomUUID()))] }
            : {}),
          parts: [
            ...base.parts,
            ...addParts.map((p) => createPart(String(p?.name ?? ''), (p?.quantity ?? 1) as number, crypto.randomUUID())),
          ],
          updatedAt: now,
        });
        if (needsWipSwap(config.projects, project.id, project.status, config.projectWipLimit)) {
          const names = activeProjects(config.projects).map((p) => `${p.name} (${p.id})`).join(', ');
          throw Error(`Aktif proje sınırı dolu. Önce birini parked yap: ${names}.`);
        }
        const finished = project.status === 'done' && previous?.status !== 'done';
        const goals = finished ? matchingGoalsForProject(config.milestoneGoals, project) : [];
        return {
          patch: { projects: upsertProject(config.projects, project) },
          result: {
            ok: true,
            ...(previous ? {} : { created: true }),
            project,
            ...(goals.length
              ? {
                  matchingGoals: goals.map((g) => ({ id: g.id, title: g.title })),
                  hint: 'Ask the user whether this finished project counts for these goals; if yes call log_milestone with projectId.',
                }
              : {}),
          },
        };
      }),
    );
  },
});

registerMcpTool({
  name: 'list_goals',
  description:
    'List the study / reading / sleep goal periods (each is valid from its Monday until the next one) and the output goals with their ids, progress and logged completions.',
  scope: 'mcp-read',
  inputSchema: { type: 'object', properties: {} },
  handler: async (_args, env) => {
    const { config } = await loadMeta(env);
    const now = today();
    const term = activeTerm(config);
    return textResult({
      today: now,
      current: goalsAt(config, now) ?? null,
      periods: goalSchedule(config),
      milestoneGoals: (config.milestoneGoals ?? []).map((goal) => {
        const { done, target, met } = milestoneProgress(goal, now, term);
        return { ...goal, progress: { done, target, met } };
      }),
      note: 'courseHours and studyTotal are weekly hours.',
    });
  },
});

registerMcpTool({
  name: 'set_goals',
  description:
    'Set study hours per course, daily reading pages and sleep hours from a given week on (this week or later; past weeks keep their goals). Only the sent fields change, the rest is taken over from the goals valid that week.',
  scope: 'mcp-append',
  inputSchema: {
    type: 'object',
    properties: {
      from: { type: 'string', description: 'YYYY-MM-DD, any day of the first week (defaults to this week)' },
      courseHours: {
        type: 'object',
        additionalProperties: { type: ['number', 'null'] },
        description: 'Weekly hours by course id; courses not listed keep their hours, null removes one',
      },
      pages: { type: ['number', 'null'], description: 'Pages per day; null removes the goal' },
      sleepHours: { type: ['number', 'null'], description: 'Hours per night; null removes the goal' },
      studyMode: { type: 'string', enum: ['weekly', 'daily'], description: 'daily splits the weekly hours over studyDays' },
      studyDays: { type: 'array', items: { type: 'number' }, description: '0=Sunday … 6=Saturday (studyMode "daily")' },
    },
  },
  handler: async (args, env) => {
    const from = args.from ?? today();
    if (!dateSchema.safeParse(from).success) throw Error('from: geçerli bir tarih gir (YYYY-MM-DD).');
    const week = weekStart(from as string);
    const changes = pickArgs(args, ['courseHours', 'studyMode', 'studyDays'], ['pages', 'sleepHours']);
    requireChange(changes);
    return textResult(
      await editConfig(env, (config) => {
        const base: Goals = goalsAt(config, week) ?? {
          from: week, studyTotal: null, courseHours: {}, pages: null, sleepHours: null,
        };
        const next: Record<string, unknown> = { ...base, ...changes, from: week };
        if (changes.courseHours !== undefined) {
          if (typeof changes.courseHours !== 'object' || Array.isArray(changes.courseHours))
            throw Error('courseHours ders kimliği → saat biçiminde olmalı.');
          const ids = new Set(resolveCourses(config).map((c) => c.id));
          const unknown = Object.keys(changes.courseHours as object).filter((id) => !ids.has(id));
          if (unknown.length) throw Error(`Bilinmeyen ders: ${unknown.join(', ')}.`);
          const hours = Object.fromEntries(
            Object.entries({ ...base.courseHours, ...(changes.courseHours as object) }).filter(([, value]) => value !== null),
          );
          next.courseHours = hours;
          next.studyTotal = Object.keys(hours).length ? Object.values(hours).reduce((sum, h) => sum + Number(h), 0) : null;
        }
        if (next.studyMode !== 'daily') delete next.studyDays;
        const goal = check(goalSchema, next);
        // Only `goals` and `goalHistory` are read and changed here.
        const { goals, goalHistory } = scheduleGoals(config as TrackerState, goal);
        return { patch: { goals, goalHistory }, result: { ok: true, goal } };
      }),
    );
  },
});

registerMcpTool({
  name: 'save_milestone_goal',
  description:
    'Create an output goal such as "1 PCB every month" (omit goalId) or change one (send goalId from list_goals; only the sent fields change). archived: true hides a finished goal and keeps its records. To remove one use delete_record.',
  scope: 'mcp-append',
  inputSchema: {
    type: 'object',
    properties: {
      goalId: { type: 'string' },
      title: { type: 'string', description: 'Required for a new goal (max 80 characters)' },
      period: { type: 'string', enum: [...MILESTONE_PERIODS], description: 'Default monthly' },
      targetCount: { type: 'number', description: 'Default 1' },
      unit: { type: 'string', description: 'e.g. "ürün" (default "adet")' },
      linkedProjectKind: { type: 'string', enum: [...PROJECT_KINDS, ''], description: 'Empty string clears it' },
      archived: { type: 'boolean' },
    },
  },
  handler: async (args, env) => {
    const changes = pickArgs(args, ['title', 'period', 'targetCount', 'unit', 'linkedProjectKind', 'archived']);
    requireChange(changes);
    if (changes.linkedProjectKind === '') changes.linkedProjectKind = undefined;
    return textResult(
      await editConfig(env, (config) => {
        const goals = config.milestoneGoals ?? [];
        const previous = args.goalId ? goals.find((g) => g.id === args.goalId) : undefined;
        if (args.goalId && !previous) throw Error('Bu kimlikle bir çıktı hedefi yok; list_goals ile kontrol et.');
        const goal = check(milestoneGoalSchema, {
          ...(previous ?? {
            id: crypto.randomUUID(), title: '', period: 'monthly', targetCount: 1, unit: 'adet',
            completions: [], archived: false, createdAt: Date.now(),
          }),
          ...changes,
        });
        return {
          patch: { milestoneGoals: previous ? goals.map((g) => (g.id === goal.id ? goal : g)) : [...goals, goal] },
          result: { ok: true, ...(previous ? {} : { created: true }), goal },
        };
      }),
    );
  },
});

registerMcpTool({
  name: 'log_milestone',
  description: 'Record one finished output for an output goal (today or a past day).',
  scope: 'mcp-append',
  inputSchema: {
    type: 'object',
    properties: {
      goalId: { type: 'string', description: 'Goal id from list_goals' },
      date: { type: 'string', description: 'YYYY-MM-DD (defaults to today)' },
      note: { type: 'string', description: 'Max 80 characters' },
      projectId: { type: 'string', description: 'Finished project this output belongs to' },
    },
    required: ['goalId'],
  },
  handler: async (args, env) => {
    const goalId = idArg(args, 'goalId', 'list_goals');
    const completion = check(milestoneCompletionSchema, {
      id: crypto.randomUUID(),
      date: pastOrToday(args.date),
      note: args.note ?? '',
      ...pickArgs(args, ['projectId']),
    });
    return textResult(
      await editConfig(env, (config) => {
        const goals = config.milestoneGoals ?? [];
        if (!goals.some((g) => g.id === goalId)) throw Error('Bu kimlikle bir çıktı hedefi yok; list_goals ile kontrol et.');
        if (completion.projectId && !config.projects.some((p) => p.id === completion.projectId))
          throw Error('Bu kimlikle bir proje yok; list_projects ile kontrol et.');
        const next = addMilestoneCompletion(goals, goalId, completion);
        const goal = next.find((g) => g.id === goalId)!;
        if (!goal.completions.includes(completion)) throw Error('Bu proje bu hedefte zaten kayıtlı.');
        const { done, target, met } = milestoneProgress(goal, today(), activeTerm(config));
        return { patch: { milestoneGoals: next }, result: { ok: true, completion, progress: { done, target, met } } };
      }),
    );
  },
});
