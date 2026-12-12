import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as model from '../src/lib/model.ts';
import { loadComponent } from './helpers/load-tsx.mjs';

const { default: WeekChart } = loadComponent('../src/tracker/WeekChart.tsx', import.meta.url);
const render = (props) =>
  renderToStaticMarkup(createElement(WeekChart, { state: model.initialState(), week: '2026-12-07', onSelectDay() {}, ...props }));

test('WeekChart marks the shown day (not just today) so My day never implies the wrong day', () => {
  const html = render({ selected: '2026-12-12' });
  const pressed = [...html.matchAll(/aria-pressed="true"/g)];
  assert.equal(pressed.length, 1);
  assert.match(html, /class="chart-day[^"]*is-selected"[\s\S]*?aria-pressed="true"[^>]*>[^<]*<span>12<\/span>/);
  assert.equal([...html.matchAll(/aria-pressed="false"/g)].length, 6);
});

test('WeekChart without a selected day (weekly review) renders no pressed state', () => {
  const html = render({});
  assert.doesNotMatch(html, /aria-pressed/);
  assert.doesNotMatch(html, /is-selected/);
});
