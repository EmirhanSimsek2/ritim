import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountPreview, waitFor } from './harness.mjs';

// My day at phone width: short order, "More" closed, newest three entries, running timer first.
test('/onizleme Günüm (telefon): Daha fazla kapalı açılır, kayıtlar daraltılır, sayaç şeridi en üstte', async () => {
  const session = await mountPreview('http://localhost/onizleme', '.today-phone', { width: 375 });
  try {
    const { root, win } = session;
    const button = (text, scope = root) =>
      [...scope.querySelectorAll('button')].find((b) => (b.textContent ?? '').trim() === text);
    const rows = () => root.querySelectorAll('.entry-row').length;

    assert.equal(root.querySelector('.week-chart'), null, 'hafta grafiği telefonda olmamalı');
    assert.ok(root.querySelectorAll('.horizon-card .exam').length <= 3, 'ufuk kartı en fazla 3 satır olmalı');
    assert.ok(root.querySelector('.horizon-card .card-link'), 'Takvimi aç kalmalı');

    const more = root.querySelector('[data-testid="today-more"]');
    assert.equal(more.open, false, '"Daha fazla" kapalı başlamalı');
    assert.ok(more.querySelector('.reading-card') && more.querySelector('.learnings-card'));
    assert.equal(root.querySelectorAll('.reading-card').length, 1, 'kart iki kez mount edilmemeli');
    more.querySelector('summary').click();
    await waitFor(() => more.open, '"Daha fazla" açılmadı');

    // Add entries through the real form until the list has to collapse.
    const before = rows();
    assert.equal(before, 0, 'önizlemede bugünün kaydı olmamalı');
    for (let n = 1; n <= 4; n++) {
      await waitFor(() => button('Kayıt ekle') && !button('Kayıt ekle').disabled, 'Kayıt ekle hazır değil');
      button('Kayıt ekle').click();
      await waitFor(() => root.querySelector('.modal form [name="minutes"]'), 'kayıt formu açılmadı');
      const form = root.querySelector('.modal form');
      form.querySelector('[name="minutes"]').value = '20';
      form.querySelector('[name="topic"]').value = `Konu ${n}`;
      form.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
      await waitFor(() => !root.querySelector('.modal') && rows() === Math.min(n, 3), `${n}. kayıt eklenmedi`);
    }
    const list = () => root.querySelector('.entry-list').textContent;
    assert.match(list(), /Konu 4/, 'en yeni kayıt görünmeli');
    assert.doesNotMatch(list(), /Konu 1/, 'en eski kayıt gizli olmalı');
    const toggle = () => root.querySelector('.entry-list-toggle');
    assert.equal(toggle().textContent, 'Tümünü gör (4)');
    assert.equal(toggle().getAttribute('aria-expanded'), 'false');
    toggle().click();
    await waitFor(() => rows() === 4 && toggle().getAttribute('aria-expanded') === 'true', 'tüm kayıtlar açılmadı');

    // Changing the day resets the list.
    root.querySelector('[aria-label="Önceki gün"]').click();
    await waitFor(() => button('Bugün'), 'önceki güne geçilmedi');
    button('Bugün').click();
    await waitFor(() => rows() === 3 && toggle()?.getAttribute('aria-expanded') === 'false', 'gün değişince liste daralmadı');

    // Start a timer, come back: the strip is the first thing in My day.
    root.querySelector('.nav-item[aria-label="Odaklan"]').click();
    await waitFor(() => root.querySelector('.start-button'), 'Odaklan açılmadı');
    root.querySelector('.start-button').closest('form').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
    await waitFor(() => root.querySelector('.timer-controls'), 'sayaç başlamadı');
    root.querySelector('.nav-item[aria-label="Günüm"]').click();
    await waitFor(() => root.querySelector('.today-phone'), 'Günüm açılmadı');
    assert.ok(root.querySelector('.today-phone').firstElementChild.classList.contains('focus-strip'), 'sayaç şeridi ilk sırada olmalı');

    assert.deepEqual(session.fetchCalls, [], 'önizlemede ağ çağrısı yapılmamalı');
    assert.deepEqual(session.errors, [], `konsola hata yazıldı:\n${session.errors.join('\n')}`);
  } finally {
    await session.cleanup();
  }
});
