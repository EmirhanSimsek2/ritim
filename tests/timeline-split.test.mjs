import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { blankDay, initialState, today } from '../src/lib/model.ts';
import { mountInDom } from './helpers/happy-dom-root.mjs';
import { loadComponent } from './helpers/load-tsx.mjs';

const noop = () => {};
let split = true;
const focused = [];
const { default: Timeline } = loadComponent('../src/Timeline.tsx', import.meta.url, {
  './lib/device': { useMediaQuery: () => split },
  './lib/dialog-focus': { focusDialogStart: (dialog) => focused.push(dialog?.getAttribute('role')) },
});
const block = (id, start, minutes) => ({
  id, lane: 'activity', title: id, start, end: start + minutes, category: 'study', subject: 'ss', status: 'planned',
  approximate: false, notes: '',
});
const show = () =>
  mountInDom(Timeline, {
    state: {
      ...initialState(),
      days: { [today()]: { ...blankDay(), blocks: [block('b30', 480, 30), block('b45', 540, 45), block('b60', 600, 60), block('b90', 720, 90)] } },
    },
    date: today(), onDate: noop, save: async () => true, saving: false, onEditing: noop, error: '', onStart: async () => {},
  });

test('from 1101px agenda and timeline are both visible and there is no view switch', async () => {
  split = true;
  const view = await show();
  try {
    const [main, timeline, ...more] = view.host.querySelector('.plan-split').children;
    assert.ok(main.querySelector('.plan-agenda'));
    assert.ok(timeline.classList.contains('timeline-card'));
    assert.equal(more.length, 0);
    assert.equal(view.host.querySelectorAll('.timeline-card').length, 1);
    assert.equal(view.host.querySelector('.plan-view-controls'), null);
    assert.equal(view.host.querySelector('.timeline-scroll').scrollTop, 7 * 60 * 0.8, 'opens at 07:00');
  } finally {
    await view.cleanup();
  }
});

test('below 1101px one view is shown at a time and the timeline keeps its place before the free slots', async () => {
  split = false;
  const view = await show();
  try {
    assert.ok(view.host.querySelector('.plan-agenda'));
    assert.equal(view.host.querySelector('.timeline-card'), null);
    await view.click(view.host.querySelectorAll('.plan-view-controls button')[1]);
    assert.equal(view.host.querySelector('.plan-agenda'), null);
    assert.ok(view.host.querySelector('.timeline-card').nextElementSibling.classList.contains('plan-gaps'));
    assert.equal(view.host.querySelector('.timeline-scroll').scrollTop, 7 * 60 * 0.8);
  } finally {
    await view.cleanup();
  }
});

test('blocks under 60 minutes use the one-line form; 60 to 89 minutes keep a one-line title', async () => {
  split = true;
  const view = await show();
  try {
    const sizes = (id) => ['compact', 'compact-tall', 'snug'].filter((name) => view.host.querySelector(`[data-block-id="${id}"]`).classList.contains(name));
    assert.deepEqual(['b30', 'b45', 'b60', 'b90'].map(sizes), [['compact'], ['compact', 'compact-tall'], ['snug'], []]);
  } finally {
    await view.cleanup();
  }
});

test('the task dialog hands its first focus to focusDialogStart', async () => {
  split = true;
  focused.length = 0;
  const view = await show();
  try {
    await view.click(view.host.querySelector('.timeline-toolbar .primary'));
    assert.deepEqual(focused, ['dialog']);
  } finally {
    await view.cleanup();
  }
});

test('timeline height follows the window and the block focus ring stays inside the clipped block', () => {
  const css = readFileSync(new URL('../src/timeline.css', import.meta.url), 'utf8');
  assert.match(css, /\.timeline-scroll \{ height: max\(380px, calc\(100dvh - /);
  assert.match(css, /\.plan-split > \.timeline-card \{[^}]*position: sticky;[^}]*height: calc\(100dvh - /);
  assert.match(css, /\.block-edit:focus-visible,\s*\.block-move:focus-visible \{[^}]*outline-offset: -2px/);
});
