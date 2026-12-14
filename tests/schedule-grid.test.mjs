import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeTimeBounds,
  layoutDayBlocks,
  shortCourseLabel,
  summarizeTodaySchedule,
  timeToMinutes,
} from '../src/lib/schedule-grid.ts';
import { DEFAULT_TERM } from '../src/lib/academics.ts';

test('timeToMinutes and computeTimeBounds cover slot range with whole hours and 20-min minimum', () => {
  assert.equal(timeToMinutes('09:30'), 570);
  assert.equal(timeToMinutes('9:30'), 570);
  const empty = computeTimeBounds([]);
  assert.equal(empty.startMin, 8 * 60);
  assert.equal(empty.endMin, 17 * 60);

  const wide = computeTimeBounds([
    { start: '07:45', end: '09:15' },
    { start: '18:10', end: '19:30' },
  ]);
  assert.equal(wide.startMin, 7 * 60);
  assert.equal(wide.endMin, 20 * 60);
  assert.equal(wide.hours[0], 7);
  assert.equal(wide.hours[wide.hours.length - 1], 20);

  // Short slot near 17:00 gets expanded to 20 minutes (17:10) so bounds reach 18:00 (no clipping).
  const shortLate = computeTimeBounds([{ start: '16:50', end: '16:55' }]);
  assert.equal(shortLate.endMin, 18 * 60);
});

test('layoutDayBlocks places overlapping slots side-by-side and keeps separate slots full width', () => {
  const blocks = layoutDayBlocks([
    { id: 'a', start: '09:00', end: '11:00' },
    { id: 'b', start: '10:00', end: '11:30' },
    { id: 'c', start: '13:00', end: '14:00' },
  ]);
  const byId = new Map(blocks.map((b) => [b.id, b]));
  assert.equal(byId.get('a').cols, 2);
  assert.equal(byId.get('b').cols, 2);
  assert.notEqual(byId.get('a').col, byId.get('b').col);
  assert.equal(byId.get('c').cols, 1);
  assert.equal(byId.get('c').col, 0);
});

test('shortCourseLabel prefers course code and falls back cleanly', () => {
  assert.equal(shortCourseLabel({ code: 'EE 204', name: 'Signals and Systems' }, 'ss'), 'EE 204');
  assert.equal(shortCourseLabel({ code: '', name: 'Control Systems Lab' }, 'cs'), 'Control System');
  assert.equal(shortCourseLabel(undefined, 'fallback'), 'fallback');
});

test('summarizeTodaySchedule handles next/ongoing/done/holiday, numeric time comparison, and skippedTerm on make-up days', () => {
  // 2026-10-05 is a Monday (weekday 1)
  const slots = [
    { id: 's1', courseId: 'ss', weekday: 1, start: '9:30', end: '11:20', room: 'B104', kind: 'Ders', skippedTerm: false },
    { id: 's2', courseId: 'de', weekday: 1, start: '13:30', end: '15:20', room: 'A201', kind: 'Ders', skippedTerm: false },
    { id: 's3', courseId: 'na', weekday: 1, start: '15:30', end: '16:30', room: 'A202', kind: 'Ders', skippedTerm: true },
  ];

  // Unpadded "9:30" must still sort and compare before "13:30"
  const morning = summarizeTodaySchedule(slots, undefined, undefined, DEFAULT_TERM, '2026-10-05', '08:30');
  assert.equal(morning.totalActive, 2);
  assert.equal(morning.remainingCount, 2);
  assert.equal(morning.nextSlot?.id, 's1');
  assert.equal(morning.ongoing, false);

  const during = summarizeTodaySchedule(slots, undefined, undefined, DEFAULT_TERM, '2026-10-05', '10:00');
  assert.equal(during.nextSlot?.id, 's1');
  assert.equal(during.ongoing, true);
  assert.equal(during.remainingCount, 2);

  const evening = summarizeTodaySchedule(slots, undefined, undefined, DEFAULT_TERM, '2026-10-05', '16:00');
  assert.equal(evening.totalActive, 2);
  assert.equal(evening.remainingCount, 0);
  assert.equal(evening.nextSlot, null);

  const holidayCal = {
    source: 'AGU',
    events: [{ id: 'h1', kind: 'holiday', label: 'Resmî Tatil', start: '2026-10-05', end: '2026-10-05' }],
  };
  const holiday = summarizeTodaySchedule(slots, undefined, holidayCal, DEFAULT_TERM, '2026-10-05', '08:30');
  assert.equal(holiday.totalActive, 0);
  assert.equal(holiday.holidayLabel, 'Resmî Tatil');

  // Make-up day (Saturday 2026-10-10 following Monday 2026-10-05) excludes skippedTerm slot s3
  const makeupCal = {
    source: 'AGU',
    events: [{ id: 'm1', kind: 'makeup', label: 'Telafi', start: '2026-10-10', end: '2026-10-10', makeupFor: '2026-10-05' }],
  };
  const makeup = summarizeTodaySchedule(slots, undefined, makeupCal, DEFAULT_TERM, '2026-10-10', '15:25');
  assert.equal(makeup.isMakeup, true);
  assert.equal(makeup.totalActive, 2);
  assert.equal(makeup.remainingCount, 0);
  assert.equal(makeup.nextSlot, null);
});
