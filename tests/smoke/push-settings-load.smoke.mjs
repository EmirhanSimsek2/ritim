// The notification settings could not be loaded: no form with defaults that Save would write over the saved ones.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountPreview, waitFor } from './harness.mjs';

const json = (payload, status = 200) => new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } });
const STATE = {
  schema: 1, startedOn: '2026-12-01', entries: [], days: {}, habits: [], habitDays: {}, jars: [], projectSpaces: [],
  activities: ['Kitap okuma'], exams: [], timer: null,
  goals: { from: '', studyTotal: null, courseHours: {}, pages: null, sleepHours: null },
  appearance: { values: { 'ritim-locale': 'tr' }, updatedAt: 1 },
};

test('settings › notifications: a failed load shows the error and a retry, then the saved values', async () => {
  let broken = true;
  const session = await mountPreview('http://localhost/?bolum=ayarlar', '[data-settings-group="notifications"]', {
    fetchImpl: async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url === '/api/session') return json({ ok: true });
      if (url === '/api/state') return json({ revision: 7, data: STATE });
      if (url === '/api/push/config') {
        if (broken) return json({ error: 'Sunucu hatası' }, 500);
        return json({
          configured: true, publicKey: 'key', subscriptionCount: 1, canvasConfigured: true, jobs: {},
          prefs: { readingEnabled: false, readingHour: 19, examEnabled: true, examDaysBefore: [5], mailEnabled: false },
        });
      }
      if (url.startsWith('/api/notes')) return json({ notes: [], cursor: 0, cursorId: null, more: false });
      if (url === '/api/inventory') return json({ items: [] });
      return json({ error: `Unexpected: ${method} ${url}` }, 404);
    },
  });
  try {
    const { root } = session;
    root.querySelector('[data-settings-group="notifications"] .settings-group-toggle').click();
    const card = () => root.querySelector('[data-testid="push-settings-card"]');
    await waitFor(() => card()?.querySelector('[role="alert"]'), 'the load error is not shown');
    assert.equal(card().querySelector('input'), null, 'no form with default values');
    assert.doesNotMatch(card().textContent, /Kaydet/);

    broken = false;
    card().querySelector('[role="alert"] button').click();
    await waitFor(() => card().querySelector('[data-testid="push-mail-toggle"]'), 'the form did not come after the retry');
    assert.equal(card().querySelector('[data-testid="push-mail-toggle"]').checked, false, 'the saved value, not the default');
    assert.match(card().textContent, /Kaydet/);
    assert.ok(root.querySelector('[data-testid="notification-status"]'), 'the status card is shown with the form');
  } finally {
    await session.cleanup();
  }
});
