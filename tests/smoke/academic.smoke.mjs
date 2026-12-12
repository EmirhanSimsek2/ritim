import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountPreview, waitFor } from './harness.mjs';

test('/onizleme?bolum=akademik Akademik durum sekmesini mount eder: müfredatı yükle, tablo ve ön koşul kilidi görünür', async () => {
  const session = await mountPreview('http://localhost/onizleme?bolum=akademik', '[data-testid="academic-view"]');
  try {
    const { root } = session;
    assert.equal(root.querySelector('[data-testid="error-boundary"]'), null, 'ErrorBoundary yedek ekranı göründü');
    assert.ok(root.querySelector('[data-testid="academic-view"]'), 'Akademik durum sekmesi açılmadı');
    const seed = [...root.querySelectorAll('button')].find((b) => b.textContent.includes('Müfredatı yükle'));
    assert.ok(seed, '"Müfredatı yükle" düğmesi yok');
    seed.click();
    await waitFor(() => root.querySelector('[data-testid="academic-curriculum"]'), 'müfredat tablosu görünmedi');
    assert.ok(root.querySelector('tr[data-course="EE101"]'), 'EE101 satırı yok');
    assert.ok(root.querySelector('tr[data-course="EE222"][data-locked="1"]'), 'EE222 ön koşul kilidi görünmedi');
    assert.equal(root.textContent.includes('PREP'), false, 'hazırlık dersi listelenmemeli');
    assert.deepEqual(session.fetchCalls, [], 'önizlemede ağ isteği olmamalı');
    assert.deepEqual(session.errors, []);
  } finally {
    await session.cleanup();
  }
});
