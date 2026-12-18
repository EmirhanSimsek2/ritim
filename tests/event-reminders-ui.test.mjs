import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DEFAULT_EVENT_REMINDERS } from '../src/lib/event-reminders.ts';
import { initialState } from '../src/lib/model.ts';
import { loadComponent } from './helpers/load-tsx.mjs';

const { default: EventRemindersSection } = loadComponent('../src/components/EventRemindersSection.tsx', import.meta.url);
const { default: ExamForm } = loadComponent('../src/tracker/ExamForm.tsx', import.meta.url);

const render = (prefs = DEFAULT_EVENT_REMINDERS, disabled = false) =>
  renderToStaticMarkup(createElement(EventRemindersSection, { prefs, onChange() {}, disabled }));

test('EventRemindersSection: master switch, three groups and pressed offset chips', () => {
  const html = render();
  assert.match(html, /data-testid="push-remind-toggle"/);
  assert.match(html, /Etkinlik hatırlatmaları/);
  for (const group of ['exam', 'assignment', 'lecture']) assert.match(html, new RegExp(`data-testid="reminder-group-${group}"`));
  const exam = html.match(/data-testid="reminder-group-exam".*?<\/div><\/div>/)[0];
  assert.match(exam, /aria-pressed="true"[^>]*>1 saat önce</);
  assert.match(exam, /aria-pressed="true"[^>]*>Önceki akşam</);
  assert.match(exam, /aria-pressed="false"[^>]*>15 dk önce</);
  // Lectures are off by default: their chips are disabled.
  const lecture = html.match(/data-testid="reminder-group-lecture".*?<\/div><\/div>/)[0];
  assert.match(lecture, /aria-pressed="true" disabled=""[^>]*>15 dk önce</);
});

test('EventRemindersSection: unselected chips lock at three offsets; everything locks when off', () => {
  const full = render({ ...DEFAULT_EVENT_REMINDERS, exam: { enabled: true, offsets: ['15m', '1h', 'eve'] } });
  const exam = full.match(/data-testid="reminder-group-exam".*?<\/div><\/div>/)[0];
  assert.match(exam, /aria-pressed="false" disabled=""[^>]*>30 dk önce</);
  assert.doesNotMatch(exam, /aria-pressed="true" disabled=""/);

  const off = render({ ...DEFAULT_EVENT_REMINDERS, enabled: false });
  assert.match(off, /type="number" min="12" max="23" disabled="" value="20"/);
  assert.doesNotMatch(off, /class="reminder-chip" aria-pressed="(true|false)">/);
});

test('ExamForm: optional time and kind fields, prefilled when editing', () => {
  const state = initialState();
  const blank = renderToStaticMarkup(createElement(ExamForm, { state, saving: false, submit() {}, onDelete() {} }));
  assert.match(blank, /type="time" name="time" value=""/);
  assert.match(blank, /<option value="" selected="">Adından tahmin et<\/option>/);
  assert.match(blank, /<option value="quiz">Quiz<\/option>/);

  const exam = { id: 'e', course: 'la', label: 'Quiz 3', start: '2026-12-21', end: '', note: '', source: 'x', time: '14:00', kind: 'quiz' };
  const edit = renderToStaticMarkup(createElement(ExamForm, { state, exam, saving: false, submit() {}, onDelete() {} }));
  assert.match(edit, /type="time" name="time" value="14:00"/);
  assert.match(edit, /<option value="quiz" selected="">Quiz<\/option>/);
});
