// Settings: create a calendar link, see the address once, remove it.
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

test('settings › connections: the calendar link is created, shown and removed', async () => {
  const token = 'c'.repeat(64);
  const calls = [];
  const session = await mountPreview('http://localhost/?bolum=ayarlar', '[data-settings-group="connections"]', {
    fetchImpl: async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url === '/api/session') return json({ ok: true });
      if (url === '/api/state') return json({ revision: 7, data: STATE });
      if (url.startsWith('/api/devices') && method !== 'GET') calls.push([method, url, init.body ? JSON.parse(String(init.body)).scopes : null]);
      if (url === '/api/devices' && method === 'POST')
        return json({ device: { id: 'cal-1', name: 'Takvim', scopes: ['calendar-read'], createdAt: 1, lastUsedAt: null }, token });
      if (url === '/api/devices/cal-1') return json({ ok: true });
      if (url === '/api/devices') return json({ devices: [{ id: 'mcp-1', name: 'Claude', scopes: ['mcp-read'], createdAt: 1, lastUsedAt: null }] });
      if (url.startsWith('/api/notes')) return json({ notes: [], cursor: 0, cursorId: null, more: false });
      if (url === '/api/inventory') return json({ items: [] });
      return json({ error: `Unexpected: ${method} ${url}` }, 404);
    },
  });
  try {
    const { root } = session;
    root.querySelector('[data-settings-group="connections"] .settings-group-toggle').click();
    const card = () => root.querySelector('[data-testid="calendar-feed-card"]');
    await waitFor(() => card()?.querySelector('button'), 'the calendar card did not open');
    assert.equal(card().querySelector('.desktop-device-list'), null, 'keys of other kinds are not listed');

    card().querySelector('button').click();
    await waitFor(() => card().querySelector('[data-testid="calendar-feed-link"]'), 'the address is not shown');
    assert.match(card().querySelector('input').value, new RegExp(`/api/calendar/${token}\\.ics$`));
    assert.match(card().querySelector('a').getAttribute('href'), /^webcal:\/\//);

    card().querySelector('.desktop-danger').click();
    await waitFor(() => !card().querySelector('.desktop-device-list'), 'the link was not removed');
    assert.equal(card().querySelector('[data-testid="calendar-feed-link"]'), null);
    assert.deepEqual(calls, [['POST', '/api/devices', ['calendar-read']], ['DELETE', '/api/devices/cal-1', null]]);
  } finally {
    await session.cleanup();
  }
});
