import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountPreview } from './harness.mjs';

test('/onizleme?hizli=not hızlı yakalamayı açar, URL parametresini siler ve Gelen Kutusu’na kaydeder', async () => {
  const session = await mountPreview(
    'http://localhost/onizleme?hizli=not',
    '[data-testid="quick-capture-dialog"]',
  );
  try {
    const { win, root } = session;
    const dialog = root.querySelector('[data-testid="quick-capture-dialog"][data-mode="note"]');
    assert.ok(dialog, '?hizli=not hızlı not diyaloğunu açmadı');
    assert.equal(win.location.search, '', '?hizli= parametresi history.replaceState ile silinmeli');

    const textarea = dialog.querySelector('textarea');
    assert.ok(textarea, 'hızlı not metin alanı bulunamadı');
    const setter = Object.getOwnPropertyDescriptor(win.HTMLTextAreaElement.prototype, 'value').set;
    setter.call(textarea, 'Hızlı osiloskop probu kontrolü #ölçüm');
    textarea.dispatchEvent(new win.Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 50));

    assert.match(dialog.textContent ?? '', /#ölçüm/, '#etiket önizlemesi görünmedi');

    textarea.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(
      root.querySelector('[data-testid="quick-capture-dialog"]'),
      null,
      'Enter kaydettikten sonra diyalog kapanmadı',
    );

    // Notlar & Fikirler sekmesi tembel yüklenir ve yeni not Gelen Kutusu'nda görünür
    root.querySelector('.nav-item[aria-label="Notlar & Fikirler"]').click();
    const deadline = Date.now() + 3000;
    while (
      Date.now() < deadline &&
      !(root.textContent ?? '').includes('Hızlı osiloskop probu kontrolü')
    ) {
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.match(
      root.textContent ?? '',
      /Hızlı osiloskop probu kontrolü/,
      'hızlı not Gelen Kutusu’nda görünmedi',
    );

    assert.deepEqual(session.fetchCalls, [], 'önizlemede ağ çağrısı yapılmamalı');
    assert.deepEqual(session.errors, [], `konsola hata yazıldı:\n${session.errors.join('\n')}`);
  } finally {
    await session.cleanup();
  }
});
