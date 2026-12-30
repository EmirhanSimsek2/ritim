// Smoke test (one state: signed in, browser storage empty, the account holds a theme template).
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

test('depolaması boşalan cihaz hesaptaki şablonları alır ve boş halini "önceki görünüm" diye sunmaz', async () => {
  const session = await mountPreview('http://localhost/?bolum=ayarlar', '.nav-item', {
    fetchImpl,
    // The page would reload once here; the marker of an earlier reload keeps this mount alive.
    beforeMount: (win) => win.sessionStorage.setItem('ritim-appearance-reload', '500'),
  });
  try {
    const { root, win } = session;
    await waitFor(() => root.querySelector('[data-testid="appearance-sync"]'), 'görünüm kartı açılmadı');
    await waitFor(() => win.localStorage.getItem(TEMPLATES)?.includes('GGG'), 'hesaptaki şablon bu cihaza gelmedi');
    assert.equal(win.localStorage.getItem('ritim-appearance-backup'), null);
    assert.equal(restoreButton(root), undefined);
    assert.equal(puts.length, 0, 'boş cihaz hesaba görünüm yazmamalı');
  } finally {
    await session.cleanup();
  }
});
