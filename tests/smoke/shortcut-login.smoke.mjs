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

const MINIMAL_STATE = {
  schema: 1,
  startedOn: '2026-12-01',
  entries: [],
  days: {},
  habits: [],
  habitDays: {},
  jars: [],
  projectSpaces: [],
  activities: ['Kitap okuma'],
  goals: { from: '', studyTotal: null, courseHours: {}, pages: null, sleepHours: null },
  exams: [],
  timer: null,
};

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

// Bu dosya tek durum mount eder (harness.mjs kuralı): §7.4 giriş sonrası ?hizli= korunması.
test('/?hizli=ses giriş yapılmamışken önce giriş ekranını açar, giriş sonrası sesli notu açıp parametreyi temizler', async () => {
  let signedIn = false;

  const session = await mountPreview('http://localhost/?hizli=ses', '.login-card form', {
    fetchImpl: async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url === '/api/session' && method === 'GET') {
        return signedIn
          ? jsonResponse({ ok: true }, 200)
          : jsonResponse({ error: 'Oturumun sona erdi.' }, 401);
      }
      if (url === '/api/login' && method === 'POST') {
        signedIn = true;
        return jsonResponse({ ok: true }, 200);
      }
      if (url === '/api/state' && method === 'GET') {
        return signedIn
          ? jsonResponse({ revision: 1, data: MINIMAL_STATE }, 200)
          : jsonResponse({ error: 'Oturumun sona erdi.' }, 401);
      }
      if (url.startsWith('/api/notes')) {
        return jsonResponse({ notes: [], cursor: 0, cursorId: null, more: false }, 200);
      }
      if (url === '/api/inventory') {
        return jsonResponse({ items: [] }, 200);
      }
      return jsonResponse({ error: `Beklenmeyen uç: ${method} ${url}` }, 404);
    },
  });

  try {
    const { win, root } = session;
    assert.equal(root.querySelector('[data-testid="error-boundary"]'), null, 'ErrorBoundary göründü');

    // Giriş ekranında ?hizli=ses korunmalı ve kullanıcıya hangi yakalamanın açılacağı gösterilmeli.
    assert.equal(win.location.search, '?hizli=ses', 'Giriş ekranında ?hizli= parametresi silinmemeli');
    assert.equal(
      win.sessionStorage.getItem('ritim-pending-quick-capture'),
      'voice',
      'Bekleyen kısayol sekme oturumunda saklanmalı',
    );
    const notice = root.querySelector('[data-testid="login-shortcut-notice"]');
    assert.ok(notice, 'Giriş ekranında kısayol bildirimi görünmeli');
    assert.equal(notice.getAttribute('data-mode'), 'voice');
    assert.match(notice.textContent ?? '', /Sesli not/);

    // Kişisel anahtarla giriş yap → giriş sonrası Sesli not diyalogu otomatik açılmalı.
    const form = root.querySelector('.login-card form');
    const keyInput = form.querySelector('input[name="key"]');
    assert.ok(keyInput, 'Giriş anahtarı alanı bulunamadı');
    Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value').set.call(
      keyInput,
      'k'.repeat(32),
    );
    keyInput.dispatchEvent(new win.Event('input', { bubbles: true }));
    form.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));

    await waitFor(
      () => root.querySelector('[data-testid="quick-capture-dialog"][data-mode="voice"]') !== null,
      'Giriş sonrası Sesli not yakalama penceresi açılmadı',
    );

    // Yakalama açıldıktan sonra URL parametresi ve bekleyen kayıt temizlenmeli.
    await waitFor(
      () => win.location.search === '' && win.sessionStorage.getItem('ritim-pending-quick-capture') === null,
      'Giriş sonrası ?hizli= parametresi veya bekleyen kısayol temizlenmedi',
    );

    assert.equal(root.querySelector('[data-testid="error-boundary"]'), null, 'ErrorBoundary göründü');
    assert.deepEqual(session.errors, [], `konsola hata yazıldı:\n${session.errors.join('\n')}`);
  } finally {
    await session.cleanup();
  }
});
