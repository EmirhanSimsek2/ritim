import { habitSummary, isPaused, isPlanned, scheduleAt } from '../src/lib/habits.ts';
import {
  blankDay,
  dateSchema,
  daySchema,
  entrySchema,
  getSleepHours,
  getSleepStages,
  sleepFeel,
  habitDaySchema,
  shiftDate,
  today,
  type Day,
  type Entry,
  type HabitDay,
  type HabitLog,
} from '../src/lib/model.ts';
import { guardedDayWrite, guardedRowWrite, hydrateDay } from './day-write.ts';
import { loadMeta, registerMcpTool, type McpEnv } from './mcp.ts';
import { planBlockView } from './mcp-plan.ts';

// MCP tools for habits and daily records.
// Read tools cover any past range; append tools write to today or yesterday (Europe/Istanbul) unless `allowPast` is sent,
// and replace an existing habit log only with `overwrite`. Every write goes through the revision lock.

const HABIT_STATUSES = ['done', 'minimum', 'missed', 'skip'] as const;

const text = (data: unknown) => [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }];

function str(v: unknown, max: number): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** Resolves an optional `date` argument for append tools: today (default) or yesterday, older days only with `allowPast`. */
export function writableDate(raw: unknown, allowPast: unknown = false): string {
  const now = today();
  const date = str(raw, 10) || now;
  if (!dateSchema.safeParse(date).success) throw Error('Geçerli bir tarih gir (YYYY-MM-DD).');
  if (date > now) throw Error('Gelecek bir güne kayıt eklenemez.');
  if (date < shiftDate(now, -1) && allowPast !== true)
    throw Error('Yalnızca bugüne veya düne kayıt eklenebilir. Kullanıcı bu tarihi kendisi söylediyse allowPast: true gönder.');
  return date;
}

/** Resolves an optional read range; `to` is clamped to today and the span to `maxDays`. */
function readRange(args: Record<string, unknown>, defaultDays: number, maxDays: number) {
  const now = today();
  const rawTo = str(args.to, 10);
  const rawFrom = str(args.from, 10);
  if (rawTo && !dateSchema.safeParse(rawTo).success) throw Error('Geçerli bir bitiş tarihi gir (YYYY-MM-DD).');
  if (rawFrom && !dateSchema.safeParse(rawFrom).success) throw Error('Geçerli bir başlangıç tarihi gir (YYYY-MM-DD).');
  const to = rawTo && rawTo < now ? rawTo : now;
  const from = rawFrom || shiftDate(to, -(defaultDays - 1));
  if (from > to) throw Error('Başlangıç tarihi bitişten sonra olamaz.');
  if (from < shiftDate(to, -(maxDays - 1))) throw Error(`En fazla ${maxDays} günlük aralık okunabilir.`);
  return { from, to };
}

async function loadHabitDays(env: McpEnv, from: string, to: string): Promise<Record<string, HabitDay>> {
  const res = await env.DB.prepare('SELECT day,payload FROM tracker_habit_days WHERE day BETWEEN ? AND ?')
    .bind(from, to)
    .all<{ day: string; payload: string }>();
  return Object.fromEntries(res.results.map((r) => [r.day, JSON.parse(r.payload) as HabitDay]));
}

const dateArg = {
  type: 'string',
  description: 'YYYY-MM-DD; today or yesterday (Europe/Istanbul), older days need allowPast. Defaults to today.',
};
const allowPastArg = {
  type: 'boolean',
  description: 'true only when the user named a day before yesterday themselves.',
};

registerMcpTool({
  name: 'list_habits',
  description:
    'List habits with their current weekly schedule, whether they are planned or paused today, today\'s log, and a summary (planned/done/minimum/missed/skip/unknown) for the last N days (1-90, default 14).',
  scope: 'mcp-read',
  inputSchema: { type: 'object', properties: { days: { type: 'number' } } },
  handler: async (args, env) => {
    const { config } = await loadMeta(env);
    const now = today();
    const span = Math.max(1, Math.min(90, Math.floor(num(args.days) ?? 14)));
    const from = shiftDate(now, -(span - 1));
    const habitDays = await loadHabitDays(env, from, now);
    return text({
      today: now,
      summaryFrom: from,
      habits: config.habits.map((h) => ({
        id: h.id,
        name: h.name,
        kind: h.kind,
        area: h.area,
        why: h.why,
        smallStep: h.smallStep,
        cue: h.cue,
        place: h.place,
        weekdays: scheduleAt(h, now)?.days ?? [],
        pausedToday: isPaused(h, now),
        plannedToday: isPlanned(h, now),
        todayLog: habitDays[now]?.logs[h.id] ?? null,
        summary: habitSummary(h, habitDays, from, now),
      })),
      note: 'weekdays: 0=Sunday … 6=Saturday.',
    });
  },
});

registerMcpTool({
  name: 'get_habit_logs',
  description:
    'Get habit logs (status, note, obstacle) and daily habit reviews for a date range. Defaults to the last 7 days; max 90 days.',
  scope: 'mcp-read',
  inputSchema: {
    type: 'object',
    properties: {
      from: { type: 'string', description: 'YYYY-MM-DD' },
      to: { type: 'string', description: 'YYYY-MM-DD (defaults to today)' },
    },
  },
  handler: async (args, env) => {
    const { from, to } = readRange(args, 7, 90);
    const { config } = await loadMeta(env);
    const names = new Map(config.habits.map((h) => [h.id, h.name]));
    const habitDays = await loadHabitDays(env, from, to);
    const days = Object.keys(habitDays)
      .sort()
      .map((date) => ({
        date,
        logs: Object.entries(habitDays[date].logs).map(([habitId, log]) => ({
          habitId,
          habitName: names.get(habitId) ?? null,
          ...log,
        })),
        review: habitDays[date].review ?? null,
      }));
    return text({ from, to, days });
  },
});

registerMcpTool({
  name: 'get_daily_records',
  description:
    'Get full daily records for a date range: mood/energy, free-text day note, sleep, reading, learnings, plan blocks (with ids), and study/activity entries. Defaults to the last 7 days; max 31 days.',
  scope: 'mcp-read',
  inputSchema: {
    type: 'object',
    properties: {
      from: { type: 'string', description: 'YYYY-MM-DD' },
      to: { type: 'string', description: 'YYYY-MM-DD (defaults to today)' },
    },
  },
  handler: async (args, env) => {
    const { from, to } = readRange(args, 7, 31);
    const [daysRes, entriesRes] = await env.DB.batch([
      env.DB.prepare('SELECT day,payload FROM tracker_days WHERE day BETWEEN ? AND ?').bind(from, to),
      env.DB.prepare(
        "SELECT payload FROM tracker_entries WHERE json_extract(payload,'$.date') BETWEEN ? AND ? ORDER BY rowid",
      ).bind(from, to),
    ]);
    const days = new Map(
      (daysRes.results as { day: string; payload: string }[]).map((r) => [
        r.day,
        hydrateDay(r.day, JSON.parse(r.payload)),
      ]),
    );
    const entries = (entriesRes.results as { payload: string }[]).map((r) => JSON.parse(r.payload) as Entry);
    const records: unknown[] = [];
    for (let d = from; d <= to; d = shiftDate(d, 1)) {
      const day = days.get(d);
      const dayEntries = entries.filter((e) => e.date === d);
      if (!day && dayEntries.length === 0) continue;
      records.push({
        date: d,
        mood: { am: day?.amMood ?? null, pm: day?.pmMood ?? null },
        energy: { am: day?.amEnergy ?? null, pm: day?.pmEnergy ?? null },
        note: day?.notes || null,
        sleepHours: day ? getSleepHours(day, d) : null,
        sleepStages: getSleepStages(day),
        sleepFeel: sleepFeel(day),
        bedtime: day?.bedtime || null,
        wake: day?.wake || null,
        pages: day?.pages ?? null,
        book: day?.book || null,
        learnings: (day?.learnings ?? []).map((l) => ({ id: l.id, text: l.text, tag: l.tag ?? null })),
        blocks: (day?.blocks ?? []).map(planBlockView),
        entries: dayEntries.map((e) => ({
          id: e.id,
          kind: e.kind,
          subject: e.subject,
          minutes: e.seconds === null ? null : Math.round(e.seconds / 60),
          topic: e.topic,
          method: e.method,
          focus: e.focus,
          result: e.result,
          obstacle: e.obstacle,
        })),
      });
    }
    return text({ from, to, records, note: 'mood/energy: 1-5. Block start/end: minutes of day.' });
  },
});

registerMcpTool({
  name: 'log_habit',
  description:
    'Log a habit. status: done | minimum | missed | skip. An existing log for that habit and day is kept unless overwrite is true.',
  scope: 'mcp-append',
  inputSchema: {
    type: 'object',
    properties: {
      habitId: { type: 'string', description: 'Habit id from list_habits' },
      status: { type: 'string', enum: [...HABIT_STATUSES] },
      note: { type: 'string' },
      obstacle: { type: 'string' },
      date: dateArg,
      allowPast: allowPastArg,
      overwrite: { type: 'boolean', description: 'true replaces the existing log; only when the user wants to correct it.' },
    },
    required: ['habitId', 'status'],
  },
  handler: async (args, env) => {
    const date = writableDate(args.date, args.allowPast);
    const habitId = str(args.habitId, 100);
    const status = str(args.status, 20);
    if (!(HABIT_STATUSES as readonly string[]).includes(status))
      throw Error('Durum done, minimum, missed veya skip olmalı.');
    const { config } = await loadMeta(env);
    const habit = config.habits.find((h) => h.id === habitId);
    if (!habit) throw Error('Bu kimlikle bir alışkanlık yok; list_habits ile kontrol et.');
    if (args.allowPast === true && date < habit.schedules[0].from)
      throw Error(`"${habit.name}" ${habit.schedules[0].from} tarihinde başladı; daha eski güne kayıt eklenemez.`);
    const log: HabitLog = {
      status: status as HabitLog['status'],
      note: str(args.note, 1000),
      obstacle: str(args.obstacle, 300),
    };
    const saved = await guardedRowWrite(env.DB, 'tracker_habit_days', date, (raw) => {
      const existing: HabitDay = raw ? { logs: {}, ...(raw as Partial<HabitDay>) } : { logs: {} };
      if (existing.logs[habitId] && args.overwrite !== true)
        throw Error(`"${habit.name}" için ${date} günü zaten kayıtlı (${existing.logs[habitId].status}); mevcut kayıt değiştirilmez. Kullanıcı düzeltmek istiyorsa overwrite: true gönder.`);
      const next = habitDaySchema.safeParse({ ...existing, logs: { ...existing.logs, [habitId]: log } });
      if (!next.success) throw Error(next.error.issues[0]?.message ?? 'Kaydı kontrol et.');
      return { write: next.data, result: null };
    });
    if (!saved.ok) throw Error('Eşzamanlı güncelleme oldu; tekrar dene.');
    return text({ ok: true, date, habit: habit.name, log, plannedThatDay: isPlanned(habit, date) });
  },
});

registerMcpTool({
  name: 'add_daily_entry',
  description:
    'Add a study or activity entry. Study entries need minutes; for study use a course name as subject (see list_courses_and_schedule).',
  scope: 'mcp-append',
  inputSchema: {
    type: 'object',
    properties: {
      kind: { type: 'string', enum: ['study', 'activity'] },
      subject: { type: 'string', description: 'Course name (study) or activity name' },
      minutes: { type: 'number', description: '1-1440; required for study' },
      topic: { type: 'string' },
      method: { type: 'string' },
      focus: { type: 'number', description: 'Focus score 1-5' },
      result: { type: 'string' },
      obstacle: { type: 'string' },
      date: dateArg,
      allowPast: allowPastArg,
    },
    required: ['kind', 'subject'],
  },
  handler: async (args, env) => {
    const date = writableDate(args.date, args.allowPast);
    const minutes = num(args.minutes);
    const focus = num(args.focus);
    const raw = {
      id: crypto.randomUUID(),
      date,
      kind: str(args.kind, 20),
      subject: str(args.subject, 100),
      seconds: minutes === null ? null : Math.round(minutes * 60),
      topic: str(args.topic, 500),
      method: str(args.method, 100),
      focus: focus === null ? null : Math.round(focus),
      learning: '',
      result: str(args.result, 2000),
      attempted: null,
      correct: null,
      obstacle: str(args.obstacle, 500),
    };
    const parsed = entrySchema.safeParse(raw);
    if (!parsed.success) throw Error(parsed.error.issues[0]?.message ?? 'Kaydı kontrol et.');
    const saved = await guardedRowWrite(env.DB, 'tracker_entries', parsed.data.id, (existing) => {
      if (existing) throw Error('Kayıt kimliği çakıştı; tekrar dene.');
      return { write: parsed.data, result: null };
    });
    if (!saved.ok) throw Error('Eşzamanlı güncelleme oldu; tekrar dene.');
    return text({ ok: true, entry: parsed.data });
  },
});

registerMcpTool({
  name: 'append_day_note',
  description:
    'Append text to the free-text note of a day (keeps existing text, adds on a new line). The whole day note is limited to 2000 characters.',
  scope: 'mcp-append',
  inputSchema: {
    type: 'object',
    properties: { text: { type: 'string' }, date: dateArg, allowPast: allowPastArg },
    required: ['text'],
  },
  handler: async (args, env) => {
    const date = writableDate(args.date, args.allowPast);
    const addition = str(args.text, 2000);
    if (!addition) throw Error('Not metni boş olamaz.');
    const saved = await guardedDayWrite(env.DB, date, (existing) => {
      const day: Day = existing ?? blankDay();
      const notes = day.notes ? `${day.notes}\n${addition}` : addition;
      if (notes.length > 2000)
        throw Error(`Günün notu 2000 karakteri geçemez (şu an ${day.notes.length}, eklenen ${addition.length}).`);
      const parsed = daySchema.safeParse({ ...day, notes });
      if (!parsed.success) throw Error(parsed.error.issues[0]?.message ?? 'Günü kontrol et.');
      return { write: parsed.data, result: notes.length };
    });
    if (!saved.ok) throw Error('Eşzamanlı güncelleme oldu; tekrar dene.');
    return text({ ok: true, date, noteLength: saved.result });
  },
});
