import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  DEFAULT_COURSES,
  DEFAULT_TERM,
  academicWeekForDate,
  activeCourses,
  activeSlotAt,
  activeTerm,
  isSlotSkipped,
  makeCourseId,
  resolveCourses,
  toggleSlotTermSkip,
  toggleSlotWeekSkip,
} from '../src/lib/academics.ts';
import { initialState, stateSchema } from '../src/lib/model.ts';
import { getPatch } from '../src/lib/patch.ts';
import worker from '../worker/index.ts';
import { digest } from '../worker/crypto.ts';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';
import { loadComponent } from './helpers/load-tsx.mjs';

test('dinamik dersler: varsayılan 6 ders korunur, yeni ders eklenir ve geçmiş ders arşivlenir', () => {
  const empty = initialState();
  assert.equal(resolveCourses(empty).length, 6);
  assert.deepEqual(
    resolveCourses(empty).map((c) => c.id),
    DEFAULT_COURSES.map((c) => c.id),
  );

  const custom = {
    ...empty,
    courses: [
      ...DEFAULT_COURSES.map((c) => (c.id === 'eng' ? { ...c, archived: true } : c)),
      { id: 'ee-302', name: 'Control Systems', code: 'EE 302', color: '#5e8f6e' },
    ],
  };
  assert.equal(stateSchema.safeParse(custom).success, true);
  assert.equal(resolveCourses(custom).length, 7);
  assert.equal(activeCourses(custom).some((c) => c.id === 'eng'), false);
  assert.equal(activeCourses(custom).some((c) => c.id === 'ee-302'), true);

  const id1 = makeCourseId('Control Systems', ['de']);
  assert.equal(id1, 'control-systems');
  assert.equal(makeCourseId('Control Systems', ['control-systems']), 'control-systems-2');
});

test('akademik hafta hesabı: ara haftalar ders haftası sayacını kaydırır ve resmi tatiller döner', () => {
  const term = {
    ...DEFAULT_TERM,
    weekOneStart: '2026-09-28',
    totalWeeks: 15,
    breakWeeks: [8],
    holidays: [{ date: '2026-10-29', label: 'Cumhuriyet Bayramı' }],
  };
  assert.equal(academicWeekForDate(term, '2026-09-27').week, null);
  assert.equal(academicWeekForDate(term, '2026-09-28').week, 1);
  assert.equal(academicWeekForDate(term, '2026-10-29').holiday, 'Cumhuriyet Bayramı');
  assert.equal(academicWeekForDate(term, '2026-10-29').week, 5);
  // 8. takvim haftası (2026-11-16) ara hafta
  const brk = academicWeekForDate(term, '2026-11-16');
  assert.equal(brk.isBreak, true);
  assert.equal(brk.week, null);
  // 9. takvim haftası (2026-11-23) → 8. ders haftası
  assert.equal(academicWeekForDate(term, '2026-11-23').week, 8);
});

test('iki seviyeli üstü çizme: bu hafta ve dönem boyu bağımsız çalışır ve geri alınır', () => {
  const slot = {
    id: 's1',
    courseId: 'de',
    weekday: 1,
    start: '09:30',
    end: '11:20',
    room: 'B104',
    kind: 'Ders',
    skippedTerm: false,
  };
  const week = '2026-12-07';

  assert.deepEqual(isSlotSkipped(slot, week, undefined), { skipped: false, reason: 'none' });
  const skips1 = toggleSlotWeekSkip(undefined, week, slot);
  assert.deepEqual(isSlotSkipped(slot, week, skips1), { skipped: true, reason: 'week' });
  const skips2 = toggleSlotWeekSkip(skips1, week, slot);
  assert.deepEqual(isSlotSkipped(slot, week, skips2), { skipped: false, reason: 'none' });
  assert.deepEqual(skips2, {});

  // Dönem boyu çiz, sonra tek bir hafta için geri aç ("attend")
  const [termSlot] = toggleSlotTermSkip([slot], 's1');
  assert.equal(termSlot.skippedTerm, true);
  assert.deepEqual(isSlotSkipped(termSlot, week, undefined), { skipped: true, reason: 'term' });
  const attendThisWeek = toggleSlotWeekSkip(undefined, week, termSlot);
  assert.deepEqual(isSlotSkipped(termSlot, week, attendThisWeek), { skipped: false, reason: 'none' });
  assert.deepEqual(isSlotSkipped(termSlot, '2026-12-14', attendThisWeek), { skipped: true, reason: 'term' });

  // activeSlotAt: o gün ve saatte eşleşen oturumu toleransla bulur
  assert.equal(activeSlotAt([slot], '2026-12-07', '09:40', week)?.id, 's1');
  assert.equal(activeSlotAt([slot], '2026-12-07', '15:00', week), null);
});

test('CoursesView: kompakt ders programı kartı, büyüyen tablo modalında dönem boyu boş rozeti ve Tarih ekle düğmesini render eder', () => {
  const { default: CoursesView } = loadComponent('../src/components/CoursesView.tsx', import.meta.url);
  const { default: WeeklyScheduleModal } = loadComponent('../src/components/WeeklyScheduleModal.tsx', import.meta.url);
  const state = {
    ...initialState(),
    scheduleSlots: [
      {
        id: 's1',
        courseId: 'de',
        weekday: 1,
        start: '09:30',
        end: '11:20',
        room: 'B104',
        kind: 'Ders',
        skippedTerm: true,
      },
    ],
  };
  const html = renderToStaticMarkup(
    createElement(CoursesView, {
      state,
      exams: state.exams,
      examCard: () => null,
      onAddExam: () => {},
      onStudyCourse: () => {},
      onSaveState: async () => true,
    }),
  );
  assert.match(html, /data-testid="weekly-schedule-card"/);
  assert.match(html, /Haftalık ders programı/);
  assert.match(html, /Differential Equations/);
  assert.match(html, /Tarih ekle/);

  const modalHtml = renderToStaticMarkup(
    createElement(WeeklyScheduleModal, {
      open: true,
      onClose: () => {},
      state,
      allCourses: resolveCourses(state),
      liveCourses: activeCourses(state),
      term: activeTerm(state),
      slots: state.scheduleSlots,
      scheduleWeek: '2026-12-07',
      onChangeWeek: () => {},
      locked: false,
      formError: '',
      onClearError: () => {},
      onToggleWeekSkip: async () => {},
      onToggleTermSkip: async () => {},
      onDeleteSlot: async () => {},
      onAddSlot: async () => true,
    }),
  );
  assert.match(modalHtml, /data-testid="weekly-schedule-modal"/);
  assert.match(modalHtml, /data-skipped="term"/);
  assert.match(modalHtml, /Dönem boyu boş/);
});

test('Worker PUT /api/state: eski istemci courses/terms/scheduleSlots alanlarını göndermese de korur', async () => {
  const { DB, close } = sqliteD1();
  try {
  const key = 'a'.repeat(40);
  const env = { DB, LOGIN_KEY_HASH: await digest(key), ASSETS: { fetch: async () => new Response('ok') } };
  const origin = 'https://ritim.test';

  const loginRes = await worker.fetch(
    new Request(`${origin}/api/login`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ key }),
    }),
    env,
  );
  assert.equal(loginRes.status, 200);
  const cookie = loginRes.headers.get('set-cookie').split(';')[0];

  const get1 = await worker.fetch(new Request(`${origin}/api/state`, { headers: { cookie } }), env);
  const body1 = await get1.json();

  const withSchedule = {
    ...body1.data,
    courses: [...DEFAULT_COURSES, { id: 'ee302', name: 'Control Systems', code: 'EE 302', color: '#5e8f6e' }],
    terms: [DEFAULT_TERM],
    scheduleSlots: [
      { id: 'slot-1', courseId: 'ee302', weekday: 2, start: '10:00', end: '12:00', room: 'A101', kind: 'Ders', skippedTerm: false },
    ],
    scheduleWeekSkips: { '2026-12-07': { 'slot-1': 'skip' } },
  };
  const put1 = await worker.fetch(
    new Request(`${origin}/api/state`, {
      method: 'PUT',
      headers: { origin, cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ revision: body1.revision, patch: getPatch(body1.data, withSchedule) }),
    }),
    env,
  );
  assert.equal(put1.status, 200);
  const res1 = await put1.json();

  // Eski istemci (courses/terms/scheduleSlots/scheduleWeekSkips alanları olmadan) config gönderiyor:
  const { entries: _e, days: _d, habitDays: _h, courses: _c, terms: _t, scheduleSlots: _s, scheduleWeekSkips: _k, ...legacyConfig } = withSchedule;
  legacyConfig.activities = [...legacyConfig.activities, 'Koşu'];
  const put2 = await worker.fetch(
    new Request(`${origin}/api/state`, {
      method: 'PUT',
      headers: { origin, cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ revision: res1.revision, patch: { config: legacyConfig } }),
    }),
    env,
  );
  assert.equal(put2.status, 200);

  const get2 = await worker.fetch(new Request(`${origin}/api/state`, { headers: { cookie } }), env);
  const body2 = await get2.json();
  assert.equal(body2.data.courses.some((c) => c.id === 'ee302'), true, 'eski istemci courses alanını silmemeli');
  assert.equal(body2.data.terms.length, 1, 'eski istemci terms alanını silmemeli');
  assert.equal(body2.data.scheduleSlots.length, 1, 'eski istemci scheduleSlots alanını silmemeli');
  assert.equal(body2.data.scheduleWeekSkips['2026-12-07']['slot-1'], 'skip', 'eski istemci scheduleWeekSkips alanını silmemeli');
  } finally {
    close();
  }
});
