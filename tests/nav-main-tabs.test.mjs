import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_MAIN_TABS, MAIN_TABS_KEY, normalizeMainTabs, readMainTabs, writeMainTabs } from '../src/lib/nav-prefs.ts';

test('main tabs: Today first, at most four, unknown ids dropped, broken storage falls back', () => {
  assert.deepEqual(normalizeMainTabs(['notes', 'bogus', 'planner', 'notes']), ['today', 'planner', 'notes']);
  assert.equal(normalizeMainTabs(['planner', 'focus', 'courses', 'goals', 'notes']).length, 4);
  assert.deepEqual(normalizeMainTabs(null), [...DEFAULT_MAIN_TABS]);
  const store = new Map();
  const storage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
  assert.ok(readMainTabs(storage).includes('notes'));
  writeMainTabs(['today', 'goals'], storage);
  assert.deepEqual(readMainTabs(storage), ['today', 'goals']);
  store.set(MAIN_TABS_KEY, '{broken');
  assert.deepEqual(readMainTabs(storage), [...DEFAULT_MAIN_TABS]);
});
