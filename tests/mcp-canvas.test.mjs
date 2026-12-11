import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.ts';
import { digest } from '../worker/crypto.ts';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';
import { htmlToText, localTime, nextLink, MAX_SUBREQUESTS } from '../worker/canvas-client.ts';

const ORIGIN = 'https://ritim.test';
const CANVAS = 'https://canvas.example.edu';
const TOKEN = 'canvas-secret-token-1234567890';

const json = (body, headers = {}) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', ...headers } });

/** Installs a fake global fetch for Canvas; `routes(url)` returns a Response or undefined (→ 404). */
function fakeCanvas(routes) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    calls.push({ url, init });
    return (await routes(url, init)) ?? new Response('not found', { status: 404 });
  };
  return { calls, restore: () => (globalThis.fetch = original) };
}

async function setup(canvasEnv = { CANVAS_TOKEN: TOKEN, CANVAS_BASE_URL: CANVAS }) {
  const d1 = sqliteD1();
  const key = 'c'.repeat(40);
  const env = { DB: d1.DB, LOGIN_KEY_HASH: await digest(key), ASSETS: { fetch: async () => new Response('ok') }, ...canvasEnv };
  const login = await worker.fetch(
    new Request(`${ORIGIN}/api/login`, {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({ key }),
    }),
    env,
  );
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const res = await worker.fetch(
    new Request(`${ORIGIN}/api/devices`, {
      method: 'POST',
      headers: { origin: ORIGIN, cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Claude', scopes: ['mcp-read'] }),
    }),
    env,
  );
  const { token } = await res.json();
  let id = 0;
  const rpc = async (method, params) =>
    (
      await worker.fetch(
        new Request(`${ORIGIN}/mcp`, {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
        }),
        env,
      )
    ).json();
  const call = async (name, args = {}) => {
    const body = await rpc('tools/call', { name, arguments: args });
    const raw = body.result.content[0].text;
    return { isError: body.result.isError, raw, data: body.result.isError ? null : JSON.parse(raw) };
  };
  return { rpc, call, close: d1.close };
}

const course = (id, name, score = 88.5, grade = 'BA') => ({
  id,
  name,
  course_code: `C${id}`,
  term: { name: '2026 Güz' },
  enrollments: [{ type: 'student', computed_current_score: score, computed_current_grade: grade }],
});

function assertSafeCalls(calls) {
  for (const { url, init } of calls) {
    assert.equal(url.origin, CANVAS, 'only the Canvas origin is contacted');
    assert.equal(init.method, 'GET', 'only GET requests are sent');
    assert.equal(init.redirect, 'manual', 'redirects are never followed');
    assert.equal(init.headers.Authorization, `Bearer ${TOKEN}`);
  }
}

test('Canvas araçları tools/list içinde mcp-read ile görünür', async () => {
  const ctx = await setup();
  try {
    const names = (await ctx.rpc('tools/list')).result.tools.map((t) => t.name);
    for (const n of ['list_canvas_courses', 'get_canvas_grades', 'list_canvas_upcoming', 'list_canvas_announcements'])
      assert.ok(names.includes(n), n);
  } finally {
    ctx.close();
  }
});

test('Canvas yapılandırılmamışsa araç hata döner ve hiçbir istek atılmaz', async () => {
  const fake = fakeCanvas(() => json([]));
  const ctx = await setup({ CANVAS_BASE_URL: CANVAS });
  try {
    const res = await ctx.call('list_canvas_courses');
    assert.equal(res.isError, true);
    assert.match(res.raw, /CANVAS_TOKEN/);
    assert.equal(fake.calls.length, 0);
  } finally {
    fake.restore();
    ctx.close();
  }
});

test('list_canvas_courses: notları eşler, sadece GET atar, token yanıtta görünmez', async () => {
  const fake = fakeCanvas((url) =>
    url.pathname === '/api/v1/courses'
      ? json([course(1, 'Matematik'), course(2, 'Fizik', null, null), { id: 3, name: 'Kilitli', access_restricted_by_date: true }])
      : undefined,
  );
  const ctx = await setup();
  try {
    const res = await ctx.call('list_canvas_courses');
    assert.equal(res.isError, false);
    assert.ok(!res.raw.includes(TOKEN));
    assert.deepEqual(
      res.data.courses.map((c) => [c.courseId, c.course, c.term, c.currentScore, c.currentGrade]),
      [
        [1, 'Matematik', '2026 Güz', 88.5, 'BA'],
        [2, 'Fizik', '2026 Güz', null, null],
      ],
    );
    assert.equal(fake.calls.length, 1);
    assert.equal(fake.calls[0].url.searchParams.get('enrollment_state'), 'active');
    assertSafeCalls(fake.calls);
  } finally {
    fake.restore();
    ctx.close();
  }
});

test('Sayfalama: aynı Canvas adresindeki next izlenir, başka sunucuya giden next izlenmez', async () => {
  const fake = fakeCanvas((url) => {
    if (url.pathname !== '/api/v1/courses') return undefined;
    if (url.searchParams.get('page') === '2')
      return json([course(2, 'Fizik')], { link: '<https://evil.example.com/api/v1/courses?page=3>; rel="next"' });
    return json([course(1, 'Matematik')], { link: `<${CANVAS}/api/v1/courses?page=2>; rel="next"` });
  });
  const ctx = await setup();
  try {
    const res = await ctx.call('list_canvas_courses');
    assert.deepEqual(res.data.courses.map((c) => c.courseId), [1, 2]);
    assert.equal(res.data.partial, true);
    assert.equal(fake.calls.length, 2);
    assertSafeCalls(fake.calls);
  } finally {
    fake.restore();
    ctx.close();
  }
});

test('Canvas hataları gövdeyi ve token\'ı sızdırmadan durum mesajına çevrilir; yönlendirme izlenmez', async () => {
  for (const [status, pattern] of [
    [401, /401: token geçersiz/],
    [302, /yönlendirme/],
    [500, /başarısız \(500\)/],
  ]) {
    const fake = fakeCanvas(() =>
      new Response(`secret-body ${TOKEN}`, { status, headers: status === 302 ? { location: 'https://evil.example.com/' } : {} }),
    );
    const ctx = await setup();
    try {
      const res = await ctx.call('list_canvas_courses');
      assert.equal(res.isError, true);
      assert.match(res.raw, pattern);
      assert.ok(!res.raw.includes('secret-body'));
      assert.ok(!res.raw.includes(TOKEN));
      assert.equal(fake.calls.length, 1);
      assertSafeCalls(fake.calls);
    } finally {
      fake.restore();
      ctx.close();
    }
  }
});

test('get_canvas_grades: ödev bazında puanlar; courseId doğrulanır, bozuk kimlikle istek atılmaz', async () => {
  const fake = fakeCanvas((url) => {
    if (url.pathname === '/api/v1/courses') return json([course(1, 'Matematik'), course(2, 'Fizik')]);
    if (url.pathname === '/api/v1/courses/1/assignments')
      return json([
        {
          id: 10, name: 'Ödev 1', due_at: '2026-12-01T20:59:00Z', points_possible: 100,
          submission: { score: 95, grade: '95', workflow_state: 'graded', submitted_at: '2026-11-30T10:00:00Z', late: false, missing: false },
        },
      ]);
    if (url.pathname === '/api/v1/courses/2/assignments') return new Response('x', { status: 403 });
    return undefined;
  });
  const ctx = await setup();
  try {
    const all = await ctx.call('get_canvas_grades');
    assert.equal(all.isError, false);
    const math = all.data.courses.find((c) => c.courseId === 1);
    assert.equal(math.assignments[0].submission.score, 95);
    assert.equal(math.assignments[0].due, '2026-12-01 23:59');
    assert.equal(all.data.errors[0].courseId, 2);
    assert.match(all.data.errors[0].error, /403/);

    const before = fake.calls.length;
    const one = await ctx.call('get_canvas_grades', { courseId: 1 });
    assert.equal(one.data.courses.length, 1);
    assert.equal(fake.calls.length, before + 1);

    const bad = await ctx.call('get_canvas_grades', { courseId: '1/../../users/self' });
    assert.equal(bad.isError, true);
    assert.equal(fake.calls.length, before + 1);
    assertSafeCalls(fake.calls);
  } finally {
    fake.restore();
    ctx.close();
  }
});

test('list_canvas_upcoming: yalnızca önümüzdeki N gün, tarihe göre sıralı, teslim durumu ile', async () => {
  const inDays = (d) => new Date(Date.now() + d * 86_400_000).toISOString();
  const fake = fakeCanvas((url) => {
    if (url.pathname === '/api/v1/courses') return json([course(1, 'Matematik'), course(2, 'Fizik')]);
    if (url.pathname === '/api/v1/courses/1/assignments')
      return json([
        { id: 1, name: 'Uzak', due_at: inDays(30) },
        { id: 2, name: 'Yakın', due_at: inDays(2), submission: { submitted_at: inDays(-1), workflow_state: 'submitted' } },
      ]);
    if (url.pathname === '/api/v1/courses/2/assignments')
      return json([{ id: 3, name: 'En yakın', due_at: inDays(1) }, { id: 4, name: 'Tarihsiz', due_at: null }]);
    return undefined;
  });
  const ctx = await setup();
  try {
    const res = await ctx.call('list_canvas_upcoming', { days: 7 });
    assert.deepEqual(res.data.upcoming.map((a) => [a.name, a.course, a.submitted]), [
      ['En yakın', 'Fizik', false],
      ['Yakın', 'Matematik', true],
    ]);
    assert.ok(fake.calls.every((c) => c.url.pathname === '/api/v1/courses' || c.url.searchParams.get('bucket') === 'future'));
    assertSafeCalls(fake.calls);
  } finally {
    fake.restore();
    ctx.close();
  }
});

test('list_canvas_announcements: tek istekte tüm dersler, HTML düz metne çevrilir', async () => {
  const fake = fakeCanvas((url) => {
    if (url.pathname === '/api/v1/courses') return json([course(1, 'Matematik'), course(2, 'Fizik')]);
    if (url.pathname === '/api/v1/announcements')
      return json([
        { id: 1, title: 'Eski', message: '<p>a</p>', posted_at: '2026-12-01T09:00:00Z', context_code: 'course_2' },
        {
          id: 2, title: 'Sınav yeri', posted_at: '2026-12-10T09:00:00Z', context_code: 'course_1',
          message: '<p>Sınav <b>B-101</b>&nbsp;salonunda.</p><script>alert(1)</script>', author: { display_name: 'Hoca' },
        },
      ]);
    return undefined;
  });
  const ctx = await setup();
  try {
    const res = await ctx.call('list_canvas_announcements', { days: 30 });
    assert.equal(res.data.announcements[0].title, 'Sınav yeri');
    assert.equal(res.data.announcements[0].course, 'Matematik');
    assert.equal(res.data.announcements[0].text, 'Sınav B-101 salonunda.');
    assert.equal(res.data.announcements[1].course, 'Fizik');
    const ann = fake.calls.filter((c) => c.url.pathname === '/api/v1/announcements');
    assert.equal(ann.length, 1);
    assert.deepEqual(ann[0].url.searchParams.getAll('context_codes[]'), ['course_1', 'course_2']);
    assertSafeCalls(fake.calls);
  } finally {
    fake.restore();
    ctx.close();
  }
});

test('Alt istek bütçesi: çok ders ve sonsuz sayfalamada istek sayısı sınırı aşılmaz, sonuç kısmi işaretlenir', async () => {
  const fake = fakeCanvas((url) => {
    if (url.pathname === '/api/v1/courses')
      return json(Array.from({ length: 50 }, (_, i) => course(i + 1, `Ders ${i + 1}`)), {
        link: `<${CANVAS}/api/v1/courses?page=${Number(url.searchParams.get('page') ?? 1) + 1}>; rel="next"`,
      });
    return json([{ id: 1, name: 'A', due_at: null }], {
      link: `<${CANVAS}${url.pathname}?page=${Number(url.searchParams.get('page') ?? 1) + 1}>; rel="next"`,
    });
  });
  const ctx = await setup();
  try {
    const res = await ctx.call('get_canvas_grades');
    assert.equal(res.isError, false);
    assert.equal(res.data.partial, true);
    assert.ok(res.data.courses.length <= 15);
    assert.ok(fake.calls.length <= MAX_SUBREQUESTS, `calls: ${fake.calls.length}`);
    assertSafeCalls(fake.calls);
  } finally {
    fake.restore();
    ctx.close();
  }
});

test('Canvas yardımcıları: Link başlığı, HTML → metin, İstanbul saati', () => {
  assert.equal(nextLink(`<${CANVAS}/a?page=2>; rel="current", <${CANVAS}/a?page=3>; rel="next"`), `${CANVAS}/a?page=3`);
  assert.equal(nextLink(null), null);
  assert.equal(htmlToText('<div>Bir<br>İki &amp; Üç</div>'), 'Bir\nİki & Üç');
  assert.equal(htmlToText('x'.repeat(20), 10), `${'x'.repeat(10)}…`);
  assert.equal(localTime('2026-12-11T09:30:00Z'), '2026-12-11 12:30');
  assert.equal(localTime(null), null);
});
