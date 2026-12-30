// Settings: a calendar link created while the list is still loading stays listed, so it can be removed.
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
const link = (id, lastUsedAt) => ({ id, name: 'Takvim', scopes: ['calendar-read'], createdAt: 1, lastUsedAt });
const READ_AT = Date.UTC(2031, 4, 5); // only the older link was ever read, so its year marks the late list

test('settings › connections: a slow list does not hide a link that was just created', async () => {
  let sendList;
  const listGate = new Promise((resolve) => (sendList = resolve));
  const session = await mountPreview('http://localhost/?bolum=ayarlar', '[data-settings-group="connections"]', {
    fetchImpl: async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url === '/api/session') return json({ ok: true });
      if (url === '/api/state') return json({ revision: 7, data: STATE });
      if (url === '/api/devices' && method === 'POST') return json({ device: link('cal-new', null), token: 'c'.repeat(64) });
      if (url === '/api/devices') {
        await listGate;
        return json({ devices: [link('cal-old', READ_AT)] }); // read before the new link was saved
      }
      if (url.startsWith('/api/notes')) return json({ notes: [], cursor: 0, cursorId: null, more: false });
      if (url === '/api/inventory') return json({ items: [] });
      return json({ error: `Unexpected: ${method} ${url}` }, 404);
    },
  });
  try {
    const { root } = session;
    root.querySelector('[data-settings-group="connections"] .settings-group-toggle').click();
    const card = () => root.querySelector('[data-testid="calendar-feed-card"]');
    const removeButtons = () => card().querySelectorAll('.desktop-danger').length;
    await waitFor(() => card()?.querySelector('button'), 'the calendar card did not open');
    card().querySelector('button').click();
    await waitFor(() => removeButtons() === 1, 'the new link is not listed');

    sendList();
    await waitFor(() => /2031|May/.test(card().textContent), 'the late list did not arrive');
    assert.equal(removeButtons(), 2, 'both links can be removed');
  } finally {
    sendList();
    await session.cleanup();
  }
});
