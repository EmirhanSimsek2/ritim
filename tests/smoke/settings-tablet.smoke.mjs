import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountPreview, waitFor } from './harness.mjs';

// Settings at 768px: sync card first, four groups, only Appearance open, Theme Studio on request.
test('/onizleme Hesap ve ayarlar (tablet): eşitleme kartı önce, yalnız Görünüm açık, Tema Stüdyosu kapalı', async () => {
  const session = await mountPreview('http://localhost/onizleme', '.nav-item', { width: 768 });
  try {
    const { root } = session;
    root.querySelector('.nav-item[aria-label="Hesap ve ayarlar"]').click();
    await waitFor(() => root.querySelector('.settings-wide'), 'Ayarlar geniş düzende açılmadı');
    assert.ok(root.querySelector('.settings-wide').firstElementChild.querySelector('.settings-sync'), 'eşitleme kartı önce gelmeli');

    const toggle = (id) => root.querySelector(`[data-settings-group="${id}"] .settings-group-toggle`);
    const open = ['appearance', 'studio', 'notifications', 'connections', 'data'].filter(
      (id) => toggle(id).getAttribute('aria-expanded') === 'true',
    );
    assert.deepEqual(open, ['appearance']);
    assert.ok(root.querySelector('.palette-control select'), 'tema denetimi görünmeli');
    assert.equal(root.querySelector('[data-testid="theme-studio"]'), null);

    toggle('studio').click();
    await waitFor(() => root.querySelector('[data-testid="studio-template-save"]'), 'Tema Stüdyosu açılmadı');
    toggle('connections').click();
    await waitFor(() => root.querySelector('[data-testid="desktop-quick-note-settings"]'), 'Bağlantılar kartları gelmedi');

    assert.equal(root.querySelector('[data-testid="error-boundary"]'), null);
    assert.deepEqual(session.fetchCalls, [], 'önizlemede ağ çağrısı yapılmamalı');
    assert.deepEqual(session.errors, [], `konsola hata yazıldı:\n${session.errors.join('\n')}`);
  } finally {
    await session.cleanup();
  }
});
