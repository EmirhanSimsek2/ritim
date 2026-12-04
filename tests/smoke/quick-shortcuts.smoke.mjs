import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountPreview } from './harness.mjs';

test('Hızlı yakalama: + Hızlı Not düğmesi, Alt+N koruması, Ctrl+K komut paleti ve Esc', async () => {
  const session = await mountPreview(
    'http://localhost/onizleme', '.nav-item');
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

    // Komut paletinden nota tıklayınca Notlar & Fikirler sekmesi tembel yüklenir
    const noteCmd = palette.querySelector('[data-command-id="note-demo-note-sera-esp32"]');
    assert.ok(noteCmd, 'komut paletinde demo notu listelenmedi');
    noteCmd.click();
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline && !root.querySelector('[data-testid="notes-view"]')) {
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.equal(root.querySelector('[data-testid="command-palette"]'), null);
    assert.ok(root.querySelector('[data-testid="notes-view"]'), 'Notlar sekmesine geçilmedi');

    assert.deepEqual(session.fetchCalls, [], 'hızlı yakalamada önizlemede ağ çağrısı olmamalı');
    assert.deepEqual(session.errors, [], `konsola hata yazıldı:\n${session.errors.join('\n')}`);
  } finally {
    await session.cleanup();
  }
});
