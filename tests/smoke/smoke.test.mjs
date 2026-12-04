import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { Window } from 'happy-dom';

// Her yeni sekme eklendiğinde bu listeye eklenir (§4.1).
const TABS = [
  'Günüm',
  'Gün planı',
  'Odaklan',
  'Alışkanlıklar',
  'Haftalık bakış',
  'Dersler & takvim',
  'Hedeflerim',
  'Notlar & Fikirler',
  'Hesap ve ayarlar',
];

async function mountPreview(url, caseId, readySelector) {
  const win = new Window({ url, width: 1280, height: 900 });
  const root = win.document.createElement('div');
  root.id = 'root';
  win.document.body.appendChild(root);

  const globals = {
    window: win,
    document: win.document,
    location: win.location,
    localStorage: win.localStorage,
    sessionStorage: win.sessionStorage,
    history: win.history,
    HTMLElement: win.HTMLElement,
    Element: win.Element,
    Node: win.Node,
    Event: win.Event,
    CustomEvent: win.CustomEvent,
    FormData: win.FormData,
    MutationObserver: win.MutationObserver,
    getComputedStyle: win.getComputedStyle.bind(win),
    matchMedia: win.matchMedia.bind(win),
    requestAnimationFrame: win.requestAnimationFrame.bind(win),
    cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
  };
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  Object.defineProperty(globalThis, 'navigator', { value: win.navigator, configurable: true });
  globalThis.IS_REACT_ACT_ENVIRONMENT = false;

  const errors = [];
  const fetchCalls = [];
  const originalError = console.error;
  const originalFetch = globalThis.fetch;
  console.error = (...args) => {
    errors.push(args.map(String).join(' '));
  };
  globalThis.fetch = async (input) => {
    fetchCalls.push(String(input));
    throw new Error(`Önizleme modunda beklenmeyen ağ isteği: ${String(input)}`);
  };

  try {
    const entryUrl = `${pathToFileURL(resolve('node_modules/.smoke/entry.js')).href}?case=${caseId}`;
    await import(entryUrl);
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && !root.querySelector(readySelector)) {
      await new Promise((r) => setTimeout(r, 25));
    }
    await new Promise((r) => setTimeout(r, 100)); // effect'ler otursun
    return {
      root,
      errors,
      fetchCalls,
      async cleanup() {
        console.error = originalError;
        globalThis.fetch = originalFetch;
        await win.happyDOM.close();
      },
    };
  } catch (error) {
    console.error = originalError;
    globalThis.fetch = originalFetch;
    await win.happyDOM.close();
    throw error;
  }
}

test('/onizleme gerçekten mount olur', async () => {
  const session = await mountPreview('http://localhost/onizleme', 'home', '.nav-item');
  try {
    assert.ok(session.root.children.length > 0, 'kök boş: uygulama mount olmadı');
    assert.equal(
      session.root.querySelector('[data-testid="error-boundary"]'),
      null,
      'ErrorBoundary yedek ekranı göründü',
    );
    const labels = [...session.root.querySelectorAll('.nav-item')].map((el) =>
      el.getAttribute('aria-label'),
    );
    for (const tab of TABS) assert.ok(labels.includes(tab), `sekme görünmüyor: ${tab}`);
    assert.deepEqual(session.fetchCalls, [], 'önizlemede ağ çağrısı yapılmamalı');
    assert.deepEqual(session.errors, [], `konsola hata yazıldı:\n${session.errors.join('\n')}`);
  } finally {
    await session.cleanup();
  }
});

test('/onizleme?bolum=notlar Notlar & Fikirler sekmesini ağ çağrısız mount eder', async () => {
  const session = await mountPreview(
    'http://localhost/onizleme?bolum=notlar',
    'notes',
    '.note-card',
  );
  try {
    assert.ok(
      session.root.querySelector('[data-testid="notes-view"]'),
      'Notlar & Fikirler görünümü açılmadı',
    );
    assert.equal(
      session.root.querySelector('[data-testid="error-boundary"]'),
      null,
      'ErrorBoundary yedek ekranı göründü',
    );
    for (const section of ['inbox', 'all', 'spaces', 'board', 'archive']) {
      assert.ok(
        session.root.querySelector(`[data-section="${section}"]`),
        `görünüm düğmesi eksik: ${section}`,
      );
    }
    assert.ok(
      session.root.querySelector('input[type="search"]'),
      'arama kutusu görünmüyor',
    );
    assert.ok(
      session.root.querySelector('[data-testid="note-detail-meta"]'),
      'not ayrıntı paneli görünmüyor',
    );
    assert.match(
      session.root.textContent ?? '',
      /Güç kaynağı dalgalanma ölçümü/,
      'önizleme gelen kutusu notu yüklenmedi',
    );

    // Fikir Panosu görünümüne geç ve klavye/butonla aşama değiştirmeyi doğrula.
    session.root.querySelector('[data-section="board"]').click();
    await new Promise((r) => setTimeout(r, 80));
    assert.ok(
      session.root.querySelector('[data-testid="idea-board"]'),
      'Fikir Panosu görünümü açılmadı',
    );
    const columns = [...session.root.querySelectorAll('.idea-board-column')].map((el) =>
      el.getAttribute('data-stage'),
    );
    assert.deepEqual(columns, ['idea', 'research', 'design', 'prototype', 'done']);

    const advanceBtn = session.root.querySelector(
      'button[aria-label="STM32 Cep Osiloskopu fikrini Tasarım aşamasına ilerlet"]',
    );
    assert.ok(advanceBtn, 'STM32 fikri için aşama ilerletme düğmesi bulunamadı');
    advanceBtn.click();
    await new Promise((r) => setTimeout(r, 100));
    assert.ok(
      session.root.querySelector(
        '.idea-board-column[data-stage="design"] [data-note-id="demo-note-stm32-scope"]',
      ),
      'STM32 fikri Tasarım sütununa taşınmadı',
    );

    assert.deepEqual(session.fetchCalls, [], 'önizleme notlarında ağ çağrısı yapılmamalı');
    assert.deepEqual(session.errors, [], `konsola hata yazıldı:\n${session.errors.join('\n')}`);
  } finally {
    await session.cleanup();
  }
});
