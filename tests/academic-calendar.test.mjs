import test from 'node:test';
import assert from 'node:assert/strict';
import {
  academicCalendarSchema,
  applyTermProposals,
  calendarDay,
  eventsInRange,
  mondayOf,
  slotCalendarStatus,
  termProposals,
  toggleSlotWeekWithCalendar,
  upcomingEvents,
  weekdayOf,
} from '../src/lib/academic-calendar.ts';
import { aguCalendar2026 } from '../src/lib/academic-calendar-seed.ts';
import { academicWeekForDate } from '../src/lib/academics.ts';
import { initialState, stateSchema } from '../src/lib/model.ts';

const cal = aguCalendar2026();
const byId = (id) => cal.events.find((e) => e.id === `agu2627-${id}`);

test('AGÜ 2026–27 tohumu: şemaya uyar, tarihler doğru hafta gününde, telafiler seçilmemiş, 28 Eki yarım gün doğrulanmadı', () => {
  assert.equal(academicCalendarSchema.safeParse(cal).success, true);
  assert.equal(stateSchema.safeParse({ ...initialState(), academicCalendar: cal }).success, true);
  // Term starts on Monday, ends on Friday.
  for (const id of ['fall-term', 'spring-term']) {
    assert.equal(weekdayOf(byId(id).start), 1);
    assert.equal(weekdayOf(byId(id).end), 5);
  }
  for (const id of ['makeup-oct31', 'makeup-jan2', 'makeup-apr24', 'makeup-jul17']) {
    assert.equal(weekdayOf(byId(id).start), 6, `${id} cumartesi olmalı`);
    assert.equal(byId(id).makeupFor, null);
  }
  assert.equal(weekdayOf(byId('makeup-nov1').start), 0);
  assert.equal(byId('republic-eve').fromTime, '13:00');
  assert.equal(byId('republic-eve').unconfirmed, true);
  assert.equal(byId('ataturk').kind, 'event');
});

test('şema: bitiş başlangıçtan önce olamaz; telafi tarihi yalnızca telafi gününde', () => {
  const base = { id: 'x', kind: 'holiday', label: 'X', start: '2027-01-02', end: '2027-01-01' };
  assert.equal(academicCalendarSchema.safeParse({ source: '', events: [base] }).success, false);
  assert.equal(
    academicCalendarSchema.safeParse({ source: '', events: [{ ...base, end: '2027-01-02', makeupFor: '2027-01-01' }] }).success,
    false,
  );
  assert.equal(
    academicCalendarSchema.safeParse({ source: '', events: [{ ...base, kind: 'makeup', end: '2027-01-02', makeupFor: '2027-01-01' }] }).success,
    true,
  );
});

test('gün durumu: tam gün tatil, yarım gün (13:00), telafi ve tatil olmayan etkinlik', () => {
  assert.deepEqual(
    (({ off, offFrom, offLabel }) => ({ off, offFrom, offLabel }))(calendarDay(cal, '2026-10-29')),
    { off: true, offFrom: null, offLabel: 'Cumhuriyet Bayramı' },
  );
  const eve = calendarDay(cal, '2026-10-28');
  assert.equal(eve.off, false);
  assert.equal(eve.offFrom, '13:00');
  assert.equal(calendarDay(cal, '2026-10-31').makeup.id, 'agu2627-makeup-oct31');
  assert.equal(calendarDay(cal, '2026-11-10').off, false); // commemoration, classes go on
  assert.equal(calendarDay(cal, '2027-05-19').offLabel, 'Kurban Bayramı · 19 Mayıs Atatürk’ü Anma, Gençlik ve Spor Bayramı');
  assert.equal(calendarDay(undefined, '2026-10-29').off, false);
});

test('program: tatildeki ders kendiliğinden çizilir, "katıl" işareti önce gelir; tıklama varsayılana göre çevirir', () => {
  const week = mondayOf('2026-10-26');
  const morning = { id: 'm', skippedTerm: false, start: '09:30' };
  const afternoon = { id: 'a', skippedTerm: false, start: '13:30' };
  const eve = calendarDay(cal, '2026-10-28');
  assert.deepEqual(slotCalendarStatus(morning, week, undefined, eve), { skipped: false, reason: 'none' });
  assert.deepEqual(slotCalendarStatus(afternoon, week, undefined, eve), { skipped: true, reason: 'holiday' });

  const holiday = calendarDay(cal, '2026-10-29');
  let skips = toggleSlotWeekWithCalendar(undefined, week, morning, holiday);
  assert.deepEqual(skips, { [week]: { m: 'attend' } });
  assert.deepEqual(slotCalendarStatus(morning, week, skips, holiday), { skipped: false, reason: 'none' });
  skips = toggleSlotWeekWithCalendar(skips, week, morning, holiday);
  assert.deepEqual(skips, {});

  // Normal day: same behaviour as before (skip ↔ none).
  const normal = calendarDay(cal, '2026-10-27');
  assert.deepEqual(toggleSlotWeekWithCalendar(undefined, week, morning, normal), { [week]: { m: 'skip' } });
  assert.deepEqual(slotCalendarStatus({ ...morning, skippedTerm: true }, week, undefined, normal), { skipped: true, reason: 'term' });
});

test('dönem haftaları: güz 14 + ara 8; bahar 14 + ara 4 ve 14; yaz 7; çakışan mevcut dönem güncellenir', () => {
  const existing = [{ id: 'fall-2026', name: '2026 Güz', weekOneStart: '2026-09-28', totalWeeks: 15, breakWeeks: [], holidays: [], active: true }];
  const proposals = termProposals(cal, existing);
  assert.deepEqual(
    proposals.map((p) => [p.event.id, p.weekOneStart, p.totalWeeks, p.breakWeeks, p.match?.id ?? null]),
    [
      ['agu2627-fall-term', '2026-09-28', 14, [8], 'fall-2026'],
      ['agu2627-spring-term', '2027-02-15', 14, [4, 14], null],
      ['agu2627-summer-term', '2027-06-28', 7, [], null],
    ],
  );
  const terms = applyTermProposals(existing, proposals, '2027-03-01');
  assert.equal(terms.length, 3);
  assert.deepEqual(terms[0], { ...existing[0], totalWeeks: 14, breakWeeks: [8], active: false });
  assert.equal(terms.find((t) => t.active).id, 'cal-agu2627-spring-term');
  // Week numbers skip the break: 23 Nov is class week 8, 16 Nov is a break.
  assert.equal(academicWeekForDate(terms[0], '2026-11-16').isBreak, true);
  assert.equal(academicWeekForDate(terms[0], '2026-11-23').week, 8);
  assert.equal(academicWeekForDate(terms[0], '2027-01-08').week, 14);
});

test('yaklaşan tarihler ve aralık: dönemler yalnızca başlangıçları pencereye düşerse, sıralı', () => {
  const up = upcomingEvents(cal, '2026-11-25', 21).map((e) => e.id.replace('agu2627-', ''));
  assert.deepEqual(up, ['fall-withdraw', 'fall-festival']);
  const jan = upcomingEvents(cal, '2026-12-28', 14).map((e) => e.id.replace('agu2627-', ''));
  assert.deepEqual(jan, ['new-year', 'makeup-jan2', 'fall-finals']);
  assert.equal(eventsInRange(cal, '2027-02-01', '2027-02-28').some((e) => e.kind === 'term'), true);
  assert.deepEqual(upcomingEvents(undefined, '2026-11-25'), []);
});
