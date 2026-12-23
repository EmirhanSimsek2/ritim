import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountPreview, waitFor } from './harness.mjs';

// My day at 768px: two columns, and the phone's merged boxes instead of a separate night card.
test('/onizleme Günüm (768 px): iki sütun, uyku kutusu gece kartını açar, okuma kutusu formu açar', async () => {
  const session = await mountPreview('http://localhost/onizleme', '.today-wide', { width: 768 });
  try {
    const { root } = session;
    assert.equal(root.querySelector('.today-phone'), null);
    assert.equal(root.querySelectorAll('.today-column').length, 2);
    const [left, right] = root.querySelectorAll('.today-column');
    for (const name of ['.daily-records', '.week-chart', '.learnings-card']) assert.ok(left.querySelector(name), `solda ${name} yok`);
    for (const name of ['.checkin-card', '.horizon-card']) assert.ok(right.querySelector(name), `sağda ${name} yok`);
    assert.equal(root.querySelectorAll('.stats-grid > .stat-card').length, 4);

    const box = (color) => root.querySelector(`.stat-card.${color}`);
    const night = () => root.querySelector('[data-testid="sleep-night"]');
    await waitFor(night, 'uyku kartı açık başlamalı');
    assert.equal(right.contains(night()), false, 'gece kartı kutunun altında açılmalı');
    assert.ok(root.querySelector(`[id="${box('blue').getAttribute('aria-controls')}"]`).contains(night()));
    box('blue').click();
    await waitFor(() => !night() && box('blue').getAttribute('aria-expanded') === 'false', 'uyku kartı kapanmadı');

    assert.equal(root.querySelector('.reading-card'), null, 'okumanın tek girişi kutu olmalı');
    assert.match(box('peach').textContent, /Örnek kitap/);
    box('peach').click();
    await waitFor(() => /Kitap okuma/.test(root.querySelector('#modal-title')?.textContent ?? ''), 'okuma formu açılmadı');

    assert.equal(root.querySelector('[data-testid="error-boundary"]'), null, 'ErrorBoundary yedek ekranı göründü');
    assert.deepEqual(session.fetchCalls, [], 'önizlemede ağ çağrısı yapılmamalı');
    assert.deepEqual(session.errors, [], `konsola hata yazıldı:\n${session.errors.join('\n')}`);
  } finally {
    await session.cleanup();
  }
});
