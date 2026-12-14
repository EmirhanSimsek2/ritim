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

    // Unsaved edits survive switching course and switching to the Grades view, until discarded.
    const { win } = session;
    const plannedInput = () => root.querySelector('[data-week="4"] input[type="text"]');
    const original = plannedInput().value;
    Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value').set.call(plannedInput(), 'Taslak konu');
    plannedInput().dispatchEvent(new win.Event('input', { bubbles: true }));
    await waitFor(
      () => root.querySelector('.syl-course-btn[data-course="ss"][data-unsaved="1"]'),
      'Kaydedilmemiş ders işaretlenmedi',
    );

    const other = root.querySelector('.syl-course-btn:not([data-course="ss"])');
    assert.ok(other, 'ikinci bir ders düğmesi yok');
    other.click();
    await waitFor(() => other.getAttribute('aria-pressed') === 'true', 'başka derse geçilemedi');
    root.querySelector('.syl-course-btn[data-course="ss"]').click();
    await waitFor(() => plannedInput()?.value === 'Taslak konu', 'ders değişince taslak kayboldu');

    const switchButtons = () => [...root.querySelectorAll('[data-testid="grades-switch"] button')];
    switchButtons()[0].click();
    await waitFor(() => !root.querySelector('[data-testid="syllabus-panel"]'), 'Notlar görünümüne geçilemedi');
    assert.match(switchButtons()[1].textContent, /taslak/, 'İzlence anahtarında taslak işareti yok');
    switchButtons()[1].click();
    await waitFor(() => plannedInput()?.value === 'Taslak konu', 'görünüm değişince taslak kayboldu');

    root.querySelector('[data-testid="syllabus-discard"]').click();
    await waitFor(() => plannedInput()?.value === original, 'geri al kayıtlı konuyu geri getirmedi');
    assert.equal(root.querySelector('.syl-course-btn[data-unsaved="1"]'), null, 'geri aldıktan sonra taslak işareti kaldı');
    assert.equal(root.querySelector('[data-testid="syllabus-discard"]'), null);

    assert.equal(root.querySelector('[data-testid="error-boundary"]'), null, 'İzlence geçişinde hata ekranı göründü');
    assert.deepEqual(session.fetchCalls, [], 'önizlemede ağ isteği olmamalı');
    assert.deepEqual(session.errors, []);
  } finally {
    await session.cleanup();
  }
});
