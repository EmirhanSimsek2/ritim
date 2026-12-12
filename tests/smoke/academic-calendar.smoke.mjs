import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountPreview, waitFor } from './harness.mjs';

test('/onizleme?bolum=dersler akademik takvim kartını gösterir: AGÜ takvimini yükle, dönem önerileri açılır', async () => {
  const session = await mountPreview('http://localhost/onizleme?bolum=dersler', '[data-testid="academic-calendar"]');
  try {
    const { root } = session;
    assert.equal(root.querySelector('[data-testid="error-boundary"]'), null, 'ErrorBoundary yedek ekranı göründü');
    const button = (text) => [...root.querySelectorAll('button')].find((b) => b.textContent.includes(text));
    assert.ok(button('AGÜ 2026–27 takvimini yükle'), 'takvim yükleme düğmesi yok');
    button('AGÜ 2026–27 takvimini yükle').click();
    await waitFor(() => root.querySelector('.calendar-events li'), 'takvim etkinlikleri görünmedi');
    await waitFor(() => button('Dönemleri takvimden ayarla'), 'dönem ayarlama düğmesi görünmedi');
    button('Dönemleri takvimden ayarla').click();
    await waitFor(() => root.querySelector('[data-testid="calendar-term-proposals"]'), 'dönem önerileri açılmadı');
    assert.match(root.querySelector('[data-testid="calendar-term-proposals"]').textContent, /14 ders haftası/);
    assert.deepEqual(session.errors, []);
  } finally {
    await session.cleanup();
  }
});
