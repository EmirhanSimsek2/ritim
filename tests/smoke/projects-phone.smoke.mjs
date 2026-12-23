import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountPreview, waitFor } from './harness.mjs';

test('/onizleme Projeler (telefon): form kapalı başlar, proje oluşturulunca kapanır, tür süzgeci çalışır', async () => {
  const session = await mountPreview('http://localhost/onizleme', '.mobile-more', { width: 375 });
  try {
    const { root, win } = session;
    const $ = (selector) => root.querySelector(selector);
    const toggle = () => $('[data-testid="project-new-toggle"]');
    const kindToggle = () => $('[data-testid="project-kind-toggle"]');
    const cards = () => root.querySelectorAll('[data-project-id]').length;

    // Projects is behind "More" on phones.
    $('.mobile-more').click();
    await waitFor(() => $('.section-menu'), 'Diğer menüsü açılmadı');
    [...root.querySelectorAll('.section-menu button')].find((b) => b.textContent.includes('Projeler')).click();
    await waitFor(() => $('.projects-phone') && toggle(), 'Projeler telefon düzeniyle açılmadı');

    assert.equal($('.projects-new'), null, 'form kapalı başlamalı');
    assert.equal($('[data-kind-filter]'), null, 'tür süzgeci kapalı başlamalı');
    assert.equal(root.querySelectorAll('[data-view-tab]').length, 3, 'görünüm sekmeleri kalmalı');
    const before = cards();

    toggle().click();
    await waitFor(() => $('.projects-new'), 'form açılmadı');
    const name = $('.projects-new input:not([type="checkbox"])');
    await waitFor(() => win.document.activeElement === name, 'odak ad alanına geçmedi');
    Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value').set.call(name, 'Telefon projesi');
    name.dispatchEvent(new win.Event('input', { bubbles: true }));
    await waitFor(() => !$('[data-testid="project-create-btn"]').disabled, 'Oluştur açılmadı');
    $('.projects-new').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
    await waitFor(() => $('.projects-title-input')?.value === 'Telefon projesi', 'yeni projenin ayrıntısı açılmadı');

    $('.projects-back').click();
    await waitFor(() => $('.projects-workspace').getAttribute('data-mobile-pane') === 'list', 'listeye dönülmedi');
    assert.equal($('.projects-new'), null, 'oluşturduktan sonra form kapalı olmalı');
    assert.equal(cards(), before + 1);

    kindToggle().click();
    await waitFor(() => $('[data-kind-filter="hardware"]'), 'tür süzgeci açılmadı');
    $('[data-kind-filter="hardware"]').click();
    await waitFor(() => /Donanım/.test(kindToggle().textContent) && cards() < before, 'tür süzgeci uygulanmadı');
    assert.ok($('[data-project-id="demo-project-sera"]'), 'donanım projesi listede kalmalı');
    assert.equal($('[data-kind-filter]'), null, 'seçimden sonra süzgeç kapanmalı');

    assert.deepEqual(session.fetchCalls, [], 'önizlemede ağ çağrısı yapılmamalı');
    assert.deepEqual(session.errors, [], `konsola hata yazıldı:\n${session.errors.join('\n')}`);
  } finally {
    await session.cleanup();
  }
});
