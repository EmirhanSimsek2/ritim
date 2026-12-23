import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountPreview, waitFor } from './harness.mjs';

test('/onizleme?bolum=projeler (geniş ekran): ilk aktif proje açık gelir, adımlar başlığın altında, form ve ayrıntılar kapalı', async () => {
  const session = await mountPreview('http://localhost/onizleme?bolum=projeler', '[data-testid="projects-view"]', { width: 1280 });
  try {
    const { root, win } = session;
    const $ = (selector) => root.querySelector(selector);
    const cards = () => root.querySelectorAll('[data-project-id]').length;

    await waitFor(() => $('.projects-title-input'), 'ilk aktif proje açılmadı');
    assert.equal($('.project-card.active').dataset.status, 'active');
    assert.equal($('.projects-title-input').tagName, 'TEXTAREA', 'uzun başlık satır atlamalı');
    assert.ok(!$('.projects-detail').contains(win.document.activeElement), 'odak projeye taşınmamalı');

    const parts = [...$('.projects-detail').children].map((el) => el.className);
    const steps = parts.indexOf('projects-steps-block');
    assert.equal(parts[steps - 1], 'projects-detail-head', 'adımlar başlığın hemen altında olmalı');
    assert.equal(parts[steps + 1], 'projects-more');
    assert.equal($('[data-testid="project-more-details"]').open, false);
    assert.ok($('[data-testid="project-more-details"] [data-testid="project-due-input"]'), 'kapalı alanlar da bağlı kalmalı');

    // Create form behind the button; the new project opens on the right.
    const before = cards();
    assert.equal($('.projects-new'), null, 'form kapalı başlamalı');
    $('[data-testid="project-new-toggle"]').click();
    await waitFor(() => $('.projects-new'), 'form açılmadı');
    const name = $('.projects-new input:not([type="checkbox"])');
    await waitFor(() => win.document.activeElement === name, 'odak ad alanına geçmedi');
    Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value').set.call(name, 'Masaüstü projesi');
    name.dispatchEvent(new win.Event('input', { bubbles: true }));
    await waitFor(() => !$('[data-testid="project-create-btn"]').disabled, 'Oluştur açılmadı');
    $('.projects-new').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
    await waitFor(() => $('.projects-title-input')?.value === 'Masaüstü projesi', 'yeni proje açılmadı');
    assert.equal($('.projects-new'), null, 'oluşturduktan sonra form kapanmalı');
    assert.equal(cards(), before + 1);

    // Kind filters behind one button.
    assert.equal($('[data-kind-filter]'), null);
    $('[data-testid="project-kind-toggle"]').click();
    await waitFor(() => $('[data-kind-filter="hardware"]'), 'tür süzgeci açılmadı');
    $('[data-kind-filter="hardware"]').click();
    await waitFor(() => cards() < before && !$('[data-kind-filter]'), 'tür süzgeci uygulanmadı');
    assert.equal($('.projects-title-input').value, 'Masaüstü projesi', 'süzgeç açık projeyi değiştirmemeli');

    assert.deepEqual(session.fetchCalls, [], 'önizlemede ağ çağrısı yapılmamalı');
    assert.deepEqual(session.errors, [], `konsola hata yazıldı:\n${session.errors.join('\n')}`);
  } finally {
    await session.cleanup();
  }
});
