import {
  academicWeekForDate,
  activeCourses,
  activeTerm,
  isSlotSkipped,
  resolveCourses,
  scheduleSlotSchema,
  sortSlots,
} from '../src/lib/academics.ts';
import { sortExams } from '../src/lib/exams.ts';
import { goalsAt, readingGoalStatus } from '../src/lib/goals.ts';
import { inventoryItemSchema, matchesInventory, type InventoryItem } from '../src/lib/inventory.ts';
import {
  blankDay,
  dateSchema,
  daySchema,
  EXAM_KINDS,
  examSchema,
  getSleepHours,
  getSleepStages,
  sleepFeel,
  initialState,
  shiftDate,
  today,
  weekStart,
  type Day,
  type Entry,
  type TrackerState,
} from '../src/lib/model.ts';
import { buildQuickTextNote, createNoteSchema, isTrashed, type Note } from '../src/lib/notes.ts';
import { activeProjects, resolveProjectWipLimit } from '../src/lib/projects.ts';
import { milestoneProgress } from '../src/lib/milestone-goals.ts';
import { matchesQuery } from '../src/lib/search.ts';
import { blockSchema } from '../src/lib/timeline.ts';
import { guardedDayWrite } from './day-write.ts';
import { authenticateDeviceToken, type DeviceScope } from './devices.ts';
import { errorDetails } from './diagnostics.ts';

// v3 Faz 3: Remote MCP (Model Context Protocol — Streamable HTTP, JSON-RPC 2.0) sunucusu.
// Scopes: mcp-read reads everything, mcp-append adds and changes records, mcp-delete deletes them (separate consent).
// Against prompt injection and data loss every write tool touches one record, goes through the revision / version lock
// and the app's own schemas, and every delete needs `userConfirmed`. There are no bulk update or bulk delete tools.
// Edit and delete tools: worker/mcp-{school,projects,records,delete,plan,syllabus-write}.ts.

export interface McpEnv {
  DB: D1Database;
  MEDIA?: R2Bucket;
  AI?: Ai;
  /** Canvas LMS (read-only MCP tools, worker/mcp-canvas.ts, worker/mcp-canvas-files.ts). Token is a Worker secret. */
  CANVAS_TOKEN?: string;
  CANVAS_BASE_URL?: string;
}

export type McpAuthInfo = {
  scopes: readonly DeviceScope[];
  deviceId?: string;
};

export type McpExtraAuthenticator = (
  request: Request,
  env: McpEnv,
) => Promise<McpAuthInfo | null>;

type JsonRpcId = string | number | null;
type JsonRpcRequest = {
  jsonrpc?: string;
  id?: JsonRpcId;
  method?: string;
  params?: Record<string, unknown>;
};

export type McpContent =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string };

type ToolDef = {
  name: string;
  description: string;
  scope: 'mcp-read' | 'mcp-append' | 'mcp-delete';
  inputSchema: Record<string, unknown>;
  /** Optional MCP tool annotations (e.g. destructiveHint) passed through in tools/list. */
  annotations?: Record<string, unknown>;
  /** `origin` is this Worker's own address, for tools that hand out a link to it. */
  handler: (args: Record<string, unknown>, env: McpEnv, origin: string) => Promise<McpContent[]>;
};

const PROTOCOL_VERSION = '2025-03-26';
const SERVER_INFO = { name: 'ritim-tracker-mcp', version: '3.1.0' };
const MAX_BODY_BYTES = 150_000;

function jsonReply(payload: unknown, status = 200, extraHeaders: HeadersInit = {}) {
  return Response.json(payload, {
    status,
    headers: {
      'Cache-Control': 'no-store, private',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    },
  });
}

function rpcOk(id: JsonRpcId, result: unknown) {
  return jsonReply({ jsonrpc: '2.0', id, result });
}

function rpcErr(id: JsonRpcId, code: number, message: string, httpStatus = 200) {
  return jsonReply({ jsonrpc: '2.0', id, error: { code, message } }, httpStatus);
}

export const textResult = (data: unknown): McpContent[] => [
  { type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) },
];

export async function loadMeta(env: McpEnv): Promise<{ revision: number; config: Omit<TrackerState, 'entries' | 'days' | 'habitDays'> }> {
  const { entries: _e, days: _d, habitDays: _h, ...defaults } = initialState();
  await env.DB.prepare("INSERT OR IGNORE INTO tracker_meta(id,revision,config) VALUES('owner',0,?)")
    .bind(JSON.stringify(defaults))
    .run();
  const row = await env.DB.prepare("SELECT revision,config FROM tracker_meta WHERE id='owner'").first<{
    revision: number;
    config: string;
  }>();
  return {
    revision: row?.revision ?? 0,
    config: { ...defaults, ...(row ? JSON.parse(row.config) : {}) },
  };
}

/** Settings plus only the records from `from` on: these tools summarise recent days, not the whole history. */
async function loadState(env: McpEnv, from: string): Promise<{ revision: number; state: TrackerState }> {
  const { revision, config } = await loadMeta(env);
  const [entriesRes, daysRes] = await env.DB.batch([
    env.DB.prepare("SELECT payload FROM tracker_entries WHERE json_extract(payload,'$.date')>=? ORDER BY rowid").bind(from),
    env.DB.prepare('SELECT day,payload FROM tracker_days WHERE day>=?').bind(from),
  ]);
  const entries = (entriesRes.results as { payload: string }[]).map((r) => JSON.parse(r.payload) as Entry);
  const days = Object.fromEntries(
    (daysRes.results as { day: string; payload: string }[]).map((r) => [r.day, JSON.parse(r.payload) as Day]),
  );
  return {
    revision,
    state: { ...config, entries, days, habitDays: {} } as TrackerState,
  };
}

export async function saveConfigAtomic(
  env: McpEnv,
  expectedRevision: number,
  config: Omit<TrackerState, 'entries' | 'days' | 'habitDays'>,
): Promise<boolean> {
  const res = await env.DB.prepare(
    "UPDATE tracker_meta SET revision=revision+1, config=? WHERE id='owner' AND revision=?",
  )
    .bind(JSON.stringify(config), expectedRevision)
    .run();
  return Boolean(res.meta.changes);
}

function asString(v: unknown, max = 500): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

function asNumber(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

const extraTools: ToolDef[] = [];

/** Diğer fazların (örn. Faz 4 ders fotoğrafları) MCP araçları eklemesi için uzantı noktası. */
export function registerMcpTool(def: ToolDef) {
  const idx = extraTools.findIndex((t) => t.name === def.name);
  if (idx >= 0) extraTools[idx] = def;
  else extraTools.push(def);
}

const CORE_TOOLS: ToolDef[] = [
  {
    name: 'get_overview',
    description: 'Get today summary: active academic term & week, upcoming exams, active goals, output/milestone goals with current-period progress, reading status, and last 7 days study/sleep overview.',
    scope: 'mcp-read',
    inputSchema: { type: 'object', properties: {} },
    handler: async (_args, env) => {
      const nowDate = today();
      const week = weekStart(nowDate);
      const from7 = shiftDate(nowDate, -6);
      const { state } = await loadState(env, from7);
      const term = activeTerm(state);
      const weekInfo = academicWeekForDate(term, nowDate);
      const courses = resolveCourses(state);
      const exams = sortExams(state.exams, courses, term.weekOneStart).filter(
        (e) => !e.start || e.start >= nowDate || (e.end && e.end >= nowDate),
      );
      const goal = goalsAt(state, nowDate);
      const todayDay = state.days[nowDate] ?? blankDay();
      const recentStudySec = state.entries
        .filter((e) => e.kind === 'study' && e.date >= from7 && e.date <= nowDate)
        .reduce((sum, e) => sum + (e.seconds ?? 0), 0);
      const recentSleep: { date: string; hours: number }[] = [];
      for (let d = from7; d <= nowDate; d = shiftDate(d, 1)) {
        const hrs = getSleepHours(state.days[d], d);
        if (hrs !== null) recentSleep.push({ date: d, hours: Number(hrs.toFixed(2)) });
      }
      return textResult({
        today: nowDate,
        weekStart: week,
        term: { name: term.name, week: weekInfo.week, isBreak: weekInfo.isBreak, holiday: weekInfo.holiday },
        goals: goal ?? null,
        milestoneGoals: (state.milestoneGoals ?? [])
          .filter((g) => !g.archived)
          .map((g) => {
            const p = milestoneProgress(g, nowDate, term);
            return { id: g.id, title: g.title, period: g.period, unit: g.unit, done: p.done, target: p.target, met: p.met };
          }),
        readingToday: {
          pages: todayDay.pages,
          book: todayDay.book || null,
          status: readingGoalStatus(todayDay.pages, goal?.pages, { date: nowDate }),
        },
        last7DaysStudyMinutes: Math.round(recentStudySec / 60),
        last7DaysSleep: recentSleep,
        upcomingExams: exams.slice(0, 6),
        activeCoursesCount: activeCourses(state).length,
      });
    },
  },
  {
    name: 'list_courses_and_schedule',
    description: 'List courses, active academic term, weekly class schedule, and crossed-out (free time) slots for a given week.',
    scope: 'mcp-read',
    inputSchema: {
      type: 'object',
      properties: {
        week: { type: 'string', description: 'Optional Monday YYYY-MM-DD (defaults to current week)' },
        includeArchived: { type: 'boolean' },
      },
    },
    handler: async (args, env) => {
      const { config } = await loadMeta(env);
      const targetWeek =
        typeof args.week === 'string' && dateSchema.safeParse(args.week).success
          ? weekStart(args.week)
          : weekStart(today());
      const courses = args.includeArchived ? resolveCourses(config) : activeCourses(config);
      const term = activeTerm(config);
      const weekInfo = academicWeekForDate(term, targetWeek);
      const slots = sortSlots(config.scheduleSlots ?? []).map((slot) => ({
        ...slot,
        courseName: resolveCourses(config).find((c) => c.id === slot.courseId)?.name ?? slot.courseId,
        skipStatus: isSlotSkipped(slot, targetWeek, config.scheduleWeekSkips),
      }));
      return textResult({ term, week: targetWeek, weekInfo, courses, slots });
    },
  },
  {
    name: 'list_exams',
    description: 'List exams and deadlines sorted chronologically, optionally filtered by courseId.',
    scope: 'mcp-read',
    inputSchema: {
      type: 'object',
      properties: {
        courseId: { type: 'string' },
        upcomingOnly: { type: 'boolean' },
      },
    },
    handler: async (args, env) => {
      const { config } = await loadMeta(env);
      const courses = resolveCourses(config);
      const term = activeTerm(config);
      const nowDate = today();
      let exams = sortExams(config.exams, courses, term.weekOneStart);
      if (typeof args.courseId === 'string' && args.courseId.trim()) {
        exams = exams.filter((e) => e.course === args.courseId);
      }
      if (args.upcomingOnly) {
        exams = exams.filter((e) => !e.start || e.start >= nowDate || (e.end && e.end >= nowDate));
      }
      return textResult({ count: exams.length, exams });
    },
  },
  {
    name: 'search_notes',
    description: 'Search personal notes and ideas by text/tag/title. Excludes trashed notes unless trashed is true, which lists only those.',
    scope: 'mcp-read',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        includeArchived: { type: 'boolean' },
        trashed: { type: 'boolean' },
        limit: { type: 'number', description: 'Max notes to return (1-25, default 10)' },
      },
    },
    handler: async (args, env) => {
      const { results } = await env.DB.prepare(
        'SELECT payload,version,updated_at,archived FROM notes ORDER BY updated_at DESC LIMIT 500',
      ).all<{ payload: string; version: number; updated_at: number; archived: number }>();
      const query = asString(args.query, 200);
      const includeArchived = Boolean(args.includeArchived);
      const limit = Math.max(1, Math.min(25, Math.floor(asNumber(args.limit) ?? 10)));
      const notes = results
        .map((r) => ({ ...JSON.parse(r.payload), version: r.version, updatedAt: r.updated_at, archived: !!r.archived }) as Note)
        .filter((n) => (args.trashed === true ? isTrashed(n) : !isTrashed(n) && (includeArchived || !n.archived)))
        .filter((n) => !query || matchesQuery(n, query))
        .slice(0, limit)
        .map((n) => ({
          id: n.id,
          title: n.title,
          tags: n.tags,
          space: n.space,
          inbox: n.inbox,
          archived: n.archived,
          updatedAt: n.updatedAt,
          excerpt: n.text.slice(0, 280),
        }));
      return textResult({ count: notes.length, notes });
    },
  },
  {
    name: 'get_note',
    description: 'Get full text and metadata of a single note by id.',
    scope: 'mcp-read',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
    },
    handler: async (args, env) => {
      const id = asString(args.id, 100);
      if (!id) throw Error('Not kimliği gerekli.');
      const row = await env.DB.prepare('SELECT payload,version,updated_at,archived FROM notes WHERE id=?')
        .bind(id)
        .first<{ payload: string; version: number; updated_at: number; archived: number }>();
      if (!row) throw Error('Not bulunamadı.');
      const note = { ...JSON.parse(row.payload), version: row.version, updatedAt: row.updated_at, archived: !!row.archived } as Note;
      return textResult({
        id: note.id,
        title: note.title,
        text: note.text,
        tags: note.tags,
        space: note.space,
        inbox: note.inbox,
        archived: note.archived,
        trashed: isTrashed(note),
        updatedAt: note.updatedAt,
        mediaCount: note.media.length,
        links: note.links,
        bom: note.bom,
      });
    },
  },
  {
    name: 'list_inventory',
    description: 'Search electronics component inventory (supports query, category, lowStockOnly).',
    scope: 'mcp-read',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        category: { type: 'string' },
        lowStockOnly: { type: 'boolean' },
      },
    },
    handler: async (args, env) => {
      const { results } = await env.DB.prepare('SELECT payload,version,updated_at FROM inventory ORDER BY updated_at DESC').all<{
        payload: string;
        version: number;
        updated_at: number;
      }>();
      const query = asString(args.query, 120);
      const category = asString(args.category, 60).toLowerCase();
      const lowOnly = Boolean(args.lowStockOnly);
      const items = results
        .map((r) => ({ ...JSON.parse(r.payload), version: r.version, updatedAt: r.updated_at }) as InventoryItem)
        .filter((item) => !query || matchesInventory(item, query))
        .filter((item) => !category || item.category.toLowerCase() === category)
        .filter((item) => !lowOnly || (!item.reusable && typeof item.minQuantity === 'number' && item.quantity <= item.minQuantity));
      return textResult({ count: items.length, items });
    },
  },
  {
    name: 'list_projects',
    description: 'List personal engineering, software, and school projects with WIP focus status, next steps, and parts.',
    scope: 'mcp-read',
    inputSchema: { type: 'object', properties: {} },
    handler: async (_args, env) => {
      const { config } = await loadMeta(env);
      return textResult({
        count: config.projects.length,
        wipLimit: resolveProjectWipLimit(config.projectWipLimit),
        activeCount: activeProjects(config.projects).length,
        projects: config.projects,
      });
    },
  },
  {
    name: 'get_sleep_and_study',
    description: 'Get daily sleep hours, reading pages, and study entries for the last N days (1-90, default 14).',
    scope: 'mcp-read',
    inputSchema: {
      type: 'object',
      properties: { days: { type: 'number' } },
    },
    handler: async (args, env) => {
      const span = Math.max(1, Math.min(90, Math.floor(asNumber(args.days) ?? 14)));
      const end = today();
      const start = shiftDate(end, -(span - 1));
      const { state } = await loadState(env, start);
      const daily: unknown[] = [];
      for (let d = start; d <= end; d = shiftDate(d, 1)) {
        const day = state.days[d];
        const studyEntries = state.entries.filter((e) => e.date === d && e.kind === 'study');
        if (!day && studyEntries.length === 0) continue;
        daily.push({
          date: d,
          sleepHours: day ? getSleepHours(day, d) : null,
          sleepStages: getSleepStages(day),
          sleepFeel: sleepFeel(day),
          bedtime: day?.bedtime || null,
          wake: day?.wake || null,
          pages: day?.pages ?? null,
          book: day?.book || null,
          studyMinutes: Math.round(studyEntries.reduce((s, e) => s + (e.seconds ?? 0), 0) / 60),
          studyEntries: studyEntries.map((e) => ({
            subject: e.subject,
            minutes: Math.round((e.seconds ?? 0) / 60),
            topic: e.topic,
            focus: e.focus,
          })),
        });
      }
      return textResult({ from: start, to: end, days: daily });
    },
  },

  // --- Tools that add one record (mcp-append). Changing and deleting: see the files named at the top. ---
  {
    name: 'add_note',
    description: 'Append a new note into the Ritim Inbox. To change an existing note use update_note.',
    scope: 'mcp-append',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        text: { type: 'string' },
        courseId: { type: 'string', description: 'Optional course ID to link this note to' },
      },
      required: ['text'],
    },
    handler: async (args, env) => {
      const text = asString(args.text, 20_000);
      const title = asString(args.title, 200);
      const courseId = asString(args.courseId, 60);
      const now = Date.now();
      const id = crypto.randomUUID();
      const base = buildQuickTextNote(title ? `${title}\n${text}` : text, { id, now });
      if (!base) throw Error('Not metni boş olamaz.');
      const { config } = await loadMeta(env);
      const courseIds = resolveCourses(config).map((c) => c.id);
      const space = courseId ? { type: 'course' as const, id: courseId } : null;
      const draft: Note = {
        ...base,
        title: title || base.title,
        text,
        space,
        version: 1,
        updatedAt: now,
      };
      const parsed = createNoteSchema(courseIds).safeParse(draft);
      if (!parsed.success) throw Error(parsed.error.issues[0]?.message ?? 'Notu kontrol et.');
      await env.DB.prepare(
        'INSERT INTO notes(id,version,updated_at,archived,payload,scene) VALUES(?,1,?,0,?,NULL)',
      )
        .bind(id, now, JSON.stringify(parsed.data))
        .run();
      return textResult({ ok: true, id, title: parsed.data.title });
    },
  },
  {
    name: 'add_exam',
    description: 'Append a new exam or assignment deadline to the calendar. Check list_exams first: to correct an existing one use update_exam, to remove one delete_record.',
    scope: 'mcp-append',
    inputSchema: {
      type: 'object',
      properties: {
        courseId: { type: 'string' },
        label: { type: 'string' },
        start: { type: 'string', description: 'YYYY-MM-DD or empty' },
        end: { type: 'string', description: 'YYYY-MM-DD or empty' },
        time: {
          type: 'string',
          description: 'Start or due time HH:mm (24-hour, Europe/Istanbul). Set it whenever known: without it the user gets no "1 hour before" reminder.',
        },
        kind: { type: 'string', enum: [...EXAM_KINDS], description: 'Inferred from the label when omitted' },
        note: { type: 'string' },
        source: { type: 'string' },
      },
      required: ['courseId', 'label'],
    },
    handler: async (args, env) => {
      const { revision, config } = await loadMeta(env);
      const courses = resolveCourses(config);
      const courseId = asString(args.courseId, 100);
      if (!courses.some((c) => c.id === courseId)) throw Error('Bilinmeyen ders.');
      const parsed = examSchema.safeParse({
        id: crypto.randomUUID(),
        course: courseId,
        label: asString(args.label, 200),
        start: asString(args.start, 10),
        end: asString(args.end, 10),
        note: asString(args.note, 2000),
        source: asString(args.source, 500) || 'MCP',
        ...(asString(args.time, 10) ? { time: asString(args.time, 10) } : {}),
        ...(asString(args.kind, 20) ? { kind: asString(args.kind, 20) } : {}),
      });
      if (!parsed.success) throw Error(parsed.error.issues[0]?.message ?? 'Sınav kaydını kontrol et.');
      const nextConfig = { ...config, exams: [...config.exams, parsed.data] };
      const saved = await saveConfigAtomic(env, revision, nextConfig);
      if (!saved) throw Error('Eşzamanlı güncelleme oldu; tekrar dene.');
      return textResult({ ok: true, exam: parsed.data });
    },
  },
  {
    name: 'add_schedule_slot',
    description: 'Append a weekly class session slot to the schedule. To change or cross out an existing one use update_schedule_slot.',
    scope: 'mcp-append',
    inputSchema: {
      type: 'object',
      properties: {
        courseId: { type: 'string' },
        weekday: { type: 'number', description: '1=Mon..6=Sat, 0=Sun' },
        start: { type: 'string', description: 'HH:MM' },
        end: { type: 'string', description: 'HH:MM' },
        room: { type: 'string' },
        kind: { type: 'string' },
      },
      required: ['courseId', 'weekday', 'start', 'end'],
    },
    handler: async (args, env) => {
      const { revision, config } = await loadMeta(env);
      const courses = resolveCourses(config);
      const courseId = asString(args.courseId, 100);
      if (!courses.some((c) => c.id === courseId)) throw Error('Bilinmeyen ders.');
      const parsed = scheduleSlotSchema.safeParse({
        id: crypto.randomUUID(),
        courseId,
        weekday: asNumber(args.weekday),
        start: asString(args.start, 5),
        end: asString(args.end, 5),
        room: asString(args.room, 60),
        kind: asString(args.kind, 40),
        skippedTerm: false,
      });
      if (!parsed.success) throw Error(parsed.error.issues[0]?.message ?? 'Ders oturumunu kontrol et.');
      const nextConfig = {
        ...config,
        scheduleSlots: [...(config.scheduleSlots ?? []), parsed.data],
      };
      const saved = await saveConfigAtomic(env, revision, nextConfig);
      if (!saved) throw Error('Eşzamanlı güncelleme oldu; tekrar dene.');
      return textResult({ ok: true, slot: parsed.data });
    },
  },
  {
    name: 'add_inventory_item',
    description: 'Add a new electronics component to inventory. To change an existing item or its quantity use update_inventory_item.',
    scope: 'mcp-append',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        spec: { type: 'string' },
        category: { type: 'string' },
        quantity: { type: 'number' },
        location: { type: 'string' },
        minQuantity: { type: 'number' },
        reusable: { type: 'boolean' },
      },
      required: ['name'],
    },
    handler: async (args, env) => {
      const now = Date.now();
      const id = crypto.randomUUID();
      const parsed = inventoryItemSchema.safeParse({
        id,
        version: 1,
        createdAt: now,
        updatedAt: now,
        name: asString(args.name, 100),
        spec: asString(args.spec, 120),
        category: asString(args.category, 60) || 'Diğer',
        quantity: Math.max(0, Math.floor(asNumber(args.quantity) ?? 1)),
        location: asString(args.location, 80),
        note: asString(args.note, 500),
        ...(typeof args.minQuantity === 'number' ? { minQuantity: Math.max(0, Math.floor(args.minQuantity)) } : {}),
        ...(args.reusable ? { reusable: true } : {}),
      });
      if (!parsed.success) throw Error(parsed.error.issues[0]?.message ?? 'Parça bilgisini kontrol et.');
      const res = await env.DB.prepare(
        'INSERT INTO inventory(id,version,updated_at,payload) SELECT ?,1,?,? WHERE (SELECT COUNT(*) FROM inventory)<5000',
      )
        .bind(id, now, JSON.stringify(parsed.data))
        .run();
      if (!res.meta.changes) throw Error('Envanter sınırına ulaşıldı.');
      return textResult({ ok: true, item: parsed.data });
    },
  },
  {
    name: 'add_plan_block',
    description: 'Append a planned task block to today or a future date (cannot alter past days). Returns the block with its id.',
    scope: 'mcp-append',
    inputSchema: {
      type: 'object',
      properties: {
        date: { type: 'string', description: 'YYYY-MM-DD (today or future)' },
        title: { type: 'string' },
        start: { type: 'number', description: 'Start minute of day (0-1439)' },
        end: { type: 'number', description: 'End minute of day (1-1440)' },
        category: { type: 'string', description: 'study | personal | rest | other' },
        subject: { type: 'string' },
      },
      required: ['date', 'title', 'start', 'end'],
    },
    handler: async (args, env) => {
      const date = asString(args.date, 10);
      if (!dateSchema.safeParse(date).success) throw Error('Geçerli bir tarih gir.');
      if (date < today()) throw Error('Geçmiş günlere plan bloğu eklenemez.');
      const rawBlock = {
        id: crypto.randomUUID(),
        lane: 'activity',
        category: ['study', 'personal', 'rest', 'chores', 'other'].includes(asString(args.category, 20))
          ? asString(args.category, 20)
          : 'study',
        title: asString(args.title, 100),
        start: asNumber(args.start),
        end: asNumber(args.end),
        approximate: false,
        notes: asString(args.notes, 1000),
        ...(asString(args.subject, 100) ? { subject: asString(args.subject, 100) } : {}),
        status: 'planned',
      };
      const parsedBlock = blockSchema.safeParse(rawBlock);
      if (!parsedBlock.success) throw Error(parsedBlock.error.issues[0]?.message ?? 'Bloğu kontrol et.');
      // Sürüm kilitli yazma: arada telefondan gelen gün değişikliği eski kopyayla ezilmez.
      const saved = await guardedDayWrite(env.DB, date, (existing) => {
        const day: Day = existing ?? blankDay();
        const parsedDay = daySchema.safeParse({ ...day, blocks: [...day.blocks, parsedBlock.data] });
        if (!parsedDay.success) throw Error(parsedDay.error.issues[0]?.message ?? 'Gün planı çakışıyor.');
        return { write: parsedDay.data, result: null };
      });
      if (!saved.ok) throw Error('Eşzamanlı güncelleme oldu; tekrar dene.');
      return textResult({ ok: true, date, block: parsedBlock.data });
    },
  },
];

function allTools(): ToolDef[] {
  return [...CORE_TOOLS, ...extraTools];
}

function visibleTools(scopes: readonly DeviceScope[]): ToolDef[] {
  const canRead = scopes.includes('mcp-read');
  const canAppend = scopes.includes('mcp-append');
  const canDelete = scopes.includes('mcp-delete');
  return allTools().filter((t) =>
    t.scope === 'mcp-read' ? canRead : t.scope === 'mcp-append' ? canAppend : canDelete,
  );
}

export async function mcpRequest(
  request: Request,
  env: McpEnv,
  extraAuth?: McpExtraAuthenticator,
): Promise<Response> {
  const origin = new URL(request.url).origin;
  const wwwAuth = `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"`;

  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, Mcp-Session-Id',
      },
    });
  }

  if (request.method !== 'POST') {
    return jsonReply({ error: 'Method Not Allowed. Use POST with JSON-RPC 2.0.' }, 405, {
      Allow: 'POST, OPTIONS',
    });
  }

  // Kimlik doğrulama: önce kapsamlı Bearer cihaz anahtarı, yoksa opsiyonel OAuth 2.1 access token (Faz 7).
  let authInfo: McpAuthInfo | null = null;
  if (extraAuth) {
    authInfo = await extraAuth(request, env);
  }
  if (!authInfo) {
    const dev = await authenticateDeviceToken(request, env, ['mcp-read', 'mcp-append', 'mcp-delete'], 'mcp');
    if (!dev.ok) {
      return jsonReply(
        { error: dev.error, code: dev.code },
        dev.status,
        dev.status === 401
          ? { 'WWW-Authenticate': wwwAuth }
          : dev.status === 429
            ? { 'Retry-After': '900' }
            : {},
      );
    }
    authInfo = { scopes: dev.scopes, deviceId: dev.deviceId };
  }

  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) {
    return rpcErr(null, -32600, 'Request body too large.', 413);
  }
  const rawText = await request.text();
  if (new TextEncoder().encode(rawText).byteLength > MAX_BODY_BYTES) {
    return rpcErr(null, -32600, 'Request body too large.', 413);
  }

  let msg: JsonRpcRequest;
  try {
    msg = JSON.parse(rawText) as JsonRpcRequest;
  } catch {
    return rpcErr(null, -32700, 'Parse error', 400);
  }
  if (!msg || typeof msg !== 'object' || Array.isArray(msg) || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return rpcErr(null, -32600, 'Invalid Request', 400);
  }

  const id: JsonRpcId = msg.id ?? null;

  // JSON-RPC notifications (no id) return 202 Accepted per MCP Streamable HTTP spec.
  if (msg.method === 'notifications/initialized' || msg.id === undefined) {
    return new Response(null, { status: 202 });
  }

  if (authInfo.deviceId) {
    await env.DB.prepare('UPDATE device_tokens SET last_used_at=? WHERE id=?')
      .bind(Date.now(), authInfo.deviceId)
      .run();
  }

  if (msg.method === 'initialize') {
    return rpcOk(id, {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: { tools: {} },
      serverInfo: SERVER_INFO,
    });
  }

  if (msg.method === 'ping') {
    return rpcOk(id, {});
  }

  if (msg.method === 'tools/list') {
    const tools = visibleTools(authInfo.scopes).map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
      ...(t.annotations ? { annotations: t.annotations } : {}),
    }));
    return rpcOk(id, { tools });
  }

  if (msg.method === 'tools/call') {
    const params = msg.params ?? {};
    const toolName = typeof params.name === 'string' ? params.name : '';
    const args =
      params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
        ? (params.arguments as Record<string, unknown>)
        : {};
    const tool = allTools().find((t) => t.name === toolName);
    if (!tool) {
      return rpcErr(id, -32601, `Unknown tool: ${toolName}`);
    }
    if (!authInfo.scopes.includes(tool.scope)) {
      return rpcErr(id, -32003, `Insufficient scope (${tool.scope} required) for tool: ${toolName}`);
    }
    try {
      const content = await tool.handler(args, env, origin);
      return rpcOk(id, { content, isError: false });
    } catch (cause) {
      // Tools throw a plain Error to tell the caller what to fix; anything else is a fault: log it, do not expose it.
      const details = errorDetails(cause);
      const expected = cause instanceof Error && ['Error', 'CanvasError'].includes(cause.name) && !details.db;
      let message = expected ? cause.message : '';
      if (!expected) {
        const requestId = crypto.randomUUID();
        console.error('mcp: tool failed', { requestId, tool: toolName, ...details });
        message = `Tool execution failed (request ${requestId}).`;
      }
      return rpcOk(id, {
        content: [{ type: 'text', text: message }],
        isError: true,
      });
    }
  }

  return rpcErr(id, -32601, `Method not found: ${msg.method}`);
}
