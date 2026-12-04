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
    HTMLInputElement: win.HTMLInputElement,
    HTMLTextAreaElement: win.HTMLTextAreaElement,
    Element: win.Element,
    Node: win.Node,
    Event: win.Event,
    CustomEvent: win.CustomEvent,
    KeyboardEvent: win.KeyboardEvent,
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
      win,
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

    // §4.5 + §4.6: Tek tık Proje Fikri şablonu ve dışa aktarım düğmeleri görünür ve çalışır.
    const createIdeaTemplateBtn = session.root.querySelector('[data-template-create="project-idea"]');
    assert.ok(createIdeaTemplateBtn, 'Proje Fikri şablon düğmesi bulunamadı');
    createIdeaTemplateBtn.click();
    await new Promise((r) => setTimeout(r, 100));
    assert.match(session.root.textContent ?? '', /MCU\/Platform/, 'Proje Fikri şablonu içeriği oluşmadı');
    assert.match(session.root.textContent ?? '', /Malzeme 1/, 'Proje Fikri BOM kalemleri oluşmadı');
    assert.match(session.root.textContent ?? '', /\.md indir/, 'Markdown indirme düğmesi görünmüyor');
    assert.match(session.root.textContent ?? '', /Yazdır/, 'Yazdır düğmesi görünmüyor');

    assert.deepEqual(session.fetchCalls, [], 'önizleme notlarında ağ çağrısı yapılmamalı');
    assert.deepEqual(session.errors, [], `konsola hata yazıldı:\n${session.errors.join('\n')}`);
  } finally {
    await session.cleanup();
  }
});

test('Hızlı yakalama: + Hızlı Not düğmesi, Alt+N koruması, Ctrl+K komut paleti ve Esc', async () => {
  const session = await mountPreview('http://localhost/onizleme', 'quick-shortcuts', '.nav-item');
  try {
    const { win, root } = session;
    const fabBtn = root.querySelector('button[aria-label="+ Hızlı Not"]');
    assert.ok(fabBtn, 'sabit "+ Hızlı Not" düğmesi görünmüyor');

    // Menü: Metin · Ses · Çizim
    fabBtn.click();
    await new Promise((r) => setTimeout(r, 40));
    const menuItems = [...root.querySelectorAll('#quick-capture-menu [role="menuitem"]')].map(
      (el) => el.getAttribute('data-quick-mode'),
    );
    assert.deepEqual(menuItems, ['note', 'voice', 'drawing']);

    // Esc menüyü kapatır
    win.document.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(root.querySelector('#quick-capture-menu'), null, 'Esc menüyü kapatmadı');

    // Alt+N metin alanı dışında hızlı not diyaloğunu açar
    win.document.dispatchEvent(
      new win.KeyboardEvent('keydown', { key: 'n', code: 'KeyN', altKey: true, bubbles: true }),
    );
    await new Promise((r) => setTimeout(r, 60));
    assert.ok(
      root.querySelector('[data-testid="quick-capture-dialog"][data-mode="note"]'),
      'Alt+N hızlı not diyaloğunu açmadı',
    );

    // Esc diyaloğu kapatır
    win.document.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(
      root.querySelector('[data-testid="quick-capture-dialog"]'),
      null,
      'Esc hızlı not diyaloğunu kapatmadı',
    );

    // Input içinde Alt+N tetiklenmez; Ctrl+K metin alanında bile komut paletini açar
    const dateInput = root.querySelector('input[type="date"]');
    assert.ok(dateInput, 'tarih girişi bulunamadı');
    dateInput.focus();
    dateInput.dispatchEvent(
      new win.KeyboardEvent('keydown', { key: 'n', code: 'KeyN', altKey: true, bubbles: true }),
    );
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(
      root.querySelector('[data-testid="quick-capture-dialog"]'),
      null,
      'metin alanında Alt+N tetiklenmemeli',
    );

    dateInput.dispatchEvent(
      new win.KeyboardEvent('keydown', { key: 'k', code: 'KeyK', ctrlKey: true, bubbles: true }),
    );
    await new Promise((r) => setTimeout(r, 80));
    const palette = root.querySelector('[data-testid="command-palette"]');
    assert.ok(palette, 'Ctrl+K komut paletini açmadı');
    assert.match(palette.textContent ?? '', /ESP32 Sera Sulama Prototipi/);

    // Komut paletinden nota tıklayınca Notlar & Fikirler sekmesine gider
    const noteCmd = palette.querySelector('[data-command-id="note-demo-note-sera-esp32"]');
    assert.ok(noteCmd, 'komut paletinde demo notu listelenmedi');
    noteCmd.click();
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(root.querySelector('[data-testid="command-palette"]'), null);
    assert.ok(root.querySelector('[data-testid="notes-view"]'), 'Notlar sekmesine geçilmedi');

    assert.deepEqual(session.fetchCalls, [], 'hızlı yakalamada önizlemede ağ çağrısı olmamalı');
    assert.deepEqual(session.errors, [], `konsola hata yazıldı:\n${session.errors.join('\n')}`);
  } finally {
    await session.cleanup();
  }
});

test('/onizleme?hizli=not hızlı yakalamayı açar, URL parametresini siler ve Gelen Kutusu’na kaydeder', async () => {
  const session = await mountPreview(
    'http://localhost/onizleme?hizli=not',
    'quick-param',
    '[data-testid="quick-capture-dialog"]',
  );
  try {
    const { win, root } = session;
    const dialog = root.querySelector('[data-testid="quick-capture-dialog"][data-mode="note"]');
    assert.ok(dialog, '?hizli=not hızlı not diyaloğunu açmadı');
    assert.equal(win.location.search, '', '?hizli= parametresi history.replaceState ile silinmeli');

    const textarea = dialog.querySelector('textarea');
    assert.ok(textarea, 'hızlı not metin alanı bulunamadı');
    const setter = Object.getOwnPropertyDescriptor(win.HTMLTextAreaElement.prototype, 'value').set;
    setter.call(textarea, 'Hızlı osiloskop probu kontrolü #ölçüm');
    textarea.dispatchEvent(new win.Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 50));

    assert.match(dialog.textContent ?? '', /#ölçüm/, '#etiket önizlemesi görünmedi');

    textarea.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(
      root.querySelector('[data-testid="quick-capture-dialog"]'),
      null,
      'Enter kaydettikten sonra diyalog kapanmadı',
    );

    // Notlar & Fikirler sekmesinde yeni not Gelen Kutusu'nda görünmeli
    root.querySelector('.nav-item[aria-label="Notlar & Fikirler"]').click();
    await new Promise((r) => setTimeout(r, 120));
    assert.match(
      root.textContent ?? '',
      /Hızlı osiloskop probu kontrolü/,
      'hızlı not Gelen Kutusu’nda görünmedi',
    );

    assert.deepEqual(session.fetchCalls, [], 'önizlemede ağ çağrısı yapılmamalı');
    assert.deepEqual(session.errors, [], `konsola hata yazıldı:\n${session.errors.join('\n')}`);
  } finally {
    await session.cleanup();
  }
});
