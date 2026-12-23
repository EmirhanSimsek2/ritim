import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountPreview, waitFor } from './harness.mjs';

// The daily tabs at 1280px, on the sample day plan: split planner, two-column My day, Focus with today's plan.
test('/onizleme günlük sekmeler (1280 px): plan yan yana, Günüm iki sütun, Odaklan plandan başlatır', async () => {
  const session = await mountPreview('http://localhost/onizleme?bolum=gun-plani', '.plan-split', { width: 1280 });
  try {
    const { root } = session;
    const go = (tab) => root.querySelector(`.nav-item[aria-label="${tab}"]`).click();

    await waitFor(() => root.querySelector('.plan-split > .timeline-card'), 'saat çizelgesi gündemin yanında değil');
    assert.ok(root.querySelector('.plan-split .plan-agenda'), 'gündem görünmeli');
    assert.equal(root.querySelector('.plan-view-controls'), null, 'görünüm seçici gereksiz');

    go('Günüm');
    await waitFor(() => root.querySelector('.today-column [data-testid="sleep-night"]'), 'uyku kartı sağ sütunda değil');
    const [left, right] = root.querySelectorAll('.today-column');
    for (const name of ['.daily-records', '.week-chart', '.learnings-card']) assert.ok(left.querySelector(name), `solda ${name} yok`);
    for (const name of ['.checkin-card', '.sleep-night', '.horizon-card', '.active-projects-card'])
      assert.ok(right.querySelector(name), `sağda ${name} yok`);
    assert.equal(root.querySelector('.reading-card'), null, 'okumanın tek girişi kutu olmalı');
    assert.equal(root.querySelectorAll('.checkin-card button').length, 1, 'günlüğün tek düğmesi olmalı');
    assert.equal(root.querySelector('.stat-card.blue').tagName, 'ARTICLE');
    root.querySelector('button.stat-card.peach').click();
    await waitFor(() => /Kitap okuma/.test(root.querySelector('#modal-title')?.textContent ?? ''), 'okuma formu açılmadı');
    root.querySelector('.modal [aria-label="Pencereyi kapat"]').click();
    await waitFor(() => !root.querySelector('.modal'), 'form kapanmadı');

    go('Odaklan');
    await waitFor(() => root.querySelector('.planned-today li'), 'bugünün planı görünmedi');
    assert.equal(root.querySelector('.focus-details').open, false, '"Ayrıntı ekle" kapalı başlamalı');
    assert.ok(root.querySelector('.focus-details [name="topic"]'), 'alanlar formda kalmalı');
    const waiting = root.querySelector('.planned-today [data-state="waiting"]');
    const id = waiting.dataset.planId;
    waiting.querySelector('button').click();
    await waitFor(
      () => root.querySelector('.timer-controls') && root.querySelector(`.planned-today [data-plan-id="${id}"]`)?.dataset.state === 'running',
      'plandaki iş başlamadı',
    );

    assert.equal(root.querySelector('[data-testid="error-boundary"]'), null, 'ErrorBoundary yedek ekranı göründü');
    assert.deepEqual(session.fetchCalls, [], 'önizlemede ağ çağrısı yapılmamalı');
    assert.deepEqual(session.errors, [], `konsola hata yazıldı:\n${session.errors.join('\n')}`);
  } finally {
    await session.cleanup();
  }
});
