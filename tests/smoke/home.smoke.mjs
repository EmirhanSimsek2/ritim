import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountPreview, TABS } from './harness.mjs';

test('/onizleme gerçekten mount olur', async () => {
  const session = await mountPreview(
    'http://localhost/onizleme', '.nav-item');
  try {
    assert.ok(session.root.children.length > 0, 'kök boş: uygulama mount olmadı');
    assert.equal(
      session.root.querySelector('[data-testid="error-boundary"]'),
      null,
      'ErrorBoundary yedek ekranı göründü',
    );
    const labels = [...session.root.querySelectorAll('.nav-item')].map((el) =>
      el.getAttribute('aria-label'),
    );
    for (const tab of TABS) assert.ok(labels.includes(tab), `sekme görünmüyor: ${tab}`);
    // Sıra da sözleşmedir (ör. Notlar → Envanter → Projeler → Ayarlar); TABS bu sırayla yazılır.
    assert.deepEqual(labels.filter((label) => TABS.includes(label)), TABS, 'gezinme sırası değişti');
    assert.ok(!labels.includes('Alışkanlıklar'), 'Alışkanlıklar varsayılan olarak menüde gizli olmalı');
    assert.deepEqual(session.fetchCalls, [], 'önizlemede ağ çağrısı yapılmamalı');
    assert.deepEqual(session.errors, [], `konsola hata yazıldı:\n${session.errors.join('\n')}`);
  } finally {
    await session.cleanup();
  }
});
