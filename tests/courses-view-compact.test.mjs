import test from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { Window } from 'happy-dom';
import { initialState } from '../src/lib/model.ts';
import { loadComponent } from './helpers/load-tsx.mjs';

function setupDom() {
  const win = new Window({ url: 'http://localhost/' });
  const saved = new Map();
  const setGlobal = (key, value) => {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  };
  for (const key of ['HTMLElement', 'HTMLInputElement', 'Element', 'Node', 'Event', 'KeyboardEvent', 'MouseEvent']) {
    setGlobal(key, win[key]);
  }
  setGlobal('window', win);
  setGlobal('document', win.document);
  setGlobal('requestAnimationFrame', win.requestAnimationFrame.bind(win));
  setGlobal('cancelAnimationFrame', win.cancelAnimationFrame.bind(win));
  setGlobal('IS_REACT_ACT_ENVIRONMENT', true);

  return {
    win,
    async teardown() {
      for (const [key, desc] of saved) {
        if (desc) Object.defineProperty(globalThis, key, desc);
        else delete globalThis[key];
      }
      await win.happyDOM.close();
    },
  };
}

test('CoursesView: compact schedule launches fullscreen timetable modal and My Courses starts collapsed', async () => {
  const { win, teardown } = setupDom();
  const { createRoot } = await import('react-dom/client');
  const { default: CoursesView } = loadComponent('../src/components/CoursesView.tsx', import.meta.url);

  const state = {
    ...initialState(),
    scheduleSlots: [
      {
        id: 'slot-1',
        courseId: 'ss',
        weekday: 1,
        start: '09:30',
        end: '11:20',
        room: 'B104',
        kind: 'Ders',
        skippedTerm: false,
      },
    ],
  };

  let lastSaved = null;
  const host = win.document.createElement('div');
  win.document.body.appendChild(host);
  const root = createRoot(host);

  try {
    await act(async () => {
      root.render(
        createElement(CoursesView, {
          state,
          exams: [],
          examCard: () => null,
          onAddExam: () => {},
          onStudyCourse: () => {},
          onSaveState: async (next) => {
            lastSaved = next;
            return true;
          },
          photosSection: createElement('section', { 'data-testid': 'photos-marker' }),
          calendarSection: createElement('section', { 'data-testid': 'calendar-marker' }),
        }),
      );
    });

    // Page order: schedule launch -> photos -> exams -> my courses -> academic calendar
    const order = [...host.querySelectorAll('[data-testid]')].map((el) => el.getAttribute('data-testid'));
    assert.ok(order.indexOf('weekly-schedule-card') < order.indexOf('photos-marker'), 'photos should appear right under compact schedule');
    assert.ok(order.indexOf('photos-marker') < order.indexOf('exam-calendar-card'));
    assert.ok(order.indexOf('exam-calendar-card') < order.indexOf('my-courses-card'));
    assert.ok(order.indexOf('my-courses-card') < order.indexOf('calendar-marker'));

    // Schedule modal is closed initially and opens with one click
    assert.equal(host.querySelector('[data-testid="weekly-schedule-modal"]'), null);
    await act(async () => {
      host.querySelector('[data-testid="open-weekly-schedule-btn"]').click();
    });
    const modal = host.querySelector('[data-testid="weekly-schedule-modal"]');
    assert.ok(modal, 'fullscreen weekly schedule modal should open');

    // Clicking a class cell reveals bottom inspector with actions
    const cell = modal.querySelector('[data-slot-id="slot-1"]');
    assert.ok(cell, 'slot cell should render inside timetable grid');
    await act(async () => {
      cell.click();
    });
    const inspector = modal.querySelector('[data-testid="schedule-slot-inspector"]');
    assert.match(inspector.textContent, /Signals and Systems/);
    assert.match(inspector.textContent, /09:30–11:20/);

    // Triggering "Bu hafta çiz" calls onSaveState
    const skipBtn = [...inspector.querySelectorAll('button')].find((b) => b.textContent.includes('Bu hafta çiz'));
    assert.ok(skipBtn);
    await act(async () => {
      skipBtn.click();
    });
    assert.ok(lastSaved?.scheduleWeekSkips, 'skipping a slot updates scheduleWeekSkips');

    // Escape closes the modal
    await act(async () => {
      win.document.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    assert.equal(host.querySelector('[data-testid="weekly-schedule-modal"]'), null);

    // My Courses starts collapsed and expands to a compact list
    const coursesCard = host.querySelector('[data-testid="my-courses-card"]');
    const coursesToggle = host.querySelector('[data-testid="my-courses-toggle"]');
    assert.equal(coursesCard.hasAttribute('open'), false);
    assert.equal(coursesToggle.getAttribute('aria-expanded'), 'false');

    await act(async () => {
      coursesToggle.click();
    });
    assert.equal(coursesCard.hasAttribute('open'), true);
    assert.equal(coursesToggle.getAttribute('aria-expanded'), 'true');
    const rows = host.querySelectorAll('[data-testid="my-courses-list"] .course-row');
    assert.ok(rows.length >= 6, 'compact single-row list should render all active courses');
  } finally {
    await act(async () => root.unmount());
    await teardown();
  }
});

test('AcademicCalendarCard: starts collapsed with preview when populated and expands on click', async () => {
  const { win, teardown } = setupDom();
  const { createRoot } = await import('react-dom/client');
  const { default: AcademicCalendarCard } = loadComponent('../src/academic/AcademicCalendarCard.tsx', import.meta.url);

  const state = {
    ...initialState(),
    academicCalendar: {
      source: 'AGU 2026-27',
      events: [
        { id: 'ev-1', kind: 'holiday', label: 'Cumhuriyet Bayramı', start: '2099-10-29', end: '2099-10-29' },
      ],
    },
  };

  const host = win.document.createElement('div');
  win.document.body.appendChild(host);
  const root = createRoot(host);

  try {
    await act(async () => {
      root.render(
        createElement(AcademicCalendarCard, {
          state,
          onSave: async () => true,
        }),
      );
    });

    const card = host.querySelector('[data-testid="academic-calendar"]');
    const toggle = host.querySelector('[data-testid="academic-calendar-toggle"]');
    assert.equal(card.hasAttribute('open'), false);
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.match(toggle.textContent, /Cumhuriyet Bayramı/);

    await act(async () => {
      toggle.click();
    });
    assert.equal(card.hasAttribute('open'), true);
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(host.querySelectorAll('.calendar-events li').length, 1);
  } finally {
    await act(async () => root.unmount());
    await teardown();
  }
});
