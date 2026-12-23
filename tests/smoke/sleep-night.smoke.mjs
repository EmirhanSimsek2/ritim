import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountPreview, waitFor } from './harness.mjs';

test('/onizleme Günüm: uyku kartı tek dokunuşla değerlendirme alır ve geri alınır', async () => {
  const session = await mountPreview('http://localhost/onizleme', '[data-testid="sleep-night"]');
  try {
    const { root } = session;
    const button = (text) => [...root.querySelectorAll('.sleep-night-feel button')].find((b) => b.textContent === text);
    const pressed = (text) => button(text).getAttribute('aria-pressed') === 'true';
    await waitFor(() => button('Kötü'), 'değerlendirme düğmeleri yok');
    // Toggles: click exactly once, then wait.
    const tap = async (text, on) => {
      await waitFor(() => !button(text).disabled, 'kayıt bitmedi');
      button(text).click();
      await waitFor(() => pressed(text) === on, `${text}: beklenen durum ${on}`);
    };
    await tap('Kötü', true);
    await tap('Uykuya dalmakta zorlandım', true);
    assert.ok(pressed('Kötü'), 'işaret, değerlendirmeyi silmemeli');
    await tap('Kötü', false);
    assert.ok(pressed('Uykuya dalmakta zorlandım'), 'değerlendirmeyi geri almak işareti silmemeli');
    assert.deepEqual(session.errors, [], `konsola hata yazıldı:\n${session.errors.join('\n')}`);
  } finally {
    await session.cleanup();
  }
});
