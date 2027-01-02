import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.ts';
import { digest } from '../worker/crypto.ts';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';
import { shiftDate, today, weekStart } from '../src/lib/model.ts';

// MCP edit tools and delete_record: partial updates, app rules, revision / version locks and the consent gate.
const ORIGIN = 'https://ritim.test';
const ALL = ['mcp-read', 'mcp-append', 'mcp-delete'];
const now = today();

async function withCtx(run, { scopes = ALL, maxQueries } = {}) {
  const d1 = sqliteD1(maxQueries ? { maxQueries } : {});
  const key = 'e'.repeat(40);
  const env = { DB: d1.DB, LOGIN_KEY_HASH: await digest(key), ASSETS: { fetch: async () => new Response('ok') } };
  const api = async (path, method, body, headers = {}, useEnv = env) => {
    d1.resetQueries();
    return worker.fetch(
      new Request(ORIGIN + path, {
        method,
        headers: { origin: ORIGIN, 'content-type': 'application/json', ...headers },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
      useEnv,
    );
  };
  try {
    const cookie = (await api('/api/login', 'POST', { key })).headers.get('set-cookie').split(';')[0];
    const ctx = { env, sqlite: d1.sqlite };
    ctx.state = async () => (await api('/api/state', 'GET', null, { cookie })).json();
    ctx.put = (path, body) => api(path, 'PUT', body, { cookie });
    ctx.setConfig = async (change) => {
      const { revision, data } = await ctx.state();
      const { entries: _e, days: _d, habitDays: _h, ...config } = data;
      const res = await ctx.put('/api/state', { revision, patch: { config: { ...config, ...change } } });
      assert.equal(res.status, 200, await res.clone().text());
    };
    const { token } = await (await api('/api/devices', 'POST', { name: 'Claude', scopes }, { cookie })).json();
    ctx.rpc = async (method, params, useEnv) =>
      (await api('/mcp', 'POST', { jsonrpc: '2.0', id: 1, method, params }, { authorization: `Bearer ${token}` }, useEnv)).json();
    ctx.call = async (name, args, useEnv) => {
      const body = await ctx.rpc('tools/call', { name, arguments: args }, useEnv);
      if (body.error) return { rpcError: body.error };
      const { text } = body.result.content[0];
      return body.result.isError ? { error: text } : JSON.parse(text);
    };
    ctx.ok = async (name, args) => {
      const result = await ctx.call(name, args);
      assert.ok(!result.error && !result.rpcError, `${name}: ${JSON.stringify(result)}`);
      return result;
    };
    ctx.remove = (type, id, extra = {}) => ctx.call('delete_record', { type, id, userConfirmed: true, ...extra });
    await ctx.state();
    await run(ctx);
  } finally {
    d1.close();
  }
}

const EDIT_TOOLS = [
  'update_exam', 'update_schedule_slot', 'save_course', 'save_grade', 'save_project', 'set_goals', 'save_milestone_goal',
  'log_milestone', 'update_note', 'update_inventory_item', 'update_daily_entry', 'update_day', 'save_habit',
];

test('edit tools need mcp-append and delete_record needs mcp-delete', async () => {
  await withCtx(async (ctx) => {
    const names = (await ctx.rpc('tools/list')).result.tools.map((t) => t.name);
    assert.ok(names.includes('list_goals'));
    for (const name of [...EDIT_TOOLS, 'delete_record']) {
      assert.ok(!names.includes(name), name);
      assert.equal((await ctx.call(name, {})).rpcError.code, -32003, name);
    }
  }, { scopes: ['mcp-read'] });
  await withCtx(async (ctx) => {
    const names = (await ctx.rpc('tools/list')).result.tools.map((t) => t.name);
    for (const name of EDIT_TOOLS) assert.ok(names.includes(name), name);
    assert.ok(!names.includes('delete_record'));
    assert.equal((await ctx.remove('exam', 'x')).rpcError.code, -32003);
  }, { scopes: ['mcp-read', 'mcp-append'] });
  await withCtx(async (ctx) => {
    const tool = (await ctx.rpc('tools/list')).result.tools.find((t) => t.name === 'delete_record');
    assert.equal(tool.annotations.destructiveHint, true);
    assert.match(tool.description, /MUST ask the user/);
    assert.ok(tool.inputSchema.required.includes('userConfirmed'));
  });
});

test('exam: partial update, clearing the time, validation, and delete only with consent', () =>
  withCtx(async (ctx) => {
    const start = shiftDate(now, 7);
    const { exam } = await ctx.ok('add_exam', { courseId: 'de', label: 'Quiz 3', start, time: '09:15', note: 'Salon B' });
    const other = (await ctx.ok('add_exam', { courseId: 'la', label: 'Final', start })).exam;

    const moved = await ctx.ok('update_exam', { examId: exam.id, start: shiftDate(now, 9) });
    assert.deepEqual(moved.exam, { ...exam, start: shiftDate(now, 9) });
    assert.deepEqual(moved.previous, exam);
    assert.equal((await ctx.ok('update_exam', { examId: exam.id, time: '' })).exam.time, undefined);

    const { revision } = await ctx.state();
    for (const args of [
      { examId: exam.id },
      { examId: 'yok', label: 'x' },
      { label: 'x' },
      { examId: exam.id, courseId: 'yok' },
      { examId: exam.id, time: '9.15' },
      { examId: exam.id, start: '2026-02-31' },
      { examId: exam.id, end: shiftDate(now, 1) },
      { examId: exam.id, label: '' },
    ]) assert.ok((await ctx.call('update_exam', args)).error, JSON.stringify(args));
    assert.match((await ctx.call('delete_record', { type: 'exam', id: exam.id })).error, /onay/);
    assert.match((await ctx.call('delete_record', { type: 'exam', id: exam.id, userConfirmed: 'true' })).error, /onay/);
    assert.ok((await ctx.remove('exam', 'yok')).error);
    assert.ok((await ctx.remove('constructor', exam.id)).error);
    assert.equal((await ctx.state()).revision, revision, 'refused calls must not write');

    const deleted = await ctx.remove('exam', exam.id);
    assert.equal(deleted.deleted.label, 'Quiz 3');
    const state = await ctx.state();
    assert.equal(state.revision, revision + 1);
    assert.deepEqual(state.data.exams.map((e) => e.id), [other.id]);
  }));

test('schedule slot: edit, cross out one week and bring it back, delete', () =>
  withCtx(async (ctx) => {
    const { slot } = await ctx.ok('add_schedule_slot', { courseId: 'de', weekday: 1, start: '10:00', end: '11:50', room: 'B104' });
    assert.deepEqual((await ctx.ok('update_schedule_slot', { slotId: slot.id, room: 'C201' })).slot, { ...slot, room: 'C201' });
    const week = weekStart(now);
    const off = await ctx.ok('update_schedule_slot', { slotId: slot.id, week: shiftDate(week, 3), skipped: true });
    assert.deepEqual([off.week, off.skipStatus.skipped], [week, true]);
    assert.deepEqual((await ctx.state()).data.scheduleWeekSkips, { [week]: { [slot.id]: 'skip' } });
    await ctx.ok('update_schedule_slot', { slotId: slot.id, week, skipped: true });
    assert.equal((await ctx.ok('update_schedule_slot', { slotId: slot.id, week, skipped: false })).skipStatus.skipped, false);
    assert.deepEqual((await ctx.state()).data.scheduleWeekSkips, {});
    assert.ok((await ctx.call('update_schedule_slot', { slotId: slot.id, skipped: true })).error, 'skipped needs a week');
    assert.ok((await ctx.call('update_schedule_slot', { slotId: slot.id, end: '09:00' })).error);
    await ctx.remove('schedule_slot', slot.id);
    assert.deepEqual((await ctx.state()).data.scheduleSlots, []);
  }));

test('course: add, rename and archive without losing the built-in courses', () =>
  withCtx(async (ctx) => {
    const added = await ctx.ok('save_course', { name: 'Devre Analizi', code: 'EE 202' });
    assert.equal(added.created, true);
    await ctx.ok('save_course', { courseId: 'de', archived: true });
    const { courses } = (await ctx.state()).data;
    assert.equal(courses.length, 7);
    assert.equal(courses.find((c) => c.id === 'de').archived, true);
    assert.equal(courses.find((c) => c.id === 'de').name, 'Differential Equations');
    assert.ok((await ctx.call('save_course', { code: 'EE 1' })).error, 'a new course needs a name');
    assert.ok((await ctx.call('save_course', { courseId: 'yok', name: 'x' })).error);
  }));

test('grade: add by component label, change, delete; the rest of the gradebook stays', () =>
  withCtx(async (ctx) => {
    const course = {
      id: 'g-de', code: 'MATH 207', name: 'DE', canvasCourseId: null, canvasMap: {}, rules: [], note: '', unconfirmed: false, source: '',
      components: [
        { id: 'q', label: 'Quizler', kind: 'quiz', weight: 30, count: 3 },
        { id: 'f', label: 'Final', kind: 'final', weight: 70, count: 1 },
      ],
      items: [{ id: 'old', componentId: 'f', label: 'Final', score: null, max: 100 }],
    };
    await ctx.setConfig({ gradebook: { courses: [course] } });
    const { item } = await ctx.ok('save_grade', { course: 'math207', component: 'quizler', label: 'Quiz 1', score: 17, max: 20 });
    assert.equal(item.componentId, 'q');
    await ctx.ok('save_grade', { itemId: item.id, score: 18 });
    assert.ok((await ctx.call('save_grade', { course: 'MATH 207', component: 'lab', label: 'x', score: 1 })).error);
    assert.ok((await ctx.call('save_grade', { itemId: item.id, score: -1 })).error);
    const listed = await ctx.ok('get_grades', { includeItems: true });
    assert.equal(listed.courses[0].items.find((i) => i.label === 'Quiz 1').id, item.id);
    assert.deepEqual((await ctx.state()).data.gradebook.courses[0].items, [course.items[0], { ...item, score: 18 }]);
    await ctx.remove('grade', item.id);
    assert.deepEqual((await ctx.state()).data.gradebook.courses, [course]);
  }));

test('note: append keeps formatting, replacing formatted text needs a flag, trash and restore', () =>
  withCtx(async (ctx) => {
    const { id } = await ctx.ok('add_note', { title: 'Laplace', text: 'Dönüşüm #math' });
    const get = () => ctx.ok('get_note', { id });
    const payload = () => JSON.parse(ctx.sqlite.prepare('SELECT payload FROM notes WHERE id=?').get(id).payload);

    await ctx.ok('update_note', { noteId: id, text: 'Yeni gövde', title: 'Laplace 2', space: 'course:de' });
    let note = await get();
    assert.deepEqual([note.title, note.text, note.space, note.inbox, note.tags], ['Laplace 2', 'Yeni gövde', { type: 'course', id: 'de' }, false, ['math']]);

    // The app adds a heading; the MCP text replace must not wipe it without the flag.
    const stored = payload();
    const heading = { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Başlık' }] };
    const res = await ctx.put(`/api/notes/${id}`, { baseVersion: stored.version, note: { ...stored, doc: { type: 'doc', content: [heading] }, text: 'Başlık' } });
    assert.equal(res.status, 200);
    assert.match((await ctx.call('update_note', { noteId: id, text: 'x' })).error, /biçimlendirme/);
    await ctx.ok('update_note', { noteId: id, appendText: 'Ek satır #sınav' });
    assert.deepEqual(payload().doc.content[0], heading);
    note = await get();
    assert.equal(note.text, 'Başlık\nEk satır #sınav');
    assert.deepEqual(note.tags, ['math', 'sınav']);
    await ctx.ok('update_note', { noteId: id, text: 'Düz', replaceFormatted: true, archived: true });
    assert.equal(ctx.sqlite.prepare('SELECT archived FROM notes WHERE id=?').get(id).archived, 1);

    for (const args of [{}, { space: 'course:yok' }, { space: 'project:yok' }, { text: 'a', appendText: 'b' }, { trashed: true }, { text: 5 }, { tags: ['Büyük'] }])
      assert.ok((await ctx.call('update_note', { noteId: id, ...args })).error, JSON.stringify(args));

    assert.equal((await ctx.remove('note', id)).movedToTrash.id, id);
    assert.ok(payload().trashedAt > 0, 'the note is kept');
    assert.equal((await ctx.ok('search_notes', {})).count, 0);
    assert.equal((await ctx.ok('search_notes', { trashed: true })).notes[0].id, id);
    assert.ok((await ctx.call('update_note', { noteId: id, title: 'x' })).error, 'trashed notes are not edited');
    assert.ok((await ctx.remove('note', id)).error);
    await ctx.ok('update_note', { noteId: id, trashed: false });
    assert.equal((await get()).trashed, false);
  }));

test('inventory: partial update, stock delta never goes below zero, delete', () =>
  withCtx(async (ctx) => {
    const { item } = await ctx.ok('add_inventory_item', { name: 'IRFZ44N', spec: '55V', category: 'Entegre', quantity: 5 });
    assert.equal((await ctx.ok('update_inventory_item', { itemId: item.id, quantityDelta: -2 })).item.quantity, 3);
    const edited = (await ctx.ok('update_inventory_item', { itemId: item.id, quantity: 10, minQuantity: 2 })).item;
    assert.deepEqual([edited.name, edited.quantity, edited.minQuantity, edited.version], ['IRFZ44N', 10, 2, 3]);
    for (const args of [{}, { quantityDelta: -11 }, { quantity: 1, quantityDelta: 1 }, { quantity: 1.5 }, { name: ' ' }])
      assert.ok((await ctx.call('update_inventory_item', { itemId: item.id, ...args })).error, JSON.stringify(args));
    assert.equal((await ctx.remove('inventory_item', item.id)).deleted.quantity, 10);
    assert.equal((await ctx.ok('list_inventory', {})).count, 0);
    assert.ok((await ctx.remove('inventory_item', item.id)).error);
  }));

test('project: create, steps, WIP limit, and deleting asks what to do with taken stock', () =>
  withCtx(async (ctx) => {
    const { item } = await ctx.ok('add_inventory_item', { name: 'ESP32', category: 'Modül', quantity: 4 });
    const a = (await ctx.ok('save_project', { name: 'Robot', kind: 'hardware', addSteps: ['Şema', 'PCB'], addParts: [{ name: 'ESP32', quantity: 2 }] })).project;
    assert.equal(a.status, 'active');
    await ctx.ok('save_project', { name: 'Web', status: 'active' });
    const c = (await ctx.ok('save_project', { name: 'Üçüncü' })).project;
    assert.equal(c.status, 'idea', 'the limit of 2 is full');
    assert.match((await ctx.call('save_project', { projectId: c.id, status: 'active' })).error, /sınırı dolu/);

    const ticked = (await ctx.ok('save_project', { projectId: a.id, updateSteps: [{ id: a.steps[0].id, done: true }], dueDate: shiftDate(now, 30) })).project;
    assert.deepEqual(ticked.steps.map((s) => [s.text, s.done]), [['Şema', true], ['PCB', false]]);
    assert.equal((await ctx.ok('save_project', { projectId: a.id, dueDate: '' })).project.dueDate, undefined);
    assert.ok((await ctx.call('save_project', { projectId: a.id, updateSteps: [{ id: 'yok', done: true }] })).error);
    await ctx.remove('project_step', a.steps[1].id);

    // Two ESP32 were moved from stock into the project.
    const { data } = await ctx.state();
    await ctx.setConfig({
      projects: data.projects.map((p) => (p.id === a.id ? { ...p, parts: [{ ...p.parts[0], inventoryId: item.id, allocated: 2, taken: 2 }] } : p)),
    });
    assert.match((await ctx.remove('project', a.id)).error, /returnParts/);
    const gone = await ctx.remove('project', a.id, { returnParts: true });
    assert.equal(gone.returnedToStock, 1);
    assert.equal(gone.deleted.steps.length, 1);
    const stock = (await ctx.ok('list_inventory', {})).items[0];
    assert.deepEqual([stock.quantity, stock.version], [6, 2]);
    assert.deepEqual((await ctx.state()).data.projects.map((p) => p.name).sort(), ['Web', 'Üçüncü']);
  }));

test('goals: periods keep other values, past weeks are protected; output goals and their records', () =>
  withCtx(async (ctx) => {
    const week = weekStart(now);
    await ctx.ok('set_goals', { courseHours: { de: 5, la: 3 }, pages: 20 });
    const { goal } = await ctx.ok('set_goals', { from: shiftDate(now, 7), courseHours: { la: null }, sleepHours: 8 });
    assert.deepEqual([goal.from, goal.courseHours, goal.studyTotal, goal.pages, goal.sleepHours], [shiftDate(week, 7), { de: 5 }, 5, 20, 8]);
    assert.ok((await ctx.call('set_goals', { from: shiftDate(now, -7), pages: 1 })).error);
    assert.ok((await ctx.call('set_goals', { courseHours: { yok: 1 } })).error);
    const listed = await ctx.ok('list_goals', {});
    assert.deepEqual([listed.periods.length, listed.current.studyTotal], [2, 8]);
    // The app can still save after the MCP write (goal history check).
    await ctx.setConfig({ activities: ['Spor'] });

    const made = (await ctx.ok('save_milestone_goal', { title: 'PCB', linkedProjectKind: 'hardware' })).goal;
    const project = (await ctx.ok('save_project', { name: 'Kart', kind: 'hardware' })).project;
    const done = await ctx.ok('save_project', { projectId: project.id, status: 'done' });
    assert.equal(done.matchingGoals[0].id, made.id);
    const logged = await ctx.ok('log_milestone', { goalId: made.id, projectId: project.id });
    assert.equal(logged.progress.met, true);
    assert.ok((await ctx.call('log_milestone', { goalId: made.id, projectId: project.id })).error, 'one record per project');
    assert.ok((await ctx.call('log_milestone', { goalId: made.id, date: shiftDate(now, 1) })).error);
    await ctx.remove('milestone_completion', logged.completion.id);
    assert.equal((await ctx.ok('list_goals', {})).milestoneGoals[0].progress.done, 0);
    await ctx.remove('milestone_goal', made.id);
    assert.deepEqual((await ctx.state()).data.milestoneGoals, []);
  }));

test('day, entries and learnings: past days can be corrected, future days and impossible sleep are refused', () =>
  withCtx(async (ctx) => {
    const old = shiftDate(now, -10);
    await ctx.ok('add_plan_block', { date: now, title: 'Lab', start: 600, end: 660 });
    await ctx.ok('update_day', { bedtime: '23:30', wake: '07:30', pages: 12, amMood: 4, addLearnings: [{ text: 'Laplace', tag: 'de' }] });
    const fixed = await ctx.ok('update_day', { amMood: null, note: 'Yeni' });
    assert.equal(fixed.previous.amMood, 4);
    const day = (await ctx.state()).data.days[now];
    assert.deepEqual([day.sleepDate, day.pages, day.amMood, day.notes, day.blocks.length], [shiftDate(now, -1), 12, null, 'Yeni', 1]);
    await ctx.ok('update_day', { date: old, pages: 30 });
    for (const args of [{}, { date: shiftDate(now, 1), pages: 1 }, { amMood: 6 }, { bedtime: '25:00' }, { sleepDate: shiftDate(now, -3) }])
      assert.ok((await ctx.call('update_day', args)).error, JSON.stringify(args));

    const [record] = (await ctx.ok('get_daily_records', { from: now, to: now })).records;
    assert.ok((await ctx.remove('learning', record.learnings[0].id)).error, 'a learning needs its date');
    await ctx.remove('learning', record.learnings[0].id, { date: now });
    assert.deepEqual((await ctx.state()).data.days[now].learnings, []);

    assert.ok((await ctx.call('add_daily_entry', { kind: 'study', subject: 'DE', minutes: 60, date: old })).error);
    const { entry } = await ctx.ok('add_daily_entry', { kind: 'study', subject: 'DE', minutes: 60, date: old, allowPast: true });
    const changed = (await ctx.ok('update_daily_entry', { entryId: entry.id, minutes: 90, focus: 4 })).entry;
    assert.deepEqual(changed, { ...entry, seconds: 5400, focus: 4 });
    for (const args of [{}, { minutes: null }, { date: shiftDate(now, 1) }, { correct: 3 }])
      assert.ok((await ctx.call('update_daily_entry', { entryId: entry.id, ...args })).error, JSON.stringify(args));
    const { revision } = await ctx.state();
    assert.equal((await ctx.remove('daily_entry', entry.id)).deleted.seconds, 5400);
    const after = await ctx.state();
    assert.deepEqual([after.data.entries, after.revision], [[], revision + 1]);
    assert.ok((await ctx.remove('daily_entry', entry.id)).error);
  }));

test('habit: create, reschedule, pause, correct a log; a habit with history is not deleted', () =>
  withCtx(async (ctx) => {
    const start = shiftDate(now, -20);
    const { habit } = await ctx.ok('save_habit', { name: 'Yürüyüş', smallStep: '5 dk', weekdays: [0, 1, 2, 3, 4, 5, 6], startsOn: start });
    const edited = (await ctx.ok('save_habit', { habitId: habit.id, weekdays: [1, 3], cue: 'Kahve' })).habit;
    assert.deepEqual(edited.schedules, [habit.schedules[0], { from: now, days: [1, 3] }]);
    assert.equal((await ctx.ok('save_habit', { habitId: habit.id, paused: true })).habit.pauses.length, 1);
    assert.equal((await ctx.ok('save_habit', { habitId: habit.id, paused: false })).habit.pauses[0].to, now);
    for (const args of [{ name: 'x', smallStep: 'y' }, { name: 'x', weekdays: [1] }, { habitId: habit.id, kind: 'break' }, { habitId: 'yok', name: 'x' }])
      assert.ok((await ctx.call('save_habit', args)).error, JSON.stringify(args));

    const log = { habitId: habit.id, status: 'done', date: shiftDate(now, -5) };
    assert.ok((await ctx.call('log_habit', log)).error);
    await ctx.ok('log_habit', { ...log, allowPast: true });
    assert.match((await ctx.call('log_habit', { ...log, status: 'missed', allowPast: true })).error, /zaten kayıtlı/);
    await ctx.ok('log_habit', { ...log, status: 'missed', allowPast: true, overwrite: true });
    assert.ok((await ctx.call('log_habit', { ...log, date: shiftDate(start, -1), allowPast: true })).error, 'before the habit started');
    assert.equal((await ctx.state()).data.habitDays[log.date].logs[habit.id].status, 'missed');

    assert.match((await ctx.remove('habit', habit.id)).error, /paused/);
    await ctx.remove('habit_log', habit.id, { date: log.date });
    assert.deepEqual((await ctx.state()).data.habitDays[log.date].logs, {});
    assert.equal((await ctx.remove('habit', habit.id)).deleted.name, 'Yürüyüş');
    assert.deepEqual((await ctx.state()).data.habits, []);
  }));

/** DB where another device writes right before each of the first `times` MCP writes. */
function racingEnv(ctx, sql, times) {
  const before = () => { if (times-- > 0) ctx.sqlite.exec(sql); };
  const writes = /^\s*(UPDATE|DELETE)(?! device_tokens)/;
  const wrap = (stmt) => ({
    ...stmt,
    bind: (...values) => wrap(stmt.bind(...values)),
    first: (column) => stmt.first(column),
    all: () => stmt.all(),
    run: () => { if (writes.test(stmt.sql)) before(); return stmt.run(); },
  });
  return {
    ...ctx.env,
    DB: {
      prepare: (q) => wrap(ctx.env.DB.prepare(q)),
      batch: (list) => { if (list.some((s) => writes.test(s.sql))) before(); return ctx.env.DB.batch(list); },
    },
  };
}

test('a write from another device in between is kept: retried once, refused when it keeps changing', () =>
  withCtx(async (ctx) => {
    const { exam } = await ctx.ok('add_exam', { courseId: 'de', label: 'Quiz', start: now });
    const project = (await ctx.ok('save_project', { name: 'Robot' })).project;
    const entry = (await ctx.ok('add_daily_entry', { kind: 'activity', subject: 'Koşu' })).entry;
    const { id: noteId } = await ctx.ok('add_note', { text: 'Not' });
    const appWrite = `UPDATE tracker_meta SET revision=revision+1,config=json_set(config,'$.activities',json('["Telefon"]')) WHERE id='owner'`;
    const noteWrite = `UPDATE notes SET version=version+1,payload=json_set(payload,'$.title','Telefon') WHERE id='${noteId}'`;
    const cases = [
      ['update_exam', { examId: exam.id, label: 'Quiz 2' }, appWrite],
      ['update_note', { noteId, appendText: 'ek' }, noteWrite],
      ['delete_record', { type: 'project', id: project.id, userConfirmed: true }, appWrite],
      ['delete_record', { type: 'daily_entry', id: entry.id, userConfirmed: true }, appWrite],
    ];
    for (const [name, args, sql] of cases) {
      assert.match((await ctx.call(name, args, racingEnv(ctx, sql, 99))).error, /Eşzamanlı/, name);
      const result = await ctx.call(name, args, racingEnv(ctx, sql, 1));
      assert.equal(result.ok, true, `${name}: ${JSON.stringify(result)}`);
    }
    const { data } = await ctx.state();
    assert.deepEqual([data.activities, data.exams[0].label, data.projects, data.entries], [['Telefon'], 'Quiz 2', [], []]);
    assert.equal((await ctx.ok('get_note', { id: noteId })).title, 'Telefon');
  }));

test('edit and delete tools stay within the D1 query budget', () =>
  withCtx(async (ctx) => {
    const { exam } = await ctx.ok('add_exam', { courseId: 'de', label: 'Quiz', start: now });
    await ctx.ok('update_exam', { examId: exam.id, label: 'Quiz 2' });
    await ctx.ok('update_day', { pages: 3 });
    const { project } = await ctx.ok('save_project', { name: 'Robot' });
    assert.equal((await ctx.remove('project', project.id)).ok, true);
    assert.equal((await ctx.remove('exam', exam.id)).ok, true);
  }, { maxQueries: 15 }));
