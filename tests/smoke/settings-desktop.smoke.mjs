import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountPreview, waitFor } from './harness.mjs';

// §10: Hesap ve ayarlar sekmesindeki Masaüstü Kıvılcım kartı derlenmiş uygulamada mount olur.
test('/onizleme Hesap ve ayarlar: Masaüstü Kıvılcım kartı görünür, önizlemede ağ çağrısı yapmaz', async () => {
  const session = await mountPreview('http://localhost/onizleme', '.nav-item');
  try {
    const { root } = session;
    root.querySelector('.nav-item[aria-label="Hesap ve ayarlar"]').click();
    await waitFor(() => root.querySelector('.settings-wide'), 'Ayarlar masaüstü düzeninde açılmadı');
    const toggle = (id) => root.querySelector(`[data-settings-group="${id}"] .settings-group-toggle`);
    assert.equal(toggle('appearance').getAttribute('aria-expanded'), 'true');
    assert.equal(toggle('connections').getAttribute('aria-expanded'), 'false');
    toggle('connections').click();
    const findCard = () => root.querySelector('[data-testid="desktop-quick-note-settings"]');
    await waitFor(findCard, 'Masaüstü Kıvılcım kartı mount olmadı');
    const card = findCard();
    assert.match(card.textContent ?? '', /Masaüstü Kıvılcım/);
    assert.match(card.textContent ?? '', /önizlemede kapalıdır/);
    assert.equal(root.querySelector('[data-testid="error-boundary"]'), null, 'ErrorBoundary yedek ekranı göründü');
    assert.deepEqual(session.fetchCalls, [], 'önizlemede /api/devices çağrılmamalı');
    assert.deepEqual(session.errors, [], `konsola hata yazıldı:\n${session.errors.join('\n')}`);
  } finally {
    await session.cleanup();
  }
});
