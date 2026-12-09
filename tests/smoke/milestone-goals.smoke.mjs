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

// v3.1 Paket 3: Hedeflerim sekmesinde Çıktı & Görev Hedefleri mount olur, bu ay için çıktı kaydedilince hedef tutar.
test('/onizleme?bolum=hedefler Çıktı hedefi: örnek hedef görünür, çıktı kaydı ilerlemeyi 1/1 yapar', async () => {
  const session = await mountPreview('http://localhost/onizleme?bolum=hedefler', '[data-testid="milestone-goals"]');
  try {
    const { root } = session;
    assert.equal(root.querySelector('[data-testid="error-boundary"]'), null, 'ErrorBoundary yedek ekranı göründü');
    const card = () => root.querySelector('[data-milestone="demo-milestone-pcb"]');
    assert.ok(card(), 'Örnek çıktı hedefi görünmedi');
    assert.equal(card().getAttribute('data-met'), '0');
    assert.match(card().querySelector('[data-testid="milestone-progress"]').textContent ?? '', /0 \/ 1 ürün/);
    assert.ok(card().querySelector('.milestone-history li[data-state="met"]'), 'Geçen ayın tutan dönemi şeritte yok');

    [...card().querySelectorAll('button')].find((b) => /Çıktı kaydet/.test(b.textContent ?? '')).click();
    await waitFor(() => card()?.querySelector('[data-testid="milestone-log-form"]'), 'Çıktı kayıt formu açılmadı');
    card().querySelector('[data-testid="milestone-log-form"] button[type="submit"]').click();
    await waitFor(() => card()?.getAttribute('data-met') === '1', 'Çıktı kaydı hedefi tutturmadı');
    assert.match(card().querySelector('[data-testid="milestone-progress"]').textContent ?? '', /1 \/ 1 ürün/);

    assert.deepEqual(session.fetchCalls, [], 'önizlemede ağ çağrısı yapılmamalı');
    assert.deepEqual(session.errors, [], `konsola hata yazıldı:\n${session.errors.join('\n')}`);
  } finally {
    await session.cleanup();
  }
});
