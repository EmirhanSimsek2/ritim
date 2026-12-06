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

test('/onizleme?bolum=projeler Projeler sekmesini mount eder: proje aç, envanterden aktar, parça ekle, iade et', async () => {
  const session = await mountPreview('http://localhost/onizleme?bolum=projeler', '[data-testid="projects-view"]');
  try {
    const { win, root } = session;
    const setInput = (input, value) => {
      Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value').set.call(input, value);
      input.dispatchEvent(new win.Event('input', { bubbles: true }));
    };
    assert.equal(root.querySelector('[data-testid="error-boundary"]'), null, 'ErrorBoundary yedek ekranı göründü');
    const navItem = root.querySelector('.nav-item[aria-label="Projeler"]');
    assert.ok(navItem, 'Projeler gezinme öğesi yok');
    assert.equal(navItem.getAttribute('aria-current'), 'page');

    // Örnek projeyi aç: envanter yüklenince durumlar görünür.
    root.querySelector('[data-project-id="demo-project-sera"]').click();
    await waitFor(() => root.querySelector('[data-part-id="demo-part-2"][data-part-status="available"]'), 'envanter eşleşmesi görünmedi');
    assert.ok(root.querySelector('[data-part-id="demo-part-1"][data-part-status="ready"]'));
    assert.ok(root.querySelector('[data-part-id="demo-part-5"][data-part-status="missing"]'));

    // Tek dokunuşla aktar: parça hazır olur.
    root.querySelector('[data-transfer="demo-part-2"]').click();
    await waitFor(() => root.querySelector('[data-part-id="demo-part-2"][data-part-status="ready"]'), 'aktarım parçayı hazır yapmadı');

    // Envanterde olan parça yazınca öneri, olmayan için "Envanterde yok".
    const input = root.querySelector('.projects-part-input');
    setInput(input, 'dht');
    await waitFor(() => root.querySelector('.projects-suggestion'), 'envanter önerisi görünmedi');
    root.querySelector('.projects-suggestion').click();
    await waitFor(() => root.querySelector('.projects-hint.is-linked'), 'öneri seçilince eşleşme gösterilmedi');
    root.querySelector('.projects-add-part').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
    await waitFor(() => root.querySelectorAll('.projects-part').length === 6, 'parça eklenmedi');
    setInput(root.querySelector('.projects-part-input'), 'kuantum akı kondansatörü');
    await waitFor(() => root.querySelector('[data-testid="project-not-in-inventory"]'), '"Envanterde yok" ipucu görünmedi');

    // "Aldım": envanterde olmayan parça envantere eklenir ve projeye aktarılır.
    assert.ok(root.querySelector('[data-testid="project-buy-all"]'), '"Hepsini aldım" görünmeli');
    root.querySelector('[data-buy="demo-part-5"]').click();
    await waitFor(() => root.querySelector('[data-part-id="demo-part-5"][data-part-status="ready"]'), '"Aldım" parçayı hazır yapmadı');
    assert.equal(root.querySelector('[data-buy="demo-part-5"]'), null, 'hazır parçada "Aldım" kalmamalı');

    // İade: hazır parça yeniden aktarılabilir olur.
    root.querySelector('[data-part-id="demo-part-2"] button[aria-label^="“Kapasitif"]')?.click();
    await waitFor(
      () => root.querySelector('[data-part-id="demo-part-2"]')?.getAttribute('data-part-status') !== 'ready',
      'iade parçayı envantere döndürmedi',
    );

    assert.deepEqual(session.fetchCalls, [], 'önizlemede ağ çağrısı yapılmamalı');
    assert.deepEqual(session.errors, [], `konsola hata yazıldı:\n${session.errors.join('\n')}`);
  } finally {
    await session.cleanup();
  }
});
