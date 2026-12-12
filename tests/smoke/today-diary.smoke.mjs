import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actUntil, mountPreview, waitFor } from './harness.mjs';

const ZONE = 'Europe/Istanbul';
const todayIso = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const shortDate = (iso) =>
  new Date(iso + 'T12:00:00Z').toLocaleDateString('tr-TR', { timeZone: ZONE, day: 'numeric', month: 'short' });

// My day: the week chart marks the shown day and "Fill in my diary" opens exactly that day.
test('/onizleme Günüm: haftalık grafikte seçilen gün işaretlenir, günlük formu o günü açar', async () => {
  const session = await mountPreview('http://localhost/onizleme', '.week-chart');
  try {
    const { root } = session;
    const dayButtons = () => [...root.querySelectorAll('.week-chart .chart-day button')];
    const todayButton = () => root.querySelector('.week-chart .chart-day.is-today button');
    const pressed = () => dayButtons().filter((b) => b.getAttribute('aria-pressed') === 'true');
    assert.equal(pressed().length, 1, 'tam bir gün seçili olmalı');
    assert.equal(pressed()[0], todayButton(), 'açılışta bugün seçili olmalı');

    // Pick another day of the week, then come back to today through the chart.
    const other = dayButtons().find((b) => b !== todayButton());
    await actUntil(() => other.click(), () => other.getAttribute('aria-pressed') === 'true', 'başka gün seçilemedi');
    assert.notEqual(pressed()[0], todayButton());
    await actUntil(
      () => todayButton().click(),
      () => todayButton().getAttribute('aria-pressed') === 'true',
      'bugüne dönülemedi',
    );

    [...root.querySelectorAll('button')].find((b) => /Günlüğümü doldur/.test(b.textContent ?? '')).click();
    await waitFor(() => root.querySelector('#modal-title'), 'günlük formu açılmadı');
    assert.match(root.querySelector('#modal-title').textContent ?? '', new RegExp(`^${shortDate(todayIso())} · Günlüğün`));

    assert.deepEqual(session.fetchCalls, [], 'önizlemede ağ çağrısı yapılmamalı');
    assert.deepEqual(session.errors, [], `konsola hata yazıldı:\n${session.errors.join('\n')}`);
  } finally {
    await session.cleanup();
  }
});
