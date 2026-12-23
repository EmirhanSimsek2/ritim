import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actUntil, mountPreview, waitFor } from './harness.mjs';

// Focus at phone width: details start closed, and their hidden fields are still read when the timer starts.
test('/onizleme Odaklan (telefon): Ayrıntı ekle kapalı açılır, dokunmadan başlatınca "null" kaydedilmez', async () => {
  const session = await mountPreview('http://localhost/onizleme', '.today-phone', { width: 375 });
  try {
    const { root, win } = session;
    root.querySelector('.nav-item[aria-label="Odaklan"]').click();
    await waitFor(() => root.querySelector('.focus-phone .start-button'), 'Odaklan telefon düzeniyle açılmadı');

    const details = root.querySelector('.focus-details');
    assert.equal(details.open, false, '"Ayrıntı ekle" kapalı başlamalı');
    assert.match(details.querySelector('summary').textContent, /Ayrıntı ekle/);
    const form = root.querySelector('.start-button').closest('form');
    assert.equal(new win.FormData(form).get('topic'), '');
    const method = new win.FormData(form).get('method');
    assert.ok(method && method !== 'null', 'yöntem seçili gelmeli');

    form.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
    await waitFor(() => root.querySelector('.timer-controls'), 'sayaç başlamadı');
    assert.doesNotMatch(root.querySelector('.timer-caption').textContent, /null|·/, 'konu boş kalmalı');

    // Finishing opens the entry form, prefilled from the stored timer. Sessions under one second are refused, so retry.
    await actUntil(
      () => root.querySelector('.modal') || root.querySelector('.timer-controls .primary')?.click(),
      () => root.querySelector('.modal form [name="topic"]'),
      'kayıt formu açılmadı',
    );
    const entry = root.querySelector('.modal form');
    assert.equal(entry.querySelector('[name="topic"]').value, '');
    assert.equal(entry.querySelector('[name="method"]').value, method);

    assert.deepEqual(session.fetchCalls, [], 'önizlemede ağ çağrısı yapılmamalı');
    assert.deepEqual(session.errors, [], `konsola hata yazıldı:\n${session.errors.join('\n')}`);
  } finally {
    await session.cleanup();
  }
});
