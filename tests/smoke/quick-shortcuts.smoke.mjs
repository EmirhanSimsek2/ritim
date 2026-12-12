import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actUntil, mountPreview, waitFor } from './harness.mjs';

test('Hızlı yakalama: + Kıvılcım düğmesi, Alt+N koruması, Ctrl+K komut paleti ve Esc', async () => {
  const session = await mountPreview(
    'http://localhost/onizleme', '.nav-item');
  try {
    const { win, root } = session;
    const key = (init) => new win.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    const pressEscape = () => win.document.dispatchEvent(key({ key: 'Escape' }));
    const menu = () => root.querySelector('#quick-capture-menu');
    const dialog = () => root.querySelector('[data-testid="quick-capture-dialog"]');

    const fabBtn = root.querySelector('button[aria-label="+ Kıvılcım"]');
    assert.ok(fabBtn, 'sabit "+ Kıvılcım" düğmesi görünmüyor');

    // Menü: Metin · Ses
    fabBtn.click();
    await waitFor(() => menu(), '"+ Kıvılcım" menüsü açılmadı');
    const menuItems = [...menu().querySelectorAll('[role="menuitem"]')].map(
      (el) => el.getAttribute('data-quick-mode'),
    );
    assert.deepEqual(menuItems, ['note', 'voice']);

    // Esc menüyü kapatır (dinleyici menü açıldıktan sonra effect'te bağlanır)
    await actUntil(pressEscape, () => menu() === null, 'Esc menüyü kapatmadı');

    // Alt+N metin alanı dışında hızlı not diyaloğunu açar
    win.document.dispatchEvent(key({ key: 'n', code: 'KeyN', altKey: true }));
    await waitFor(
      () => root.querySelector('[data-testid="quick-capture-dialog"][data-mode="note"]'),
      'Alt+N hızlı not diyaloğunu açmadı',
    );

    // Esc diyaloğu kapatır
    await actUntil(pressEscape, () => dialog() === null, 'Esc hızlı not diyaloğunu kapatmadı');

    // Input içinde Alt+N tetiklenmez: kısayol işleyicisi olayı eşzamanlı olarak işlemez (preventDefault yok)
    const dateInput = root.querySelector('input[type="date"]');
    assert.ok(dateInput, 'tarih girişi bulunamadı');
    dateInput.focus();
    const altNNotHandled = dateInput.dispatchEvent(key({ key: 'n', code: 'KeyN', altKey: true }));
    assert.equal(altNNotHandled, true, 'metin alanında Alt+N işlenmemeli');
    assert.equal(dialog(), null, 'metin alanında Alt+N tetiklenmemeli');

    // Ctrl+K metin alanında bile komut paletini açar
    const ctrlKNotHandled = dateInput.dispatchEvent(key({ key: 'k', code: 'KeyK', ctrlKey: true }));
    assert.equal(ctrlKNotHandled, false, 'metin alanında Ctrl+K işlenmeli');
    await waitFor(
      () => root.querySelector('[data-testid="command-palette"]'),
      'Ctrl+K komut paletini açmadı',
    );
    // Alt+N'den sonra gönderilen Ctrl+K işlendiyse önceki Alt+N de işlenmiş olurdu: diyalog hâlâ yok.
    assert.equal(dialog(), null, 'metin alanında Alt+N tetiklenmemeli');

    // Palet notları eşzamansız yükler
    await waitFor(
      () => /ESP32 Sera Sulama Prototipi/.test(
        root.querySelector('[data-testid="command-palette"]')?.textContent ?? '',
      ),
      'komut paletinde "ESP32 Sera Sulama Prototipi" listelenmedi',
    );
    const palette = root.querySelector('[data-testid="command-palette"]');

    // Komut paletinden nota tıklayınca Notlar & Fikirler sekmesi tembel yüklenir
    const noteCmd = palette.querySelector('[data-command-id="note-demo-note-sera-esp32"]');
    assert.ok(noteCmd, 'komut paletinde demo notu listelenmedi');
    noteCmd.click();
    await waitFor(() => root.querySelector('[data-testid="notes-view"]'), 'Notlar sekmesine geçilmedi');
    assert.equal(root.querySelector('[data-testid="command-palette"]'), null);

    assert.deepEqual(session.fetchCalls, [], 'hızlı yakalamada önizlemede ağ çağrısı olmamalı');
    assert.deepEqual(session.errors, [], `konsola hata yazıldı:\n${session.errors.join('\n')}`);
  } finally {
    await session.cleanup();
  }
});
