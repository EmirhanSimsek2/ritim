import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import worker from '../worker/index.ts';
import { digest } from '../worker/crypto.ts';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';
import { loadComponent } from './helpers/load-tsx.mjs';
import { shiftDate, today } from '../src/lib/model.ts';

const ORIGIN = 'https://ritim.test';

async function setup() {
  const d1 = sqliteD1();
  const key = 'b'.repeat(40);
  const env = {
    DB: d1.DB,
    LOGIN_KEY_HASH: await digest(key),
    ASSETS: { fetch: async () => new Response('ok') },
  };
  const login = await worker.fetch(
    new Request(`${ORIGIN}/api/login`, {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({ key }),
    }),
    env,
  );
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  return { env, cookie, close: d1.close };
}

async function createToken(env, cookie, name, scopes) {
  const res = await worker.fetch(
    new Request(`${ORIGIN}/api/devices`, {
      method: 'POST',
      headers: { origin: ORIGIN, cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ name, ...(scopes ? { scopes } : {}) }),
    }),
    env,
  );
  assert.equal(res.status, 200);
  return res.json();
}

async function callMcp(env, token, body) {
  return worker.fetch(
    new Request(`${ORIGIN}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    }),
    env,
  );
}

test('MCP kapsam izolasyonu: quick-note anahtarı /mcp açamaz; mcp-read anahtarı yazma aracı ve /api/quick-notes açamaz', async () => {
  const { env, cookie, close } = await setup();
  try {
    const qn = await createToken(env, cookie, 'Masaüstü');
    assert.deepEqual(qn.device.scopes, ['quick-note']);

    const readOnly = await createToken(env, cookie, 'Claude Read', ['mcp-read']);
    assert.deepEqual(readOnly.device.scopes, ['mcp-read']);

    // quick-note anahtarıyla /mcp → 403 insufficient_scope
    const deniedMcp = await callMcp(env, qn.token, { jsonrpc: '2.0', id: 1, method: 'initialize' });
    assert.equal(deniedMcp.status, 403);

    // mcp-read anahtarıyla /api/quick-notes → 403 insufficient_scope
    const deniedQn = await worker.fetch(
      new Request(`${ORIGIN}/api/quick-notes`, {
        method: 'POST',
        headers: {
          origin: ORIGIN,
          authorization: `Bearer ${readOnly.token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ id: 'n-1', text: 'deneme' }),
      }),
      env,
    );
    assert.equal(deniedQn.status, 403);

    // mcp-read anahtarı tools/list içinde yalnızca okuma araçlarını görür, add_exam çağırınca reddedilir
    const listRes = await callMcp(env, readOnly.token, { jsonrpc: '2.0', id: 2, method: 'tools/list' });
    assert.equal(listRes.status, 200);
    const listJson = await listRes.json();
    const names = listJson.result.tools.map((t) => t.name);
    assert.ok(names.includes('get_overview'));
    assert.ok(!names.includes('add_exam'), 'salt-okunur anahtar yazma araçlarını görmemeli');

    const writeDenied = await callMcp(env, readOnly.token, {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'add_exam', arguments: { courseId: 'de', label: 'Quiz' } },
    });
    const writeJson = await writeDenied.json();
    assert.equal(writeJson.error?.code, -32003);
  } finally {
    close();
  }
});

test('MCP uçtan uca: initialize, salt okunur araçlar ve dar kapsamlı ekleme araçları (not, sınav, oturum, envanter, plan)', async () => {
  const { env, cookie, close } = await setup();
  try {
    const full = await createToken(env, cookie, 'Antigravity PC', ['mcp-read', 'mcp-append']);

    // initialize + ping
    const init = await (await callMcp(env, full.token, { jsonrpc: '2.0', id: 1, method: 'initialize' })).json();
    assert.equal(init.result.serverInfo.name, 'ritim-tracker-mcp');

    // add_note -> search_notes -> get_note
    const noteRes = await (
      await callMcp(env, full.token, {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'add_note',
          arguments: { title: 'Laplace Notu', text: 'Laplace dönüşümü #math207', courseId: 'de' },
        },
      })
    ).json();
    assert.equal(noteRes.result.isError, false);
    const addedNote = JSON.parse(noteRes.result.content[0].text);
    assert.equal(addedNote.ok, true);

    const searchRes = await (
      await callMcp(env, full.token, {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'search_notes', arguments: { query: 'Laplace' } },
      })
    ).json();
    const searched = JSON.parse(searchRes.result.content[0].text);
    assert.equal(searched.count, 1);
    assert.equal(searched.notes[0].id, addedNote.id);

    // add_exam (AGÜ mail B yolu akışı) -> list_exams
    const examRes = await (
      await callMcp(env, full.token, {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: {
          name: 'add_exam',
          arguments: {
            courseId: 'de',
            label: 'Quiz 3',
            start: shiftDate(today(), 7),
            note: 'AGÜ mailinden eklendi',
            source: 'Gmail / Claude MCP',
          },
        },
      })
    ).json();
    assert.equal(examRes.result.isError, false);

    // Optional time and kind are stored; a malformed time is refused instead of silently dropped.
    const addExam = async (id, args) =>
      (await (await callMcp(env, full.token, { jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'add_exam', arguments: { courseId: 'de', label: 'Final', start: shiftDate(today(), 9), ...args } } })).json()).result;
    const timed = JSON.parse((await addExam(41, { time: '09:15', kind: 'exam' })).content[0].text);
    assert.deepEqual([timed.exam.time, timed.exam.kind], ['09:15', 'exam']);
    assert.equal((await addExam(42, { time: '9.15' })).isError, true);

    // add_schedule_slot -> list_courses_and_schedule
    const slotRes = await (
      await callMcp(env, full.token, {
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: {
          name: 'add_schedule_slot',
          arguments: { courseId: 'de', weekday: 1, start: '10:00', end: '11:50', room: 'B104' },
        },
      })
    ).json();
    assert.equal(slotRes.result.isError, false);

    const schedRes = await (
      await callMcp(env, full.token, {
        jsonrpc: '2.0',
        id: 6,
        method: 'tools/call',
        params: { name: 'list_courses_and_schedule', arguments: {} },
      })
    ).json();
    const sched = JSON.parse(schedRes.result.content[0].text);
    assert.equal(sched.slots.length, 1);
    assert.equal(sched.slots[0].room, 'B104');

    // add_inventory_item -> list_inventory
    const invRes = await (
      await callMcp(env, full.token, {
        jsonrpc: '2.0',
        id: 7,
        method: 'tools/call',
        params: {
          name: 'add_inventory_item',
          arguments: { name: 'IRFZ44N', spec: '55V 49A MOSFET', category: 'Transistör / MOSFET', quantity: 5 },
        },
      })
    ).json();
    assert.equal(invRes.result.isError, false);

    const invList = await (
      await callMcp(env, full.token, {
        jsonrpc: '2.0',
        id: 8,
        method: 'tools/call',
        params: { name: 'list_inventory', arguments: { query: 'IRFZ44N' } },
      })
    ).json();
    assert.equal(JSON.parse(invList.result.content[0].text).count, 1);

    // add_plan_block: geçmiş güne ekleme reddedilir, bugüne ekleme kabul edilir
    const pastPlan = await (
      await callMcp(env, full.token, {
        jsonrpc: '2.0',
        id: 9,
        method: 'tools/call',
        params: {
          name: 'add_plan_block',
          arguments: { date: '2020-01-01', title: 'Eski', start: 600, end: 660 },
        },
      })
    ).json();
    assert.equal(pastPlan.result.isError, true);

    const todayPlan = await (
      await callMcp(env, full.token, {
        jsonrpc: '2.0',
        id: 10,
        method: 'tools/call',
        params: {
          name: 'add_plan_block',
          arguments: { date: today(), title: 'DE tekrar', start: 600, end: 660, category: 'study', subject: 'de' },
        },
      })
    ).json();
    assert.equal(todayPlan.result.isError, false);

    // get_overview + get_sleep_and_study + list_projects
    const ov = await (
      await callMcp(env, full.token, {
        jsonrpc: '2.0',
        id: 11,
        method: 'tools/call',
        params: { name: 'get_overview', arguments: {} },
      })
    ).json();
    assert.equal(ov.result.isError, false);
    assert.ok(JSON.parse(ov.result.content[0].text).upcomingExams.some((e) => e.label === 'Quiz 3'));

    const projRes = await (
      await callMcp(env, full.token, {
        jsonrpc: '2.0',
        id: 12,
        method: 'tools/call',
        params: { name: 'list_projects', arguments: {} },
      })
    ).json();
    assert.equal(projRes.result.isError, false);
    const projPayload = JSON.parse(projRes.result.content[0].text);
    assert.equal(projPayload.wipLimit, 2);
    assert.equal(projPayload.activeCount, 0);
    assert.deepEqual(projPayload.projects, []);

    // Kayıtlı WIP sınırı ve gerçek aktif proje sayısı list_projects çıktısına yansır.
    const stateRes = await (
      await worker.fetch(new Request(`${ORIGIN}/api/state`, { headers: { origin: ORIGIN, cookie } }), env)
    ).json();
    const { entries: _e, days: _d, habitDays: _h, ...stateConfig } = stateRes.data;
    const mkProject = (id, status) => ({
      id, name: id, note: '', status, parts: [], createdAt: 1, updatedAt: 1,
      steps: [{ id: `${id}-s1`, text: 'İlk adım', done: false }],
    });
    const putRes = await worker.fetch(
      new Request(`${ORIGIN}/api/state`, {
        method: 'PUT',
        headers: { origin: ORIGIN, cookie, 'content-type': 'application/json' },
        body: JSON.stringify({
          revision: stateRes.revision,
          patch: {
            config: {
              ...stateConfig,
              projectWipLimit: 3,
              projects: [mkProject('p-active', 'active'), mkProject('p-parked', 'parked'), mkProject('p-idea', 'idea')],
            },
          },
        }),
      }),
      env,
    );
    assert.equal(putRes.status, 200);
    const projRes2 = await (
      await callMcp(env, full.token, {
        jsonrpc: '2.0',
        id: 13,
        method: 'tools/call',
        params: { name: 'list_projects', arguments: {} },
      })
    ).json();
    assert.equal(projRes2.result.isError, false);
    const projPayload2 = JSON.parse(projRes2.result.content[0].text);
    assert.equal(projPayload2.wipLimit, 3);
    assert.equal(projPayload2.activeCount, 1);
    assert.equal(projPayload2.count, 3);
    assert.deepEqual(projPayload2.projects.find((p) => p.id === 'p-active').steps, [
      { id: 'p-active-s1', text: 'İlk adım', done: false },
    ]);
  } finally {
    close();
  }
});

test('McpSettings: silme seçeneği varsayılan işaretli değildir', () => {
  const { default: McpSettings } = loadComponent('../src/components/McpSettings.tsx', import.meta.url);
  const html = renderToStaticMarkup(createElement(McpSettings, { demo: false, readOnly: false }));
  const m = html.match(/<input[^>]*data-testid="mcp-allow-delete"[^>]*>/);
  assert.ok(m, 'mcp-allow-delete onay kutusu görünmeli');
  assert.doesNotMatch(m[0], /checked/);
});
