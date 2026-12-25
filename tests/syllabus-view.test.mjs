import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadComponent } from './helpers/load-tsx.mjs';
import { demoState } from '../src/lib/demo.ts';
import { syllabusGradebook } from '../src/lib/grades-seed.ts';
import { stateWithExams } from './helpers/sample-exams.mjs';

const { default: GradesView } = loadComponent('../src/grades/GradesView.tsx', import.meta.url);
const { default: SyllabusPanel } = loadComponent('../src/grades/SyllabusPanel.tsx', import.meta.url);

const noop = async () => true;

test('GradesView renders the Not ortalaması | İzlence switch', () => {
  const html = renderToStaticMarkup(createElement(GradesView, { state: stateWithExams(), demo: true, onSave: noop }));
  assert.match(html, /data-testid="grades-switch"/);
  assert.match(html, /aria-pressed="true"[^>]*>Not ortalaması</);
  assert.match(html, /aria-pressed="false"[^>]*>İzlence</);
});

test('SyllabusPanel renders weeks, statuses, current-week highlight, open-past marker, weights and exams', () => {
  const base = demoState();
  // Add an open past week (week 1 -> open) and inspect at week 3 (2026-10-14, term starts 2026-09-28).
  const ss = structuredClone(base.syllabi.courses[0]);
  ss.weeks[0].status = 'open';
  const state = {
    ...base,
    gradebook: syllabusGradebook(),
    syllabi: { courses: [ss] },
  };
  const html = renderToStaticMarkup(
    createElement(SyllabusPanel, { state, onSave: noop, currentDate: '2026-10-14' }),
  );
  assert.match(html, /data-testid="syllabus-panel"/);
  // Course picker marks ss as having a syllabus.
  assert.match(html, /data-course="ss" data-has-syllabus="1"/);
  // Joined grade weights & pass rules from gradebook.
  assert.match(html, /Midterm %20/);
  assert.match(html, /Final %40/);
  assert.match(html, /Final ≥ 40/);
  assert.match(html, /Genel ≥ 50/);
  // Joined exams from state.exams.
  assert.match(html, /Proje · 14\. hafta/);
  // Current week (week 3) highlighted; week 1 (open & past) marked.
  assert.match(html, /data-week="3"[^>]*data-current="1"/);
  assert.match(html, /Bu hafta/);
  assert.match(html, /data-week="1"[^>]*data-open-past="1"/);
  assert.match(html, /Kayıt yok/);
  // Week 2 (different) reveals the actual field with its value.
  assert.match(html, /data-week="2" data-status="different"/);
  assert.match(html, /Gerçekte işlenen/);
  assert.match(html, /Sinyal özellikleri uzadı/);
  // Resources and note shown.
  assert.match(html, /Oppenheim/);
  assert.match(html, /Devam zorunlu/);
});

test('SyllabusPanel read-only mode disables inputs and action buttons, and missing gradebook shows hint', () => {
  const state = demoState();
  const html = renderToStaticMarkup(
    createElement(SyllabusPanel, { state, readOnly: true, onSave: noop, currentDate: '2026-10-14' }),
  );
  assert.match(html, /Bu ders için not ağırlığı yok/);
  // All text inputs, textareas, and status buttons inside the panel should be disabled.
  const inputs = html.match(/<input[^>]*>/g) ?? [];
  assert.ok(inputs.length >= 4, 'expected week and resource inputs');
  for (const tag of inputs) {
    assert.match(tag, /\bdisabled=""/, `expected disabled input: ${tag}`);
  }
  const statusBtns = html.match(/<button[^>]*class="syl-status-btn"[^>]*>/g) ?? [];
  assert.ok(statusBtns.length >= 4);
  for (const tag of statusBtns) {
    assert.match(tag, /\bdisabled=""/, `expected disabled status button: ${tag}`);
  }
  assert.match(html, /<button[^>]*disabled=""[^>]*>İzlenceyi kaydet<\/button>/);
});
