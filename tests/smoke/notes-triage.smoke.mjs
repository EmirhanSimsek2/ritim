import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountPreview } from './harness.mjs';

// §11.3: Notlar → "Ayıkla" penceresi açılır, klavyeyle not Gelen Kutusu'ndan çıkar, bitti ekranı görünür.
test('/onizleme?bolum=notlar Gelen Kutusu ayıklama penceresini ağ çağrısız açar ve klavyeyle işler', async () => {
  const session = await mountPreview('http://localhost/onizleme?bolum=notlar', '.note-card');
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    const openBtn = session.root.querySelector('[data-testid="triage-open-btn"]');
    assert.ok(openBtn, 'Ayıkla düğmesi görünmüyor (önizlemede Gelen Kutusu notu var)');
    assert.match(openBtn.textContent ?? '', /Ayıkla\s*1/);
    openBtn.click();
    await wait(60);

    const dialog = session.root.querySelector('[data-testid="inbox-triage"]');
    assert.ok(dialog, 'ayıklama penceresi açılmadı');
    assert.match(dialog.textContent ?? '', /Güç kaynağı dalgalanma ölçümü/);
    assert.match(dialog.textContent ?? '', /1 \/ 1/);

    // K: notu Gelen Kutusu'ndan çıkar → sıra biter.
    const KeyboardEvent = dialog.ownerDocument.defaultView.KeyboardEvent;
    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', bubbles: true }));
    for (let i = 0; i < 20 && !session.root.querySelector('[data-testid="inbox-triage-done"]'); i++) {
      await wait(30);
    }
    assert.ok(session.root.querySelector('[data-testid="inbox-triage-done"]'), 'bitti ekranı görünmedi');
    assert.equal(
      session.root.querySelector('[data-section="inbox"] .notes-count')?.textContent,
      '0',
      'Gelen Kutusu sayacı düşmedi',
    );

    // Esc kapatır; Gelen Kutusu boşaldığı için Ayıkla düğmesi de kalkar.
    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await wait(60);
    assert.equal(session.root.querySelector('[data-testid="inbox-triage"]'), null, 'pencere kapanmadı');
    assert.equal(session.root.querySelector('[data-testid="triage-open-btn"]'), null);

    assert.equal(session.root.querySelector('[data-testid="error-boundary"]'), null);
    assert.deepEqual(session.fetchCalls, [], 'önizlemede ağ çağrısı yapılmamalı');
    assert.deepEqual(session.errors, [], `konsola hata yazıldı:\n${session.errors.join('\n')}`);
  } finally {
    await session.cleanup();
  }
});
