import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as model from '../src/lib/model.ts';
import { mountInDom } from './helpers/happy-dom-root.mjs';
import { loadComponent } from './helpers/load-tsx.mjs';

const noop = () => {};
let narrow = false;
const { default: TodayView } = loadComponent('../src/tracker/TodayView.tsx', import.meta.url, {
  '../lib/device': { usePhoneViewport: () => false, useMediaQuery: () => narrow },
});
const today = model.today();
const week = model.weekStart(today);
const project = {
  id: 'p1', name: 'Uydu', status: 'active', notes: '', steps: [{ id: 's1', text: 'Çiz', done: false }],
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
};
const entry = (id) => ({
  id, date: today, kind: 'study', subject: 'ss', seconds: 1200, topic: id, method: '', focus: null,
  learning: '', result: '', attempted: null, correct: null, obstacle: '',
});
const lowItem = { id: 'i1', name: 'Direnç', spec: '', quantity: 1, minQuantity: 5, category: 'other', location: '', notes: '' };

async function show(props = {}) {
  const state = { ...model.initialState(), projects: [project], entries: ['a', 'b', 'c', 'd'].map(entry), ...props.state };
  const opened = [];
  const view = await mountInDom(TodayView, {
    date: today, day: model.blankDay(), week, report: model.summarise(state, week, model.shiftDate(week, 6)),
    upcoming: [], elapsedMs: 0, saving: false, readOnly: false, showNotifications: false, urgentMailCount: 0,
    showHabits: false, showLowStock: true, inventoryClient: { list: async () => [lowItem] }, examCard: () => null,
    onNavigate: noop, onChangeDate: noop, onOpenEntry: noop, onDeleteEntry: noop, onOpenModal: (type) => opened.push(type),
    onSleepFeel: noop, onChangeLearning: async () => true, onCompleteProjectStep: noop, onAddProjectToPlan: noop,
    onOpenProject: noop, ...props, state,
  });
  await view.act(async () => {}); // lazy night card and stock list
  const cards = (column) => [...view.host.querySelectorAll('.today-column')[column].children].map((el) => el.className);
  const box = (color) => view.host.querySelector(`.stat-card.${color}`);
  return { ...view, opened, cards, box };
}

test('from 900px: records, chart and learnings on the left; mood, sleep, horizon, projects and stock on the right', async () => {
  narrow = false;
  const view = await show();
  try {
    const { host } = view;
    assert.deepEqual(view.cards(0), ['card daily-records', 'card chart-card', 'card learnings-card']);
    assert.deepEqual(view.cards(1), [
      'card checkin-card', 'card sleep-night', 'card horizon-card', 'card active-projects-card', 'card low-stock-card',
    ]);
    assert.equal(host.querySelectorAll('.stats-grid > .stat-card').length, 4);
    assert.equal(view.box('blue').tagName, 'ARTICLE', 'the night has its own card');
    assert.equal(host.querySelectorAll('.entry-action').length, 8, 'every record keeps Edit and Delete');
  } finally {
    await view.cleanup();
  }
});

test('reading and mood have one entry point each', async () => {
  narrow = false;
  const view = await show();
  try {
    const { host } = view;
    assert.equal(host.querySelector('.reading-card'), null);
    assert.equal(host.querySelectorAll('.checkin-card button').length, 1);
    await view.click(view.box('peach'));
    await view.click(host.querySelector('.checkin-card button'));
    assert.deepEqual(view.opened, ['reading', 'day']);
  } finally {
    await view.cleanup();
  }
});

test('761-899px: the sleep box opens the night card and long record lists are collapsed', async () => {
  narrow = true;
  const view = await show();
  try {
    const { host } = view;
    assert.ok(!view.cards(1).some((name) => name.includes('sleep-night')));
    assert.equal(view.box('blue').getAttribute('aria-expanded'), 'true', 'tonight is not rated yet');
    assert.equal(host.querySelectorAll('.sleep-night').length, 1);
    await view.click(view.box('blue'));
    assert.equal(host.querySelector('.sleep-night'), null);
    assert.equal(host.querySelectorAll('.entry-row').length, 3);
    assert.ok(host.querySelector('.entry-list-toggle'));
  } finally {
    await view.cleanup();
    narrow = false;
  }
});

test('a future day keeps the date controls and has no night card or open boxes', async () => {
  const view = await show({ date: model.shiftDate(today, 1) });
  try {
    assert.ok(view.host.querySelector('.today-wide > .date-toolbar .date-nav'));
    assert.match(view.host.querySelector('.today-wide > .helper').textContent, /Gelecek günler/);
    assert.equal(view.host.querySelector('.date-toolbar .primary').disabled, true);
    assert.equal(view.host.querySelector('.sleep-night, button.stat-card'), null);
  } finally {
    await view.cleanup();
  }
});

test('the My day grid rules outrank the single-class breakpoints that load later', () => {
  const css = readFileSync(new URL('../src/today.css', import.meta.url), 'utf8');
  assert.match(css, /\.today-wide \.stats-grid \{ grid-template-columns: repeat\(4, /);
  assert.match(css, /\.today-wide \.today-columns \{ display: grid; grid-template-columns: repeat\(2, /);
  assert.doesNotMatch(css, /^\s*\.(stats-grid|card|stat-card)\b/m, 'unscoped rules would reach other tabs and phones');
});
