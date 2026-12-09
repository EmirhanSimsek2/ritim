import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountPreview } from './harness.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(check, message, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (check()) return;
    await sleep(25);
  }
  assert.fail(message);
}

test('/onizleme Günüm Odak projeleri kartı: adım tamamla, bugünkü plana ekle ve Projeler odak görünümüne geç', async () => {
  const session = await mountPreview('http://localhost/onizleme', '[data-testid="active-projects-card"]');
  try {
    const { root } = session;
    assert.equal(root.querySelector('[data-testid="error-boundary"]'), null, 'ErrorBoundary yedek ekranı göründü');

    const card = root.querySelector('[data-testid="active-projects-card"]');
    assert.ok(card, 'Odak projeleri kartı görünmedi');
    assert.ok(card.querySelector('[data-active-project="demo-project-sera"]'));
    assert.ok(card.querySelector('[data-active-project="demo-project-term"]'));

    // Günüm kartından sıradaki adımı tek tıkla tamamla → bir sonraki adım öne gelmeli.
    card.querySelector('[data-complete-step="demo-step-2"]').click();
    await waitFor(
      () => root.querySelector('[data-complete-step="demo-step-3"]'),
      'Adım tamamlanınca sıradaki adım ilerlemedi',
    );

    // Bugünkü plana ekle kısayolu hatasız çalışır.
    root.querySelector('[data-plan-project="demo-project-term"]').click();
    await waitFor(
      () => (root.textContent ?? '').includes('bugünkü Gün Planına eklendi'),
      'Gün Planına ekleme bildirimi görünmedi',
    );

    // Proje adına tıklayınca Projeler sekmesi o projeyle açılır.
    root.querySelector('[data-active-project="demo-project-sera"] .active-projects-name').click();
    await waitFor(
      () => root.querySelector('[data-testid="projects-focus-bar"]'),
      'Projeler odak çubuğu açılmadı',
    );
    assert.ok(root.querySelector('[data-testid="project-steps-section"]'), 'Adımlar bölümü görünmedi');
    assert.deepEqual(session.fetchCalls, [], 'önizlemede ağ çağrısı yapılmamalı');
    assert.deepEqual(session.errors, [], `konsola hata yazıldı:\n${session.errors.join('\n')}`);
  } finally {
    await session.cleanup();
  }
});
