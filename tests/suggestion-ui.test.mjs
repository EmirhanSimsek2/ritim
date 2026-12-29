import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DEFAULT_COURSES, hasCourseOnDays, skipCourseSlotsOnDays } from '../src/lib/academics.ts';
import { isPastSuggestion, planDayChoices, suggestionButtons, suggestionUrl } from '../src/lib/mail-actions.ts';
import { today, shiftDate } from '../src/lib/model.ts';
import { placeFromText } from '../src/lib/suggestion-place.ts';
import { collectExtraDeadlines, withoutListedExams } from '../src/lib/upcoming-deadlines.ts';
import { placeFromSearch, suggestionFromSearch } from '../src/tracker/tab-url.ts';
import { fetchCanvasGrades } from '../worker/canvas-grades.ts';
import { loadComponent } from './helpers/load-tsx.mjs';

const { default: Card } = loadComponent('../src/components/MailSuggestionsCard.tsx', import.meta.url);
const { default: PushSettings } = loadComponent('../src/components/PushSettings.tsx', import.meta.url);
const { default: MailSyncSettings } = loadComponent('../src/components/MailSyncSettings.tsx', import.meta.url);
const { default: StatusCard } = loadComponent('../src/components/NotificationStatusCard.tsx', import.meta.url);

const base = {
  id: 's', kind: 'exam', urgency: 'high', courseId: 'de', title: 'Midterm 2', summary: '', startDate: '2099-12-10', endDate: null,
  startTime: null, sender: '', subject: '', receivedAt: 1, status: 'pending', createdAt: 1, resolvedAt: null, source: 'canvas', link: null,
};
const card = (suggestions, props = {}) =>
  renderToStaticMarkup(
    createElement(Card, {
      suggestions, courses: DEFAULT_COURSES, onAddExam() {}, onAddTime() {}, onAddNote() {}, onDismiss() {}, onCrossDay() {},
      onCrossWeek() {}, onOpenProject() {}, onAddToPlan() {}, onUndo() {}, ...props,
    }),
  );

// O11: 2026-12-10 is a Thursday, 2026-12-11 a Friday

test('cancellation: only the cancelled day is crossed out, a range takes its own days', () => {
  const slots = [
    { id: 'thu', courseId: 'de', weekday: 4, skippedTerm: false },
    { id: 'thu2', courseId: 'de', weekday: 4, skippedTerm: true },
    { id: 'fri', courseId: 'de', weekday: 5, skippedTerm: false },
    { id: 'mon', courseId: 'de', weekday: 1, skippedTerm: false },
    { id: 'other', courseId: 'la', weekday: 4, skippedTerm: false },
  ];
  const before = { '2026-12-07': { thu2: 'attend', other: 'skip' } };
  const one = skipCourseSlotsOnDays(before, slots, 'de', '2026-12-10');
  assert.deepEqual(one, { skips: { '2026-12-07': { other: 'skip', thu: 'skip' } }, count: 2 });
  assert.deepEqual(before, { '2026-12-07': { thu2: 'attend', other: 'skip' } }, 'the saved marks are not changed in place');
  assert.deepEqual(skipCourseSlotsOnDays(undefined, slots, 'de', '2026-12-11', '2026-12-14'), {
    skips: { '2026-12-07': { fri: 'skip' }, '2026-12-14': { mon: 'skip' } },
    count: 2,
  });
  assert.deepEqual(skipCourseSlotsOnDays(undefined, slots, 'de', '2026-12-13'), { skips: {}, count: 0 });
  assert.equal(hasCourseOnDays(slots, 'de', '2026-12-13'), false, 'Sunday');
  assert.equal(hasCourseOnDays(slots, 'de', '2026-12-13', '2026-12-10'), false, 'a reversed range is its first day');
});

// Suggestion 1

test('one main button per kind; the week is offered only when no day is named', () => {
  const slots = [{ id: 'thu', courseId: 'de', weekday: 4 }];
  const main = (patch) => suggestionButtons({ ...base, ...patch }, slots);
  assert.equal(main({})[0], 'add-exam');
  assert.equal(main({ kind: 'deadline' })[0], 'add-to-plan');
  assert.equal(main({ kind: 'announcement' })[0], 'add-note');
  assert.deepEqual(main({ kind: 'cancellation' }), ['cross-day', 'add-note', 'add-exam']);
  assert.deepEqual(main({ kind: 'cancellation', startDate: null }), ['add-note', 'cross-week', 'add-exam']);
  assert.deepEqual(main({ kind: 'cancellation', startDate: '2099-12-11' }), ['add-note', 'add-exam'], 'no class that day');
  assert.deepEqual(main({ kind: 'cancellation', courseId: null }), ['add-note', 'add-exam']);

  const html = card([{ ...base, kind: 'deadline' }]);
  assert.equal((html.match(/class="button primary"/g) ?? []).length, 1);
  assert.match(html, /class="button primary" data-mail-action="add-to-plan"/);
  const more = html.slice(html.indexOf('mail-more-list'));
  for (const action of ['add-exam', 'open-project', 'add-note', 'dismiss']) assert.match(more, new RegExp(`data-mail-action="${action}"`));
});

// Suggestion 2

test('place: room codes and named rooms, never course codes or assignment names', () => {
  assert.equal(placeFromText("Sınav B204 salonunda 14:00'te."), 'B204');
  assert.equal(placeFromText("15:00'de A102'de yapılacak."), 'A102');
  assert.equal(placeFromText('Room F0A33, 13:00'), 'F0A33');
  assert.equal(placeFromText('Sınav amfi 2 içinde.'), 'amfi 2');
  assert.equal(placeFromText('', 'Midterm in Room 12'), 'Room 12');
  assert.equal(placeFromText('The makeup exam will be held tomorrow in BA09.'), 'BA09');
  assert.equal(placeFromText('It will start at 9:15 AM in my office (BA 130).'), 'BA 130');
  for (const text of ['BA 201 final', 'EE201 quiz', 'MATH 207 final', 'Lab 3 raporu', 'ENG101 essay', 'HW-12 teslimi', 'COVID-19', '3. sınıf öğrencileri', '']) {
    assert.equal(placeFromText(text), null, text);
  }
});

test('card: time and place have their own line; a missing time can be added, a missing place is said', () => {
  const full = card([{ ...base, startTime: '14:00', summary: 'B204 salonunda.' }]);
  assert.match(full, /mail-date-tag">[^<]+ · 14:00</);
  assert.match(full, /data-testid="mail-suggestion-place">.*?B204<\/span>/);
  assert.doesNotMatch(full, /Saat yok|Yer yazılmamış/);
  const bare = card([base]);
  assert.match(bare, /Saat yok, ekle/);
  assert.match(bare, /Yer yazılmamış/);
  assert.match(card([{ ...base, startDate: null }]), /Tarih yok, ekle/);
  assert.doesNotMatch(card([{ ...base, kind: 'announcement' }]), /Saat yok|Yer yazılmamış/);
});

// Suggestion 7

test('past suggestions: folded, not urgent, not counted; the last day itself is not past', () => {
  const s = (startDate, endDate = null) => ({ startDate, endDate });
  assert.equal(isPastSuggestion(s('2026-12-10'), '2026-12-10'), false);
  assert.equal(isPastSuggestion(s('2026-12-10'), '2026-12-11'), true);
  assert.equal(isPastSuggestion(s('2026-12-10', '2026-12-12'), '2026-12-11'), false);
  assert.equal(isPastSuggestion(s(null), '2026-12-11'), false);

  const old = { ...base, id: 'old', startDate: shiftDate(today(), -1), title: 'Dünkü sınav' };
  const html = card([base, old]);
  const [open, folded] = html.split('data-testid="mail-past"');
  assert.match(open, /Onayını bekleyen 1 öneri/);
  assert.match(open, /mail-suggestion-item urgent/);
  assert.match(folded, /Günü geçmiş öneriler \(1\)/);
  assert.match(folded, /Dünkü sınav/);
  assert.doesNotMatch(folded, /urgent/);
});

// Suggestion 6

test('plan day: today, tomorrow and the day before the due date, never after it', () => {
  assert.deepEqual(planDayChoices('2026-12-10', '2026-12-18'), ['2026-12-10', '2026-12-11', '2026-12-17']);
  assert.deepEqual(planDayChoices('2026-12-10', '2026-12-12'), ['2026-12-10', '2026-12-11']);
  assert.deepEqual(planDayChoices('2026-12-10', '2026-12-10'), ['2026-12-10']);
  assert.deepEqual(planDayChoices('2026-12-10', null), ['2026-12-10', '2026-12-11']);
  assert.deepEqual(planDayChoices('2026-12-10', '2026-12-01'), ['2026-12-10', '2026-12-11']);
});

// Suggestion 5 and O8

test('push address: opens the Courses page at the card; a broken id is ignored', () => {
  const id = '0be7fcae-2dfa-4347-9a00-037adb7eb8cb';
  const { search } = new URL(suggestionUrl(id), 'https://ritim.example');
  assert.deepEqual([placeFromSearch(search), suggestionFromSearch(search)], ['courses', id]);
  assert.equal(suggestionFromSearch('?bolum=dersler'), null);
  assert.equal(suggestionFromSearch('?oneri=%3Cimg%3E'), null);
  assert.match(card([{ ...base, id }], { focus: { id, nonce: 0 } }), /class="mail-suggestion-item urgent highlighted"/);
});

test('service worker: a tapped notification never replaces the focus window', async () => {
  const origin = 'https://ritim.example';
  const listeners = {};
  const opened = [];
  let clients = [];
  const context = vm.createContext({
    self: {
      location: new URL(origin),
      addEventListener: (type, fn) => (listeners[type] = fn),
      clients: { matchAll: async () => clients, openWindow: async (url) => opened.push(url) },
    },
    URL, Promise, Set,
  });
  vm.runInContext(readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), context);
  const client = (path) => {
    const self = { url: origin + path, went: null, focused: 0, focus: async () => self.focused++, navigate: async (url) => ((self.went = url), self) };
    return self;
  };
  const tap = async () => {
    let done;
    listeners.notificationclick({ notification: { data: { url: '/?bolum=dersler&oneri=a' }, close() {} }, waitUntil: (p) => (done = p) });
    await done;
  };
  const timer = client('/odak');
  const oldTimer = client('/?bolum=odak&pencere=mini');
  const app = client('/?bolum=odak');
  clients = [timer, oldTimer, app];
  await tap();
  assert.deepEqual([timer.went, timer.focused, oldTimer.went, app.went, app.focused], [null, 0, null, `${origin}/?bolum=dersler&oneri=a`, 1]);
  clients = [timer];
  await tap();
  assert.deepEqual([timer.went, opened], [null, ['/?bolum=dersler&oneri=a']]);
});

// O6, suggestions 3 and 8

test('push settings: no form and no Save before the saved settings arrive', () => {
  const html = renderToStaticMarkup(createElement(PushSettings, { demo: false, readOnly: false }));
  assert.match(html, /Bildirim ayarların yükleniyor/);
  assert.doesNotMatch(html, /Kaydet|type="checkbox"|VAPID/);
});

test('one switch for mail pushes: the mail card only says where it is', () => {
  const html = renderToStaticMarkup(createElement(MailSyncSettings, { demo: false, readOnly: false }));
  assert.doesNotMatch(html, /type="checkbox"/);
  assert.match(html, /Ayarlar › Bildirimler/);
  assert.match(readFileSync(new URL('../src/components/PushSettings.tsx', import.meta.url), 'utf8'), /data-testid="push-mail-toggle"/);
});

test('status card: last real mail, a silent week and this device', () => {
  const job = (lastOkAt) => ({ lastOkAt, lastErrorAt: null, lastError: null });
  const html = (props) => renderToStaticMarkup(createElement(StatusCard, { jobs: {}, canvasConfigured: true, canvasEnabled: true, push: 'on', ...props }));
  const now = Date.now();
  assert.match(html({ jobs: { mail: job(now - 3_600_000) } }), /data-status="ok".*?<span>Son gerçek mail: /);
  assert.match(html({ jobs: { mail: job(now - 8 * 86_400_000) } }), /data-status="warn".*?role="alert">Son gerçek mail: .*7\+ gündür/);
  assert.match(html({}), /Henüz mail aktarılmadı/);
  assert.match(html({}), /Bu cihaz: bildirimler açık/);
  assert.match(html({ push: 'denied' }), /bildirim izni tarayıcıda kapalı/);
  assert.match(html({ canvasEnabled: false, jobs: { canvas: job(now) } }), /duyuru taraması kapalı/);
});

// Suggestion 4

const item = (id, name, due, extra = {}) => ({ id, name, group: 'HW', score: null, max: 10, excused: false, missing: false, submitted: false, due, ...extra });

test('Canvas deadlines: ignored and dropped courses and work already in the exam list stay out', () => {
  const canvasCourses = [
    { id: 1, code: 'MATH207-S1', name: 'Differential Equations', items: [item('a', 'HW 5', '2026-12-18 23:59'), item('b', 'Quiz 3', '2026-12-19 10:00')] },
    { id: 2, code: 'EE101-S1', name: 'Programming', ignored: true, items: [item('c', 'Lab', '2026-12-18 23:59')] },
    { id: 3, code: 'ENG101-S1', name: 'English', items: [item('d', 'Essay', '2026-12-18 23:59')] },
  ];
  const all = collectExtraDeadlines({ canvasCourses, isLeft: ({ code }) => code.startsWith('ENG101'), todayDate: '2026-12-15' });
  assert.deepEqual(all.map((d) => d.title), ['HW 5', 'Quiz 3']);
  const exam = { id: 'e', course: 'de', label: 'Quiz 3 (online)', start: '2026-12-19', end: '', note: '', source: '' };
  assert.deepEqual(withoutListedExams(all, [exam]).map((d) => d.title), ['HW 5']);
  assert.equal(withoutListedExams(all, [{ ...exam, start: '2026-12-20' }]).length, 2);
});

test('the Canvas snapshot marks the ignored courses', async () => {
  const fetchImpl = async (input) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    return Response.json(
      url.pathname === '/api/v1/courses'
        ? [{ id: 1, name: 'Differential Equations', course_code: 'MATH207-S1' }, { id: 2, name: 'Programming', course_code: 'EE101-S1' }]
        : [],
    );
  };
  const env = { CANVAS_TOKEN: 'canvas-token-1234567890', CANVAS_BASE_URL: 'https://canvas.example.edu', CANVAS_IGNORED_COURSES: 'EE101' };
  const { courses } = await fetchCanvasGrades(env, fetchImpl);
  assert.deepEqual(courses.map((c) => [c.id, c.ignored]), [[1, undefined], [2, true]]);
});
