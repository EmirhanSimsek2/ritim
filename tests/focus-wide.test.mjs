import test from 'node:test';
import assert from 'node:assert/strict';
import { blankDay, initialState, today } from '../src/lib/model.ts';
import { startPlanTimer } from '../src/lib/plan-actions.ts';
import { mountInDom } from './helpers/happy-dom-root.mjs';
import { staticClosure, srcPath, srcRel } from './helpers/import-graph.mjs';
import { loadComponent } from './helpers/load-tsx.mjs';

const { default: PlannedToday } = loadComponent('../src/components/PlannedToday.tsx', import.meta.url);
const block = (id, start, extra = {}) => ({
  id, lane: 'activity', title: id, start, end: start + 45, category: 'study', subject: 'ss', status: 'planned',
  approximate: false, notes: '', ...extra,
});
const blocks = [
  block('serbest', 0, { flexible: true }),
  block('öğlen', 780),
  block('sabah', 540, { status: 'happened' }),
  block('kaçan', 600, { status: 'missed' }),
  block('vazgeçilen', 660, { status: 'cancelled' }),
  block('okul', 540, { lane: 'location' }),
];
const withBlocks = (list) => ({ ...initialState(), days: { [today()]: { ...blankDay(), blocks: list } } });

test("today's plan is in time order, without missed, cancelled and location blocks", async () => {
  const started = [];
  const view = await mountInDom(PlannedToday, { state: withBlocks(blocks), disabled: false, onStart: (b) => started.push(b.id) });
  try {
    const rows = [...view.host.querySelectorAll('li')];
    assert.deepEqual(rows.map((row) => [row.dataset.planId, row.dataset.state]), [
      ['sabah', 'done'], ['öğlen', 'waiting'], ['serbest', 'waiting'],
    ]);
    assert.match(rows[0].textContent, /09:00–09:45 · Signals and Systems.*Tamamlandı/);
    assert.equal(rows[0].querySelector('button'), null);
    assert.match(rows[2].textContent, /Gün içinde · 45 dk/);
    assert.match(rows[1].querySelector('button').getAttribute('aria-label'), /öğlen/);
    await view.click(rows[1].querySelector('button'));
    assert.deepEqual(started, ['öğlen']);
  } finally {
    await view.cleanup();
  }
});

test('the running task is marked and no other task can start', async () => {
  const state = startPlanTimer(withBlocks(blocks), today(), 'öğlen');
  const view = await mountInDom(PlannedToday, { state, disabled: false, onStart: () => {} });
  try {
    const running = view.host.querySelector('[data-state="running"]');
    assert.equal(running.dataset.planId, 'öğlen');
    assert.match(running.textContent, /Sürüyor/);
    assert.deepEqual([...view.host.querySelectorAll('button')].map((b) => b.disabled), [true]);
  } finally {
    await view.cleanup();
  }
});

test('an empty day says so; read-only disables the start buttons', async () => {
  const empty = await mountInDom(PlannedToday, { state: initialState(), disabled: false, onStart: () => {} });
  try {
    assert.match(empty.host.textContent, /Bugün için planlanmış iş yok/);
    assert.equal(empty.host.querySelector('ul'), null);
  } finally {
    await empty.cleanup();
  }
  const locked = await mountInDom(PlannedToday, { state: withBlocks(blocks), disabled: true, onStart: () => {} });
  try {
    assert.ok([...locked.host.querySelectorAll('button')].every((b) => b.disabled));
  } finally {
    await locked.cleanup();
  }
});

test('the side column list is not part of the first bundle', () => {
  const eager = new Set([...staticClosure(srcPath('main.tsx'))].map(srcRel));
  assert.ok(eager.has('components/FocusView.tsx'));
  assert.ok(!eager.has('components/PlannedToday.tsx'));
  assert.ok(!eager.has('planned-today.css'));
});
