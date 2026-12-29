// A card about an exam that is in the list opens that entry; saving it leaves one exam, not two.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountPreview, waitFor } from './harness.mjs';

const json = (payload, status = 200) => new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } });
const STATE = {
  schema: 1, startedOn: '2026-12-01', entries: [], days: {}, habits: [], habitDays: {}, jars: [], projectSpaces: [],
  activities: ['Kitap okuma'], exams: [{ id: 'final', course: 'de', label: 'Final', start: '2099-01-06', end: '', note: 'Hesap makinesi', source: 'Syllabus', time: '09:15' }], timer: null,
  goals: { from: '', studyTotal: null, courseHours: {}, pages: null, sleepHours: null },
  appearance: { values: { 'ritim-locale': 'tr' }, updatedAt: 1 },
};
const suggestion = (id, patch) => ({
  id, kind: 'exam', urgency: 'high', courseId: null, title: id, summary: '', startDate: '2099-12-10', endDate: null, startTime: null,
  sender: '', subject: '', receivedAt: 1, status: 'pending', createdAt: 1, resolvedAt: null, source: 'canvas', link: null, ...patch,
});

test('card of a listed exam → its entry is updated, the exam is not added twice', async () => {
  const pending = [suggestion('place', { courseId: 'de', title: 'Final sınavı yeri', summary: 'Final BA09 salonunda.', startDate: null })];
  const puts = [];
  const resolved = [];
  const session = await mountPreview('http://localhost/?bolum=dersler', '[data-testid="mail-suggestion-place"]', {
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
    const card = () => root.querySelector('[data-testid="mail-suggestion-place"]');
    card().querySelector('.button.primary[data-mail-action="update-exam"]').click();
    const field = (name) => win.document.querySelector(`[role="dialog"] [name="${name}"]`);
    await waitFor(() => field('label'), 'the exam form did not open');
    assert.deepEqual(['label', 'start', 'time', 'note'].map((n) => field(n).value), ['Final', '2099-01-06', '09:15', 'Final BA09 salonunda.\nHesap makinesi']);
    field('label').form.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
    await waitFor(() => !card(), 'the card did not close after the save');
    assert.equal(puts.length, 1);
    const { exams } = puts[0].patch.config ?? puts[0].patch;
    assert.deepEqual(exams.map((e) => [e.id, e.label, e.source]), [['final', 'Final', 'Syllabus']]);
    assert.match(exams[0].note, /BA09/);
    assert.deepEqual(resolved, [['/api/mail-suggestions/place/resolve', 'accepted']]);
  } finally {
    await session.cleanup();
  }
});
