import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountPreview, waitFor } from './harness.mjs';

test('/onizleme?bolum=not-durumu Not durumu sekmesini mount eder ve İzlence görünümüne geçince haftaları gösterir', async () => {
  const session = await mountPreview('http://localhost/onizleme?bolum=not-durumu', '[data-testid="grades-view"]');
  try {
    const { root } = session;
    assert.equal(root.querySelector('[data-testid="error-boundary"]'), null, 'ErrorBoundary yedek ekranı göründü');
    assert.ok(root.querySelector('[data-testid="grades-view"]'), 'Not durumu sekmesi açılmadı');

    const switchGroup = root.querySelector('[data-testid="grades-switch"]');
    assert.ok(switchGroup, 'Notlar | İzlence anahtarı yok');
    const syllabusBtn = [...switchGroup.querySelectorAll('button')].find((b) => b.textContent.trim() === 'İzlence');
    assert.ok(syllabusBtn, 'İzlence düğmesi bulunamadı');
    syllabusBtn.click();

    await waitFor(() => root.querySelector('[data-testid="syllabus-weeks"]'), 'İzlence hafta listesi yüklenmedi');
    assert.ok(root.querySelector('[data-week="1"][data-status="asPlanned"]'), '1. hafta görünmedi');
    assert.ok(root.querySelector('[data-week="2"][data-status="different"]'), '2. hafta (farklı işlendi) görünmedi');
    assert.ok(root.querySelector('[data-week="3"][data-status="noClass"]'), '3. hafta (ders yok) görünmedi');
    assert.ok(root.querySelector('[data-week="4"][data-status="open"]'), '4. hafta (açık) görünmedi');
    assert.equal(root.querySelector('[data-testid="error-boundary"]'), null, 'İzlence geçişinde hata ekranı göründü');
    assert.deepEqual(session.fetchCalls, [], 'önizlemede ağ isteği olmamalı');
    assert.deepEqual(session.errors, []);
  } finally {
    await session.cleanup();
  }
});
