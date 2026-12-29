// A tapped push opens the Courses page at its card; the card's main button plans the work for a chosen day; coming back
// to the window brings new suggestions.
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
const suggestion = (id, patch) => ({
  id, kind: 'exam', urgency: 'high', courseId: null, title: id, summary: '', startDate: '2099-12-10', endDate: null, startTime: null,
  sender: '', subject: '', receivedAt: 1, status: 'pending', createdAt: 1, resolvedAt: null, source: 'canvas', link: null, ...patch,
});

test('push → highlighted card, plan for tomorrow, refresh on focus', async () => {
  const pending = [suggestion('exam-1'), suggestion('odev-1', { kind: 'deadline', title: 'Rapor teslimi' })];
  const puts = [];
  const resolved = [];
  const session = await mountPreview('http://localhost/?bolum=dersler&oneri=odev-1', '[data-testid="mail-suggestions-card"]', {
    fetchImpl: async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url === '/api/session') return json({ ok: true });
      if (url === '/api/state' && method === 'PUT') {
        puts.push(JSON.parse(String(init.body)));
        return json({ revision: 8 });
      }
      if (url === '/api/state') return json({ revision: 7, data: STATE });
      if (url.startsWith('/api/mail-suggestions/')) {
        resolved.push([url, JSON.parse(String(init.body)).status]);
        return json({ ok: true });
      }
      if (url.startsWith('/api/mail-suggestions')) return json({ suggestions: pending, recentResolved: [] });
      if (url.startsWith('/api/notes')) return json({ notes: [], cursor: 0, cursorId: null, more: false });
      if (url === '/api/inventory') return json({ items: [] });
      return json({ error: `Unexpected: ${method} ${url}` }, 404);
    },
  });
  try {
    const { root, win } = session;
    const card = (id) => root.querySelector(`[data-testid="mail-suggestion-${id}"]`);
    await waitFor(() => win.document.activeElement === card('odev-1'), 'the card did not get the focus');
    assert.ok(card('odev-1').classList.contains('highlighted'));
    assert.equal(card('exam-1').classList.contains('highlighted'), false);
    assert.equal(win.location.search, '?bolum=dersler', 'a reload must not jump back to the card');

    card('odev-1').querySelector('[data-mail-action="add-to-plan"]').click();
    await waitFor(() => card('odev-1').querySelector('[data-plan-day]'), 'the days did not open');
    const days = [...card('odev-1').querySelectorAll('[data-plan-day]')].map((el) => el.dataset.planDay);
    assert.deepEqual([days.length, days[2]], [3, '2099-12-09']);
    card('odev-1').querySelector(`[data-plan-day="${days[1]}"]`).click();
    await waitFor(() => !card('odev-1'), 'the card did not close after it was planned');
    assert.equal(puts.length, 1);
    assert.match(JSON.stringify(puts[0].patch.days), new RegExp(`${days[1]}.*Rapor teslimi`));
    assert.deepEqual(resolved, [['/api/mail-suggestions/odev-1/resolve', 'accepted']]);

    // A push arrived while the app was open in the background.
    pending.splice(0, 2, suggestion('yeni-1', { title: 'Yeni sınav' }));
    const now = Date.now;
    Date.now = () => now() + 60_000;
    try {
      win.dispatchEvent(new win.Event('focus'));
      await waitFor(() => card('yeni-1'), 'the new suggestion did not appear on focus');
    } finally {
      Date.now = now;
    }
    assert.equal(root.querySelector('[data-testid="error-boundary"]'), null);
  } finally {
    await session.cleanup();
  }
});
