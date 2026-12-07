import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readingGoalStatus } from '../src/lib/goals.ts';
import { readShowHabits, SHOW_HABITS_KEY, writeShowHabits } from '../src/lib/nav-prefs.ts';
import { blankDay, initialState } from '../src/lib/model.ts';
import { loadComponent } from './helpers/load-tsx.mjs';

test('readingGoalStatus: hedef yoksa veya gelecek tarihse none, tuttuysa met, eksik/zamanı geçtiyse missed, arada progress', () => {
  const TODAY = '2026-12-07';
  assert.equal(readingGoalStatus(0, null, { date: TODAY, currentDate: TODAY, nowHour: 22 }), 'none');
  assert.equal(readingGoalStatus(0, 0, { date: TODAY, currentDate: TODAY, nowHour: 22 }), 'none');
  assert.equal(readingGoalStatus(null, 30, { date: '2026-12-08', currentDate: TODAY, nowHour: 22 }), 'none');

  assert.equal(readingGoalStatus(30, 30, { date: TODAY, currentDate: TODAY, nowHour: 10 }), 'met');
  assert.equal(readingGoalStatus(45, 30, { date: '2026-12-06', currentDate: TODAY, nowHour: 10 }), 'met');

  assert.equal(readingGoalStatus(null, 30, { date: '2026-12-06', currentDate: TODAY, nowHour: 10 }), 'missed');
  assert.equal(readingGoalStatus(0, 30, { date: '2026-12-06', currentDate: TODAY, nowHour: 10 }), 'missed');

  assert.equal(readingGoalStatus(null, 30, { date: TODAY, currentDate: TODAY, nowHour: 20 }), 'progress');
  assert.equal(readingGoalStatus(null, 30, { date: TODAY, currentDate: TODAY, nowHour: 21 }), 'missed');
  assert.equal(readingGoalStatus(15, 30, { date: TODAY, currentDate: TODAY, nowHour: 22 }), 'progress');
  assert.equal(readingGoalStatus(15, 30, { date: '2026-12-06', currentDate: TODAY, nowHour: 10 }), 'progress');
});

test('GoalsView: okuma hedefi satırında met ve missed renk sınıflarını basar', () => {
  const { default: GoalsView } = loadComponent('../src/components/GoalsView.tsx', import.meta.url);
  const state = initialState();
  state.goals = { from: '2026-11-30', studyTotal: null, courseHours: {}, pages: 30, sleepHours: null };

  const metHtml = renderToStaticMarkup(
    createElement(GoalsView, {
      state,
      day: { ...blankDay(), pages: 30 },
      date: '2026-12-01',
      onEditGoals: () => {},
    }),
  );
  assert.match(metHtml, /class="goal-status-met"/);

  const missedHtml = renderToStaticMarkup(
    createElement(GoalsView, {
      state,
      day: blankDay(),
      date: '2026-12-01',
      onEditGoals: () => {},
    }),
  );
  assert.match(missedHtml, /class="goal-status-missed"/);
});

test('nav-prefs: Alışkanlıklar sekmesi varsayılan gizlidir ve tercihi güvenli saklar', () => {
  const map = new Map();
  const storage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
  };
  assert.equal(readShowHabits(storage), false);
  writeShowHabits(true, storage);
  assert.equal(map.get(SHOW_HABITS_KEY), '1');
  assert.equal(readShowHabits(storage), true);
  writeShowHabits(false, storage);
  assert.equal(readShowHabits(storage), false);

  const broken = {
    getItem() { throw new Error('blocked'); },
    setItem() { throw new Error('blocked'); },
  };
  assert.equal(readShowHabits(broken), false);
  assert.doesNotThrow(() => writeShowHabits(true, broken));
});
