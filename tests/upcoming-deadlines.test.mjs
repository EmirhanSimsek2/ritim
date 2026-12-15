import test from 'node:test';
import assert from 'node:assert/strict';
import { collectExtraDeadlines } from '../src/lib/upcoming-deadlines.ts';
import { extractOpenTasks } from '../src/notes/detail.ts';
import { missingGradeCourses, syncCanvasIdsToCourses } from '../src/lib/grades.ts';
import { clearCustomSurfaces, hasCustomSurfaceOverride, STUDIO_PRESETS } from '../src/lib/custom-theme.ts';

test('collectExtraDeadlines merges open project due dates and unsubmitted Canvas assignments chronologically', () => {
  const courses = [{ id: 'ss', name: 'Signals and Systems', code: 'EE 204', color: '#4583b8' }];
  const projects = [
    { id: 'p1', name: 'Term Report', note: '', status: 'active', kind: 'school', courseId: 'ss', dueDate: '2026-12-20', parts: [], createdAt: 1, updatedAt: 1 },
    { id: 'p2', name: 'Old Project', note: '', status: 'active', kind: 'school', dueDate: '2026-12-10', parts: [], createdAt: 1, updatedAt: 1 },
    { id: 'p3', name: 'Done Project', note: '', status: 'done', kind: 'school', dueDate: '2026-12-22', parts: [], createdAt: 1, updatedAt: 1 },
  ];
  const canvasCourses = [
    {
      id: 10,
      code: 'MATH 207',
      name: 'Differential Equations',
      items: [
        { id: '1', name: 'HW 5', group: 'HW', score: null, max: 10, excused: false, missing: false, submitted: false, due: '2026-12-18 23:59' },
        { id: '2', name: 'HW 4', group: 'HW', score: null, max: 10, excused: false, missing: false, submitted: true, due: '2026-12-19 23:59' },
        { id: '3', name: 'HW 3', group: 'HW', score: 9, max: 10, excused: false, missing: false, submitted: false, due: '2026-12-21 23:59' },
        { id: '4', name: 'HW 2', group: 'HW', score: null, max: 10, excused: false, missing: false, submitted: false, due: '2026-12-12 23:59' },
      ],
    },
  ];
  const items = collectExtraDeadlines({ projects, canvasCourses, courses, todayDate: '2026-12-15' });
  assert.deepEqual(
    items.map((i) => [i.kind, i.title, i.date, i.time, i.subtitle]),
    [
      ['canvas', 'HW 5', '2026-12-18', '23:59', 'MATH 207'],
      ['project', 'Term Report', '2026-12-20', '', 'Signals and Systems'],
    ],
  );
});

test('extractOpenTasks collects only unchecked TipTap task items in order without duplicates', () => {
  const doc = {
    type: 'doc',
    content: [
      {
        type: 'taskList',
        content: [
          { type: 'taskItem', attrs: { checked: true }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Done step' }] }] },
          { type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Test MOSFET gate' }] }] },
          { type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Test MOSFET gate' }] }] },
          { type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Measure ripple' }] }] },
        ],
      },
    ],
  };
  assert.deepEqual(extractOpenTasks(doc), ['Test MOSFET gate', 'Measure ripple']);
});

test('missingGradeCourses & syncCanvasIdsToCourses keep Courses and Gradebook linked by normalized code', () => {
  const courses = [
    { id: 'ss', name: 'Signals and Systems', code: 'EE 204', color: '#4583b8' },
    { id: 'ctrl', name: 'Control Systems', code: 'EE 302', color: '#389789' },
    { id: 'old', name: 'Archived Course', code: 'EE 100', color: '#7b6fd4', archived: true },
  ];
  const book = {
    courses: [
      {
        id: 'ee-204',
        code: 'EE204',
        name: 'Signals',
        canvasCourseId: 42,
        components: [],
        items: [],
        canvasMap: {},
        rules: [],
        note: '',
        unconfirmed: false,
        source: '',
      },
    ],
  };
  const missing = missingGradeCourses(courses, book);
  assert.deepEqual(missing.map((c) => [c.id, c.code]), [['ctrl', 'EE 302']]);

  const synced = syncCanvasIdsToCourses(courses, book);
  assert.ok(synced);
  assert.equal(synced.find((c) => c.id === 'ss')?.canvasCourseId, 42);
  assert.equal(syncCanvasIdsToCourses(synced, book), null, 'idempotent when already synced');
});

test('Theme Studio surface override helpers preserve ambient orbs while releasing bg/paper', () => {
  const preset = STUDIO_PRESETS[0].config;
  assert.equal(hasCustomSurfaceOverride(preset), true);
  const released = clearCustomSurfaces(preset);
  assert.equal(hasCustomSurfaceOverride(released), false);
  assert.equal(released.enabled, true);
  assert.equal(released.stops.length, preset.stops.length);
  assert.equal(released.bg, null);
  assert.equal(released.paper, null);
});
