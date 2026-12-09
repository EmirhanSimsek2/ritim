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

// v3.1 Paket 2: üst çubuktaki zil Bildirim Merkezi panelini (tembel parça) açar; "gizle" zili kaldırır.
test('/onizleme Bildirim Merkezi: zil paneli açar, Esc kapatır, bölüm gizlenince zil kaybolur', async () => {
  const session = await mountPreview('http://localhost/onizleme', '[data-testid="notif-bell"]');
  try {
    const { root, win } = session;
    const bell = () => root.querySelector('[data-testid="notif-bell"]');
    assert.equal(bell().getAttribute('aria-expanded'), 'false');
    bell().click();
    await waitFor(() => root.ownerDocument.querySelector('[data-testid="notification-center"]'), 'Panel açılmadı');
    const panel = root.ownerDocument.querySelector('[data-testid="notification-center"]');
    assert.match(panel.textContent ?? '', /Bildirimler/);
    assert.equal(bell().getAttribute('aria-expanded'), 'true');
    // Odak tuzağı (useDialogTrap) açılışta paneldeki ilk öğeye odaklanır; Esc dinleyicisi o zaman bağlıdır.
    // Yük altında panel DOM'a dinleyiciden önce gelebildiği için Esc'ten önce odağın panele geçmesi beklenir.
    await waitFor(() => panel.contains(root.ownerDocument.activeElement), 'Panel odağı almadı');

    panel.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await waitFor(() => !root.ownerDocument.querySelector('[data-testid="notification-center"]'), 'Esc paneli kapatmadı');

    bell().click();
    await waitFor(() => root.ownerDocument.querySelector('[data-testid="notif-hide-section"]'), 'Panel yeniden açılmadı');
    root.ownerDocument.querySelector('[data-testid="notif-hide-section"]').click();
    await waitFor(() => !bell(), 'Bölüm gizlenince zil kaybolmadı');
    await waitFor(() => (root.textContent ?? '').includes('Ayarlar › Görünüm'), 'Geri açma bilgisi gösterilmedi');

    assert.equal(root.querySelector('[data-testid="error-boundary"]'), null, 'ErrorBoundary yedek ekranı göründü');
    assert.deepEqual(session.fetchCalls, [], 'önizlemede ağ çağrısı yapılmamalı');
    assert.deepEqual(session.errors, [], `konsola hata yazıldı:\n${session.errors.join('\n')}`);
  } finally {
    await session.cleanup();
  }
});
