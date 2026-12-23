import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountPreview, waitFor } from './harness.mjs';

// Settings at phone width: sync card, four closed groups, Theme Studio on request, typed text kept.
test('/onizleme Hesap ve ayarlar (telefon): dört kapalı grup, Tema Stüdyosu istek üzerine, yazılan metin korunur', async () => {
  const session = await mountPreview('http://localhost/onizleme', '.nav-item', { width: 375 });
  try {
    const { root, win } = session;
    // The top bar status button opens Settings on phones too.
    root.querySelector('.sync-status').click();
    await waitFor(() => root.querySelector('.settings-phone'), 'Ayarlar telefon düzeninde açılmadı');

    const toggle = (id) => root.querySelector(`[data-settings-group="${id}"] .settings-group-toggle`);
    const expanded = (id) => toggle(id).getAttribute('aria-expanded') === 'true';
    const toggles = [...root.querySelectorAll('.settings-group-toggle')];
    assert.deepEqual(toggles.map((b) => b.getAttribute('aria-expanded')), ['false', 'false', 'false', 'false']);
    assert.ok(root.querySelector('.settings-phone > .card .settings-sync'), 'eşitleme durumu grup açmadan görünmeli');
    assert.equal(root.querySelector('.theme-control'), null);

    toggle('appearance').click();
    await waitFor(() => root.querySelector('.palette-control select'), 'tema denetimi görünmedi');
    assert.equal(root.querySelector('[data-testid="theme-studio"]'), null, 'Tema Stüdyosu kapalı başlamalı');

    toggle('studio').click();
    await waitFor(() => root.querySelector('[data-testid="studio-template-save"]'), 'Tema Stüdyosu açılmadı');
    root.querySelector('[data-testid="studio-template-save"]').click();
    const name = () => root.querySelector('[data-testid="studio-template-name"]');
    await waitFor(name, 'şablon adı alanı açılmadı');
    Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value').set.call(name(), 'Yarım ad');
    name().dispatchEvent(new win.Event('input', { bubbles: true }));

    toggle('appearance').click();
    await waitFor(() => !expanded('appearance'), 'Görünüm kapanmadı');
    assert.ok(name().closest('[hidden]'), 'kapalı grubun içeriği gizli olmalı');
    toggle('appearance').click();
    await waitFor(() => expanded('appearance'), 'Görünüm yeniden açılmadı');
    assert.equal(name().value, 'Yarım ad');
    assert.equal(name().closest('[hidden]'), null);

    toggle('connections').click();
    await waitFor(() => root.querySelector('[data-testid="desktop-quick-note-settings"]'), 'Bağlantılar kartları gelmedi');
    toggle('notifications').click();
    await waitFor(() => root.querySelector('[data-testid="push-settings-card"]'), 'bildirim kartı gelmedi');

    assert.equal(root.querySelector('[data-testid="error-boundary"]'), null);
    assert.deepEqual(session.fetchCalls, [], 'önizlemede ağ çağrısı yapılmamalı');
    assert.deepEqual(session.errors, [], `konsola hata yazıldı:\n${session.errors.join('\n')}`);
  } finally {
    await session.cleanup();
  }
});
