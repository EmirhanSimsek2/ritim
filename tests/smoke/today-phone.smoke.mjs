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
    assert.ok(more.querySelector('.learnings-card'));
    assert.equal(root.querySelector('.reading-card'), null, 'okuma kartı telefonda olmamalı');
    more.querySelector('summary').click();
    await waitFor(() => more.open, '"Daha fazla" açılmadı');

    // Boxes and check-in rows open their form; the forms close without saving.
    const stat = (label) => [...root.querySelectorAll('.stat-card')].find((c) => c.querySelector('.stat-label').textContent === label);
    const opensForm = async (target, title) => {
      target.click();
      await waitFor(() => title.test(root.querySelector('#modal-title')?.textContent ?? ''), `${title} açılmadı`);
      root.querySelector('.modal [aria-label="Pencereyi kapat"]').click();
      await waitFor(() => !root.querySelector('.modal'), 'form kapanmadı');
    };
    assert.match(stat('Kitap okuma').textContent, /Örnek kitap/);
    await opensForm(stat('Kitap okuma'), /Kitap okuma/);
    assert.equal(root.querySelectorAll('button.checkin-row').length, 2);
    for (const row of root.querySelectorAll('button.checkin-row')) await opensForm(row, /Günlüğün/);

    // Sleep box: open until today's night is rated; rating keeps the card open.
    const sleepBox = () => stat('Uyku');
    const night = () => root.querySelector('[data-testid="sleep-night"]');
    await waitFor(night, 'uyku kartı açık başlamalı');
    assert.equal(sleepBox().getAttribute('aria-expanded'), 'true');
    assert.ok(root.querySelector(`[id="${sleepBox().getAttribute('aria-controls')}"]`).contains(night()));
    button('İyi', night()).click();
    await waitFor(() => button('İyi', night())?.getAttribute('aria-pressed') === 'true', 'değerlendirme kaydedilmedi');
    button('Uykuya dalmakta zorlandım', night()).click();
    await waitFor(() => button('Uykuya dalmakta zorlandım', night())?.getAttribute('aria-pressed') === 'true', 'kart açık kalmalı');
    sleepBox().click();
    await waitFor(() => !night() && sleepBox().getAttribute('aria-expanded') === 'false', 'uyku kartı kapanmadı');
    sleepBox().click();
    await waitFor(night, 'uyku kartı yeniden açılmadı');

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

    // A tap on a row opens its edit form; deleting there asks first and can be undone.
    const originalConfirm = globalThis.confirm;
    let answer = false;
    globalThis.confirm = () => answer;
    try {
      const row = () => [...root.querySelectorAll('button.entry-row')].find((r) => /Konu 2/.test(r.textContent));
      row().click();
      await waitFor(() => root.querySelector('.modal form [name="topic"]')?.value === 'Konu 2', 'satır düzenleme formunu açmadı');
      button('Sil', root.querySelector('.modal')).click();
      assert.ok(root.querySelector('.modal'), 'vazgeçince form açık kalmalı');
      assert.equal(rows(), 4);
      answer = true;
      button('Sil', root.querySelector('.modal')).click();
      await waitFor(() => !root.querySelector('.modal') && rows() === 3 && !row(), 'kayıt silinmedi');
      await waitFor(() => button('Geri al'), 'geri alma bildirimi yok');
      button('Geri al').click();
      await waitFor(() => rows() === 4 && row(), 'kayıt geri gelmedi');
    } finally {
      globalThis.confirm = originalConfirm;
    }

    // Changing the day resets the list, and a rated night starts closed.
    root.querySelector('[aria-label="Önceki gün"]').click();
    await waitFor(() => button('Bugün'), 'önceki güne geçilmedi');
    button('Bugün').click();
    await waitFor(() => rows() === 3 && toggle()?.getAttribute('aria-expanded') === 'false', 'gün değişince liste daralmadı');
    assert.equal(sleepBox().getAttribute('aria-expanded'), 'false', 'değerlendirilmiş gecenin kartı kapalı başlamalı');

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
