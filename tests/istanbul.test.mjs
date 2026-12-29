import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { istanbulDate, istanbulDateOf, istanbulHour, istanbulMs, istanbulTimeOf, nearestYear } from '../src/lib/istanbul.ts';

test('Istanbul day, clock and hour around midnight; round trip', () => {
  const late = Date.parse('2026-12-31T21:05:00Z');
  assert.deepEqual([istanbulDateOf(late), istanbulTimeOf(late), istanbulHour(new Date(late))], ['2027-01-01', '00:05', 0]);
  assert.equal(istanbulMs('2027-01-01', '00:05'), late);
  assert.equal(istanbulHour(new Date('2026-07-01T20:59:59Z')), 23);
  assert.deepEqual([istanbulDate('2026-12-31T21:05:00Z'), istanbulDate(late), istanbulDate('nope'), istanbulDate(NaN)], ['2027-01-01', '2027-01-01', null, null]);
});

test('the fixed offset agrees with the time zone database, summer and winter', () => {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' });
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  for (let ms = Date.UTC(2024, 0, 1); ms < Date.UTC(2028, 0, 1); ms += 37 * 3_600_000) {
    assert.deepEqual([istanbulDateOf(ms), istanbulTimeOf(ms)], [day.format(ms), clock.format(ms)]);
  }
});

test('nearestYear: December read in January is last month, January read in December is next month', () => {
  assert.equal(nearestYear(12, 28, '2027-01-04'), 2026);
  assert.equal(nearestYear(1, 6, '2026-12-28'), 2027);
});

test('no second place computes an Istanbul day or hour (labels for people may still use Intl)', () => {
  for (const dir of ['../src/lib/', '../worker/']) {
    for (const file of readdirSync(new URL(dir, import.meta.url)).filter((f) => f.endsWith('.ts'))) {
      const code = readFileSync(new URL(dir + file, import.meta.url), 'utf8');
      assert.doesNotMatch(code, /DateTimeFormat\('(?:en-CA|sv-SE|en-GB)'/, dir + file);
    }
  }
});
