// Smoke testi (tek durum: giriş yapılmış kullanıcı, alışkanlıklar açık, duraklatılmış zamanlayıcı).
// AGENTS.md sözleşmesi: durum kaydı PUT /api/state ile { patch, revision } gönderir; sunucu 409 dönerse
// değişiklik uygulanmaz, güncel durum yeniden yüklenir ve kullanıcıya çakışma anlatılır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountPreview } from './harness.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(predicate, message, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await sleep(25);
  }
  assert.fail(message);
}

const STATE = {
  schema: 1,
  startedOn: '2026-12-01',
  entries: [],
  days: {},
  habits: [
    {
      id: 'habit-1',
      name: 'Kitap okuma',
      kind: 'build',
      area: '',
      why: '',
      identity: '',
      cue: '',
      place: '',
      smallStep: 'Bir sayfa oku',
      environment: '',
      reward: '',
      schedules: [{ from: '2026-12-01', days: [0, 1, 2, 3, 4, 5, 6] }],
      pauses: [],
    },
  ],
  habitDays: {},
  jars: [],
  projectSpaces: [],
  activities: ['Kitap okuma'],
  goals: { from: '', studyTotal: null, courseHours: {}, pages: null, sleepHours: null },
  exams: [],
  // Hesaptaki görünüm yereldekiyle aynı: açılışta görünüm eşitlemesi ayrıca PUT göndermez.
  appearance: { values: { 'ritim-locale': 'tr', 'ritim-show-habits': '1' }, updatedAt: 1 },
  timer: {
    id: 'timer-1',
    kind: 'activity',
    subject: 'Kitap okuma',
    topic: '',
    method: '',
    mode: 'free',
    accumulated: 60_000,
    runningSince: null,
    date: '2026-12-01',
  },
};

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('PUT /api/state 409 dönünce değişiklik uygulanmaz, durum yeniden yüklenir ve çakışma bildirilir', async () => {
  const puts = [];
  let stateGets = 0;

  const session = await mountPreview('http://localhost/', '.nav-item', {
    fetchImpl: async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url === '/api/session') return jsonResponse({ ok: true });
      if (url === '/api/state' && method === 'GET') {
        stateGets += 1;
        return jsonResponse({ revision: 7, data: STATE });
      }
      if (url === '/api/state' && method === 'PUT') {
        puts.push(JSON.parse(String(init.body)));
        return jsonResponse({ error: 'Kayıtlar başka bir cihazda değişti.', code: 'revision_conflict' }, 409);
      }
      if (url.startsWith('/api/notes')) return jsonResponse({ notes: [], cursor: 0, cursorId: null, more: false });
      if (url === '/api/inventory') return jsonResponse({ items: [] });
      return jsonResponse({ error: `Beklenmeyen uç: ${method} ${url}` }, 404);
    },
    beforeMount: (win) => win.localStorage.setItem('ritim-show-habits', '1'),
  });

  try {
    const { root } = session;
    await waitFor(() => stateGets > 0 && root.querySelector('.habit-home-link'), 'durum yüklenmedi / ana sayfa kartı yok');

    // Ana sayfa: alışkanlık kısayol kartı görünür, kaldırılan Gün planı kısayolu yok.
    assert.ok(root.querySelector('.habit-home-link'), 'alışkanlık kısayol kartı görünmeli');
    assert.equal(root.querySelector('.planner-home-link'), null, 'Gün planı kısayolu kaldırıldı');

    root.querySelector('.nav-item[aria-label="Odaklan"]').click();
    await waitFor(() => root.querySelector('.timer-controls button'), 'Odaklan sekmesinde zamanlayıcı denetimi yok');
    const getsBeforeSave = stateGets;
    root.querySelector('.timer-controls button').click(); // Devam et → save()

    await waitFor(() => puts.length === 1, 'PUT /api/state gönderilmedi');
    assert.equal(puts[0].revision, 7, 'PUT son bilinen revizyonu göndermeli');
    assert.ok(puts[0].patch && typeof puts[0].patch === 'object', 'PUT tam durum değil yama (patch) göndermeli');
    assert.notEqual(puts[0].patch.config?.timer?.runningSince ?? null, null, 'yama zamanlayıcıyı başlatan değişikliği taşımalı');

    await waitFor(() => stateGets > getsBeforeSave, '409 sonrası durum yeniden yüklenmedi');
    await waitFor(
      () => /Bu değişiklik kaydedilmedi/.test(root.querySelector('.error-banner')?.textContent ?? ''),
      '409 sonrası çakışma mesajı görünmedi',
    );
    assert.match(root.querySelector('.error-banner').textContent, /Kayıtlar başka bir cihazda değişti\./);
    // Yerel değişiklik uygulanmadı: zamanlayıcı hâlâ duraklatılmış ("Devam et").
    assert.match(root.querySelector('.timer-controls button').textContent, /Devam/);
    assert.equal(puts.length, 1, '409 sonrası otomatik yeniden gönderim olmamalı');
    assert.equal(root.querySelector('[data-testid="error-boundary"]'), null);
  } finally {
    await session.cleanup();
  }
});
