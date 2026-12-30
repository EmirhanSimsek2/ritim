// Smoke test (one state: signed in, this device has its own look and a template the account never saw).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initialState } from '../../src/lib/model.ts';
import { mountPreview, waitFor } from './harness.mjs';

const TEMPLATES = 'ritim-custom-theme-templates';
const template = (id) => ({ id, name: id, config: { enabled: true, stops: [{ id: 's1', color: '#10b981', x: 50, y: 50 }] } });
const ACCOUNT = {
  values: { 'ritim-theme': 'dark', 'ritim-locale': 'tr', [TEMPLATES]: JSON.stringify([template('GGG')]) },
  updatedAt: 500,
};
const json = (payload, status = 200) =>
  new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } });
const puts = [];
async function fetchImpl(input, init) {
  const url = String(input);
  if (url === '/api/session') return json({ ok: true });
  if (url.startsWith('/api/state') && init?.method === 'PUT') {
    puts.push(JSON.parse(String(init.body)));
    return json({ revision: 7 + puts.length });
  }
  if (url.startsWith('/api/state')) return json({ revision: 7, data: { ...initialState(), appearance: ACCOUNT } });
  if (url.startsWith('/api/notes')) return json({ notes: [], cursor: 0, cursorId: null, more: false });
  if (url === '/api/inventory') return json({ items: [] });
  return json({ error: url }, 404);
}
const restoreButton = (root) =>
  [...root.querySelectorAll('[data-testid="appearance-sync"] button')].find((b) => /önceki görünümüne dön/.test(b.textContent));

test('önceki görünüme dönmek temayı geri getirir ama hiçbir şablonu silmez', async () => {
  const session = await mountPreview('http://localhost/?bolum=ayarlar', '.nav-item', {
    fetchImpl,
    beforeMount: (win) => {
      win.sessionStorage.setItem('ritim-appearance-reload', '500');
      win.localStorage.setItem('ritim-theme', 'light');
      win.localStorage.setItem(TEMPLATES, JSON.stringify([template('Yerel')]));
    },
  });
  try {
    const { root, win } = session;
    const names = (raw) => JSON.parse(raw ?? '[]').map((item) => item.name).sort();
    await waitFor(() => restoreButton(root), 'önceki görünüme dön düğmesi yok');
    assert.equal(win.localStorage.getItem('ritim-theme'), 'dark');
    assert.deepEqual(names(win.localStorage.getItem(TEMPLATES)), ['GGG', 'Yerel']);

    restoreButton(root).click();
    await waitFor(() => puts.length === 1, 'görünüm hesaba yazılmadı');
    const { values } = puts[0].patch.config.appearance;
    assert.equal(values['ritim-theme'], 'light');
    assert.deepEqual(names(values[TEMPLATES]), ['GGG', 'Yerel']);
  } finally {
    await session.cleanup();
  }
});
