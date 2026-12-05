import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountPreview } from './harness.mjs';

// §10: Hesap ve ayarlar sekmesindeki Masaüstü Hızlı Not kartı derlenmiş uygulamada mount olur.
test('/onizleme Hesap ve ayarlar: Masaüstü Hızlı Not kartı görünür, önizlemede ağ çağrısı yapmaz', async () => {
  const session = await mountPreview('http://localhost/onizleme', '.nav-item');
  try {
    const { root } = session;
    root.querySelector('.nav-item[aria-label="Hesap ve ayarlar"]').click();
    const deadline = Date.now() + 3000;
    let card = null;
    while (Date.now() < deadline && !(card = root.querySelector('[data-testid="desktop-quick-note-settings"]'))) {
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.ok(card, 'Masaüstü Hızlı Not kartı mount olmadı');
    assert.match(card.textContent ?? '', /Masaüstü Hızlı Not/);
    assert.match(card.textContent ?? '', /önizlemede kapalıdır/);
    assert.equal(root.querySelector('[data-testid="error-boundary"]'), null, 'ErrorBoundary yedek ekranı göründü');
    assert.deepEqual(session.fetchCalls, [], 'önizlemede /api/devices çağrılmamalı');
    assert.deepEqual(session.errors, [], `konsola hata yazıldı:\n${session.errors.join('\n')}`);
  } finally {
    await session.cleanup();
  }
});
