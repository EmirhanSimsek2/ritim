import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountPreview, waitFor } from './harness.mjs';

// Notes at phone width: no space strip, the priority filter behind one button, active filter removable.
test('/onizleme Notlar (telefon): şerit yok, Filtrele kapalı açılır, öncelik süzer ve rozetle kaldırılır', async () => {
  const session = await mountPreview('http://localhost/onizleme?bolum=notlar', '.note-card', { width: 375 });
  try {
    const { root, win } = session;
    const get = (id) => root.querySelector(`[data-testid="${id}"]`);
    const cards = () => root.querySelectorAll('.note-card').length;

    assert.ok(root.querySelector('.nav-item[aria-label="Notlar & Fikirler"]'), 'Notlar sekmesi alt çubukta olmalı');
    assert.ok(root.querySelector('.notes-phone'), 'telefon düzeni açılmadı');
    assert.equal(get('space-rail'), null, 'alan şeridi telefonda olmamalı');
    assert.ok(get('space-filter-trigger'), 'alan seçici görünmüyor');
    const toggle = () => get('notes-filter-toggle');
    const panel = () => get('notes-filter-panel');
    assert.equal(toggle().getAttribute('aria-expanded'), 'false');
    assert.equal(toggle().getAttribute('aria-controls'), panel().id);
    assert.ok(panel().hasAttribute('hidden'), 'filtre kapalı başlamalı');
    const before = cards();

    toggle().click();
    await waitFor(() => !panel().hasAttribute('hidden') && toggle().getAttribute('aria-expanded') === 'true', 'filtre açılmadı');
    const select = get('priority-filter');
    select.value = 'high';
    select.dispatchEvent(new win.Event('change', { bubbles: true }));
    await waitFor(() => cards() > 0 && cards() < before, 'öncelik listeyi süzmedi');
    assert.match(toggle().textContent, /^Filtrele\s*1$/);
    assert.equal(toggle().getAttribute('aria-label'), 'Filtrele, 1 etkin filtre');

    toggle().click();
    await waitFor(() => panel().hasAttribute('hidden'), 'filtre kapanmadı');
    get('active-priority-filter').click();
    await waitFor(() => cards() === before && !get('active-priority-filter'), 'filtre kaldırılınca notlar geri gelmedi');
    assert.equal(toggle().textContent, 'Filtrele');

    assert.deepEqual(session.fetchCalls, [], 'önizlemede ağ çağrısı yapılmamalı');
    assert.deepEqual(session.errors, [], `konsola hata yazıldı:\n${session.errors.join('\n')}`);
  } finally {
    await session.cleanup();
  }
});
