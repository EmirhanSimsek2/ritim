import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement, useState } from 'react';
import { initialState } from '../src/lib/model.ts';
import { activeCourses, activeTerm, resolveCourses } from '../src/lib/academics.ts';
import { loadComponent } from './helpers/load-tsx.mjs';
import { mountInDom } from './helpers/happy-dom-root.mjs';

async function waitForTick(act) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

test('CoursesView: compact schedule launches lazy timetable modal, resets week, isolates errors, and expands My Courses', async () => {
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
  const dom = await mountInDom(CoursesView, {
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
  });

  try {
    const { host, win, click, key, act } = dom;

    // Page order: schedule launch -> photos -> exams -> my courses -> academic calendar
    const order = [...host.querySelectorAll('[data-testid]')].map((el) => el.getAttribute('data-testid'));
    assert.ok(order.indexOf('weekly-schedule-card') < order.indexOf('photos-marker'));
    assert.ok(order.indexOf('photos-marker') < order.indexOf('exam-calendar-card'));
    assert.ok(order.indexOf('exam-calendar-card') < order.indexOf('my-courses-card'));
    assert.ok(order.indexOf('my-courses-card') < order.indexOf('calendar-marker'));

    // Open lazy weekly schedule modal
    assert.equal(host.querySelector('[data-testid="weekly-schedule-modal"]'), null);
    await click(host.querySelector('[data-testid="open-weekly-schedule-btn"]'));
    await waitForTick(act);

    const modal = host.querySelector('[data-testid="weekly-schedule-modal"]');
    assert.ok(modal, 'fullscreen weekly schedule modal should open');

    // Navigate to next week, close, and reopen -> must reset back to current week
    const initialRange = modal.querySelector('.sched-modal-weekbar strong').textContent;
    await click(modal.querySelector('button[aria-label*="Sonraki"]'));
    assert.notEqual(modal.querySelector('.sched-modal-weekbar strong').textContent, initialRange);

    await key(win.document, 'Escape');
    assert.equal(host.querySelector('[data-testid="weekly-schedule-modal"]'), null);

    await click(host.querySelector('[data-testid="open-weekly-schedule-btn"]'));
    await waitForTick(act);
    const modalAgain = host.querySelector('[data-testid="weekly-schedule-modal"]');
    assert.equal(modalAgain.querySelector('.sched-modal-weekbar strong').textContent, initialRange);

    // Live region is mounted and empty before any cell is selected
    const liveRegion = modalAgain.querySelector('[data-testid="schedule-inspector-live"]');
    assert.ok(liveRegion, 'live region must be mounted before first selection');
    assert.equal(liveRegion.getAttribute('aria-live'), 'polite');
    assert.equal(liveRegion.textContent, '');

    // Click slot cell -> inspector opens and live region announces course + time
    const cell = modalAgain.querySelector('[data-slot-id="slot-1"]');
    assert.ok(cell);
    assert.match(cell.getAttribute('aria-label'), /Pzt/);
    await click(cell);

    const inspector = modalAgain.querySelector('[data-testid="schedule-slot-inspector"]');
    const inspectorText = inspector.querySelector('.sched-inspector-text');
    assert.equal(inspector.getAttribute('aria-live'), null);
    assert.equal(inspectorText.getAttribute('aria-live'), null);
    assert.match(liveRegion.textContent, /Signals and Systems/);
    assert.match(liveRegion.textContent, /09:30–11:20/);
    assert.match(inspector.textContent, /Signals and Systems/);
    assert.match(inspector.textContent, /09:30–11:20/);

    // Dismissing inspector returns focus to the cell (never drops to body)
    const dismissBtn = inspector.querySelector('button[aria-label="Kapat"]');
    await click(dismissBtn);
    assert.equal(win.document.activeElement, cell);

    // Re-select and trigger "Bu hafta çiz"
    await click(cell);
    const skipBtn = [...inspector.querySelectorAll('button')].find((b) => b.textContent.includes('Bu hafta çiz'));
    await click(skipBtn);
    assert.ok(lastSaved?.scheduleWeekSkips);

    // Trigger invalid slot form error -> stays inside modal, does not leak to exam card after close
    const prevFormData = globalThis.FormData;
    globalThis.FormData = win.FormData;
    try {
      await click(modalAgain.querySelector('.sched-modal-add-btn'));
      const slotForm = modalAgain.querySelector('form.sched-modal-form');
      slotForm.querySelector('input[name="start"]').value = '14:00';
      slotForm.querySelector('input[name="end"]').value = '12:00';
      await act(async () => {
        slotForm.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
      });
      assert.ok(modalAgain.querySelector('.error-banner'), 'slot error shows inside modal');
      assert.equal(host.querySelector('[data-testid="exam-calendar-card"] .error-banner'), null);
    } finally {
      globalThis.FormData = prevFormData;
    }

    await key(win.document, 'Escape');
    assert.equal(host.querySelector('[data-testid="exam-calendar-card"] .error-banner'), null);

    // My Courses starts collapsed and opens natively via details toggle
    const coursesCard = host.querySelector('[data-testid="my-courses-card"]');
    const coursesToggle = host.querySelector('[data-testid="my-courses-toggle"]');
    assert.equal(coursesCard.hasAttribute('open'), false);
    await click(coursesToggle);
    assert.equal(coursesCard.hasAttribute('open'), true);
    assert.ok(host.querySelectorAll('[data-testid="my-courses-list"] .course-row').length >= 6);
  } finally {
    await dom.cleanup();
  }
});

test('WeeklyScheduleModal renders visible half-day holiday and make-up day notices without tooltips', async () => {
  const { default: WeeklyScheduleModal } = loadComponent('../src/components/WeeklyScheduleModal.tsx', import.meta.url);
  // Week of 2026-10-26: Wed 2026-10-28 half-day holiday from 13:00, Sat 2026-10-31 make-up for Mon 2026-10-26
  const state = {
    ...initialState(),
    scheduleSlots: [
      { id: 'mon-1', courseId: 'ss', weekday: 1, start: '09:30', end: '11:20', room: 'B104', kind: 'Ders', skippedTerm: false },
      { id: 'wed-1', courseId: 'de', weekday: 3, start: '14:00', end: '15:30', room: 'A101', kind: 'Ders', skippedTerm: false },
    ],
    academicCalendar: {
      source: 'AGU 2026-27',
      events: [
        { id: 'h-half', kind: 'holiday', label: 'Cumhuriyet Bayramı arifesi', start: '2026-10-28', end: '2026-10-28', fromTime: '13:00' },
        { id: 'm-sat', kind: 'makeup', label: 'Telafi', start: '2026-10-31', end: '2026-10-31', makeupFor: '2026-10-26' },
      ],
    },
  };

  const dom = await mountInDom(WeeklyScheduleModal, {
    open: true,
    onClose: () => {},
    state,
    allCourses: resolveCourses(state),
    liveCourses: activeCourses(state),
    term: activeTerm(state),
    slots: state.scheduleSlots,
    scheduleWeek: '2026-10-26',
    onChangeWeek: () => {},
    locked: false,
    formError: '',
    onClearError: () => {},
    onToggleWeekSkip: async () => {},
    onToggleTermSkip: async () => {},
    onDeleteSlot: async () => {},
    onAddSlot: async () => true,
  });

  try {
    const { host } = dom;
    const notices = host.querySelector('[data-testid="schedule-week-notices"]');
    assert.ok(notices, 'visible notices strip must render for holidays and make-up days');
    assert.match(notices.textContent, /Cumhuriyet Bayramı arifesi \(13:00 sonrası\)/);
    assert.match(notices.textContent, /Telafi: Pzt/);

    const holidayTag = host.querySelector('[data-testid="schedule-day-holiday"]');
    assert.match(holidayTag.textContent, /½ 13:00/);

    const makeupCell = host.querySelector('[data-makeup-slot="mon-1"]');
    assert.ok(makeupCell, 'make-up slot appears in Saturday column');
    assert.match(makeupCell.getAttribute('aria-label'), /Telafi/);
  } finally {
    await dom.cleanup();
  }
});

test('AcademicCalendarCard: stays open after saving first event and toggles cleanly when populated', async () => {
  const { default: AcademicCalendarCard } = loadComponent('../src/academic/AcademicCalendarCard.tsx', import.meta.url);

  function StatefulHarness() {
    const [st, setSt] = useState(() => initialState());
    return createElement(AcademicCalendarCard, {
      state: st,
      onSave: async (patch) => {
        setSt((prev) => ({ ...prev, ...patch }));
        return true;
      },
    });
  }

  const dom = await mountInDom(StatefulHarness, {});
  const prevFormData = globalThis.FormData;
  globalThis.FormData = dom.win.FormData;
  try {
    const { host, win, click, act } = dom;
    const card = host.querySelector('[data-testid="academic-calendar"]');
    assert.equal(card.hasAttribute('open'), true, 'empty calendar starts open');

    // Add first event -> card must STAY open so user sees what they just added
    const addBtn = [...host.querySelectorAll('button')].find((b) => b.textContent.includes('Etkinlik ekle'));
    await click(addBtn);
    const form = host.querySelector('[data-testid="calendar-event-editor"]');
    form.querySelector('input[name="label"]').value = 'Yeni Tatil';
    form.querySelector('input[name="start"]').value = '2099-10-29';
    form.querySelector('input[name="end"]').value = '2099-10-29';
    await act(async () => {
      form.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
    });
    assert.equal(card.hasAttribute('open'), true, 'calendar must stay open after adding first event');
    assert.equal(host.querySelectorAll('.calendar-events li').length, 1);

    // Toggling summary collapses the populated card
    await click(host.querySelector('[data-testid="academic-calendar-toggle"]'));
    assert.equal(card.hasAttribute('open'), false);
  } finally {
    globalThis.FormData = prevFormData;
    await dom.cleanup();
  }
});

test('AcademicCalendarCard: starts collapsed with preview when populated and expands on click', async () => {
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

  const dom = await mountInDom(AcademicCalendarCard, {
    state,
    onSave: async () => true,
  });
  try {
    const { host, click } = dom;
    const card = host.querySelector('[data-testid="academic-calendar"]');
    const toggle = host.querySelector('[data-testid="academic-calendar-toggle"]');
    assert.equal(card.hasAttribute('open'), false);
    assert.match(toggle.textContent, /Cumhuriyet Bayramı/);
    assert.match(toggle.querySelector('.collapsible-preview').textContent, /Cumhuriyet Bayramı/);

    await click(toggle);
    assert.equal(card.hasAttribute('open'), true);
    assert.equal(host.querySelectorAll('.calendar-events li').length, 1);
  } finally {
    await dom.cleanup();
  }
});

test('CoursePhotosSection: gallery collapses on narrow viewport and resets stale week filter after deleting last photo in week', async () => {
  const { default: CoursePhotosSection } = loadComponent('../src/components/CoursePhotosSection.tsx', import.meta.url);

  const photos = [
    {
      id: 'aaaaaaaa-0000-4000-8000-000000000001',
      courseId: 'ss',
      termId: 'fall-2026',
      week: 3,
      takenDate: '2026-12-01',
      takenAt: 1,
      mime: 'image/jpeg',
      bytes: 8,
      caption: 'Week 3 board',
      createdAt: 1,
    },
    {
      id: 'aaaaaaaa-0000-4000-8000-000000000002',
      courseId: 'de',
      termId: 'fall-2026',
      week: 4,
      takenDate: '2026-12-08',
      takenAt: 2,
      mime: 'image/jpeg',
      bytes: 8,
      caption: 'Week 4 board',
      createdAt: 2,
    },
  ];

  const prevFetch = globalThis.fetch;
  const deletes = [];
  globalThis.fetch = async (url, init) => {
    if (init?.method === 'DELETE') {
      deletes.push(String(url));
      return new Response('{}', { status: 200 });
    }
    assert.match(String(url), /^\/api\/course-photos/);
    return new Response(JSON.stringify({ photos }), { headers: { 'Content-Type': 'application/json' } });
  };

  function NarrowViewportHarness() {
    window.happyDOM.setInnerWidth(390);
    return createElement(CoursePhotosSection, { state: initialState() });
  }

  const dom = await mountInDom(NarrowViewportHarness, {});
  try {
    const { host, win, click, act } = dom;
    await waitForTick(act);

    const toggle = host.querySelector('[data-testid="course-photos-gallery-toggle"]');
    assert.ok(toggle);
    assert.equal(toggle.getAttribute('aria-expanded'), 'false', 'gallery starts collapsed on narrow viewport');
    assert.equal(host.querySelector('.course-photo-grid'), null);

    // Open gallery
    await click(toggle);
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(host.querySelectorAll('.course-photo-tile').length, 2);

    // Filter to Week 3, then delete the only photo in Week 3 -> filter must recover to 'all' and show Week 4 photo
    const weekSelect = host.querySelector('select[aria-label="Hafta"]');
    await act(async () => {
      weekSelect.value = '3';
      weekSelect.dispatchEvent(new win.Event('change', { bubbles: true }));
    });
    assert.equal(host.querySelectorAll('.course-photo-tile').length, 1);

    // Deleting is permanent on the server, so it asks first: Cancel and Escape send nothing.
    const confirmBox = () => host.querySelector('[data-testid="course-photo-delete-confirm"]');
    const trash = host.querySelector('button[aria-label="Fotoğrafı sil"]');
    await click(trash);
    assert.equal(confirmBox().getAttribute('role'), 'alertdialog');
    assert.equal(win.document.activeElement.textContent, 'İptal', 'focus starts on Cancel');
    await click(win.document.activeElement);
    assert.equal(confirmBox(), null);
    assert.equal(win.document.activeElement, trash);
    await click(trash);
    await dom.key(win.document.activeElement, 'Escape');
    assert.equal(confirmBox(), null);
    assert.deepEqual(deletes, []);
    assert.equal(host.querySelectorAll('.course-photo-tile').length, 1);

    await click(trash);
    await click(host.querySelector('[data-testid="course-photo-delete-yes"]'));
    await waitForTick(act);
    assert.deepEqual(deletes, ['/api/course-photos/aaaaaaaa-0000-4000-8000-000000000001']);
    assert.equal(host.querySelectorAll('.course-photo-tile').length, 1, 'remaining Week 4 photo should be visible');
    assert.match(host.textContent, /Week 4 board/);
  } finally {
    globalThis.fetch = prevFetch;
    await dom.cleanup();
  }
});

test('CoursesView: hides past exams behind a collapsed details section while keeping upcoming exams visible', async () => {
  const { default: CoursesView } = loadComponent('../src/components/CoursesView.tsx', import.meta.url);
  const exams = [
    { id: 'past-1', course: 'de', label: 'Vize', start: '2020-01-10', end: '', note: 'Old exam', source: 'syllabus' },
    { id: 'future-1', course: 'ss', label: 'Final', start: '2099-06-10', end: '', note: 'Upcoming final', source: 'syllabus' },
  ];

  const dom = await mountInDom(CoursesView, {
    state: initialState(),
    exams,
    examCard: (e) => createElement('div', { 'data-exam-id': e.id }, e.label),
    onAddExam: () => {},
    onStudyCourse: () => {},
  });

  try {
    const { host } = dom;
    const upcomingList = host.querySelector('[data-testid="upcoming-exams-list"]');
    assert.ok(upcomingList);
    assert.ok(upcomingList.querySelector('[data-exam-id="future-1"]'), 'upcoming exam stays in primary list');
    assert.equal(upcomingList.querySelector('[data-exam-id="past-1"]'), null, 'past exam must not appear in upcoming list');

    const pastDetails = host.querySelector('[data-testid="past-exams-details"]');
    assert.ok(pastDetails, 'past exams move into collapsible section');
    assert.equal(pastDetails.hasAttribute('open'), false, 'past exams section starts collapsed');
    assert.ok(pastDetails.querySelector('[data-exam-id="past-1"]'), 'past exam remains accessible inside details');
  } finally {
    await dom.cleanup();
  }
});
