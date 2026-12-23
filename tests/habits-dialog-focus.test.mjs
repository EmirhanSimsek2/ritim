import test from 'node:test';
import assert from 'node:assert/strict';
import { initialState, today } from '../src/lib/model.ts';
import { mountInDom } from './helpers/happy-dom-root.mjs';
import { loadComponent } from './helpers/load-tsx.mjs';

test('the habit dialog hands its first focus to focusDialogStart', async () => {
  const focused = [];
  const { default: Habits } = loadComponent('../src/Habits.tsx', import.meta.url, {
    './lib/dialog-focus': { focusDialogStart: (dialog) => focused.push(dialog?.getAttribute('role')) },
  });
  const view = await mountInDom(Habits, {
    state: initialState(), date: today(), onDate: () => {}, save: async () => true, saving: false, error: '', onEditing: () => {},
  });
  try {
    await view.click([...view.host.querySelectorAll('button')].find((b) => /Alışkanlık ekle/.test(b.textContent)));
    assert.deepEqual(focused, ['dialog']);
  } finally {
    await view.cleanup();
  }
});
