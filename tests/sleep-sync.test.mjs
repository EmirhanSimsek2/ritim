import test from 'node:test';
import assert from 'node:assert/strict';
import { measureSleep, parseSleepSamples, resolveMainSleepFromSegments } from '../worker/sleep-sync.ts';
import worker from '../worker/index.ts';
import { digest } from '../worker/crypto.ts';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';
import { getSleepHours, getSleepStages, shiftDate, today } from '../src/lib/model.ts';

const ORIGIN = 'https://ritim.test';

test('resolveMainSleepFromSegments: gece içi kısa uyanıklığı birleştirir, kısa gündüz kestirmesini eler', () => {
  const result = resolveMainSleepFromSegments([
    // Gündüz 30 dk kestirme
    { start: '2026-12-06T14:00:00+03:00', end: '2026-12-06T14:30:00+03:00' },
    // Ana gece uykusu (gece 03:00-03:20 arası 20 dk uyanıklıkla iki parça)
    { start: '2026-12-06T23:30:00+03:00', end: '2026-12-07T03:00:00+03:00' },
    { start: '2026-12-07T03:20:00+03:00', end: '2026-12-07T07:15:00+03:00' },
  ]);
  assert.deepEqual(result, {
    sleepDate: '2026-12-06',
    bedtime: '23:30',
    wakeDate: '2026-12-07',
    wake: '07:15',
  });
  assert.equal(resolveMainSleepFromSegments([]), null);
});

test('POST /api/sleep-sync: kapsam kontrolü, gelecek tarih reddi, idempotent kayıt ve manuel kaydı ezmeme', async () => {
  const { DB, close } = sqliteD1();
  try {
    const key = 'e'.repeat(40);
    const env = {
      DB,
      LOGIN_KEY_HASH: await digest(key),
      ASSETS: { fetch: async () => new Response('ok') },
    };
    const login = await worker.fetch(
      new Request(`${ORIGIN}/api/login`, {
        method: 'POST',
        headers: { origin: ORIGIN, 'content-type': 'application/json' },
        body: JSON.stringify({ key }),
      }),
      env,
    );
    const cookie = login.headers.get('set-cookie').split(';')[0];

    // State başlat
    await worker.fetch(new Request(`${ORIGIN}/api/state`, { headers: { cookie } }), env);

    // quick-note anahtarıyla erişim reddedilir (403)
    const qnRes = await worker.fetch(
      new Request(`${ORIGIN}/api/devices`, {
        method: 'POST',
        headers: { origin: ORIGIN, cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'QN' }),
      }),
      env,
    );
    const qn = await qnRes.json();
    const denied = await worker.fetch(
      new Request(`${ORIGIN}/api/sleep-sync`, {
        method: 'POST',
        headers: { authorization: `Bearer ${qn.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ wakeDate: today(), bedtime: '23:30', wake: '07:00' }),
      }),
      env,
    );
    assert.equal(denied.status, 403);

    // sleep-sync kapsamlı anahtar oluştur
    const devRes = await worker.fetch(
      new Request(`${ORIGIN}/api/devices`, {
        method: 'POST',
        headers: { origin: ORIGIN, cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'iPhone Uyku', scopes: ['sleep-sync'] }),
      }),
      env,
    );
    const { token } = await devRes.json();

    // Boş segment -> yazmaz, 200 skipped: 'empty'
    const emptyRes = await worker.fetch(
      new Request(`${ORIGIN}/api/sleep-sync`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ segments: [] }),
      }),
      env,
    );
    assert.equal((await emptyRes.json()).skipped, 'empty');

    // Gelecek tarih reddedilir (400)
    const futureRes = await worker.fetch(
      new Request(`${ORIGIN}/api/sleep-sync`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ wakeDate: shiftDate(today(), 1), bedtime: '23:00', wake: '07:00' }),
      }),
      env,
    );
    assert.equal(futureRes.status, 400);

    // İlk gönderim kaydedilir
    const dayDate = today();
    const okRes = await worker.fetch(
      new Request(`${ORIGIN}/api/sleep-sync`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ wakeDate: dayDate, bedtime: '23:30', wake: '07:15' }),
      }),
      env,
    );
    assert.equal(okRes.status, 200);
    assert.equal((await okRes.json()).saved, true);

    // Aynı kayıt tekrar gelince idempotent unchanged: true
    const sameRes = await worker.fetch(
      new Request(`${ORIGIN}/api/sleep-sync`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ wakeDate: dayDate, bedtime: '23:30', wake: '07:15' }),
      }),
      env,
    );
    assert.equal((await sameRes.json()).unchanged, true);

    // Farklı saat geldiğinde mevcut/manuel kaydı ezmez -> skipped: 'manual_exists'
    const diffRes = await worker.fetch(
      new Request(`${ORIGIN}/api/sleep-sync`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ wakeDate: dayDate, bedtime: '00:15', wake: '08:00' }),
      }),
      env,
    );
    assert.equal((await diffRes.json()).skipped, 'manual_exists');

    // State üzerinden kontrol: ilk uyku korundu
    const stateRes = await worker.fetch(new Request(`${ORIGIN}/api/state`, { headers: { cookie } }), env);
    const st = await stateRes.json();
    assert.equal(st.data.days[dayDate].bedtime, '23:30');
    assert.equal(st.data.days[dayDate].wake, '07:15');
  } finally {
    close();
  }
});

test('parseSleepSamples: drops awake, prefers sleep over in-bed, requires dates with an offset', () => {
  const line = (start, end, value) => `2026-12-07T${start}:00+03:00|2026-12-07T${end}:00+03:00|${value}`;
  const times = (text) => parseSleepSamples(text).map((s) => [s.start.slice(11, 16), s.end.slice(11, 16)]);
  assert.deepEqual(
    times([line('00:00', '08:00', 'Yatakta'), line('00:30', '03:00', 'Derin'), line('03:00', '03:20', 'Uyanık'), line('03:20', '07:00', 'REM')].join('\n')),
    [['00:30', '03:00'], ['03:20', '07:00']],
  );
  assert.deepEqual(times([line('00:00', '08:00', 'In Bed'), line('08:00', '08:20', 'Awake')].join('\r\n')), [['00:00', '08:00']]);
  assert.deepEqual(times([line('00:00', '07:00', '1'), line('07:00', '07:30', '2'), line('00:00', '08:00', '0')].join('\n')), [['00:00', '07:00']]);
  assert.deepEqual(times(line('00:00', '07:00', '')), [['00:00', '07:00']]);
  assert.deepEqual(parseSleepSamples(''), []);
  assert.equal(parseSleepSamples('7 Dec 2026 00:30|7 Dec 2026 07:00|Core'), null);
  assert.equal(parseSleepSamples('2026-12-07T00:30:00|2026-12-07T07:00:00|Core'), null);
});

test('resolveMainSleepFromSegments: overlapping sources are counted once', () => {
  const at = (day, time) => `2026-12-${day}T${time}:00+03:00`;
  const result = resolveMainSleepFromSegments([
    { start: at('06', '13:00'), end: at('06', '16:00') },
    { start: at('06', '13:00'), end: at('06', '16:00') },
    { start: at('07', '01:00'), end: at('07', '06:00') },
  ]);
  assert.equal(result.bedtime, '01:00');
});

test('POST /api/sleep-sync: a longer sync completes a half night, a nap or a manual edit is kept', async () => {
  const { DB, close } = sqliteD1();
  try {
    const token = 'a'.repeat(64);
    await DB.prepare("INSERT INTO device_tokens(id,token_hash,name,scopes,created_at) VALUES('d1',?,'iPhone','sleep-sync',1)")
      .bind(await digest(token))
      .run();
    const date = today();
    const send = async (body) => {
      const response = await worker.fetch(
        new Request(`${ORIGIN}/api/sleep-sync`, {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }),
        { DB },
      );
      return { status: response.status, ...(await response.json()) };
    };
    const samples = (start, end) => ({ samples: `${date}T${start}:00+03:00|${date}T${end}:00+03:00|Core` });
    const stored = async () =>
      JSON.parse((await DB.prepare('SELECT payload FROM tracker_days WHERE day=?').bind(date).first()).payload);

    assert.equal((await send(samples('00:30', '05:00'))).saved, true);
    assert.equal((await send(samples('00:35', '08:00'))).saved, true, 'the full night replaces the partial one');
    assert.equal((await stored()).wake, '08:00');
    assert.equal((await send(samples('09:00', '18:00'))).skipped, 'manual_exists', 'a separate sleep does not replace the night');
    assert.equal((await send(samples('00:35', '08:00'))).unchanged, true);

    // The app keeps sleepAuto when the user edits the times, so the stale fingerprint must protect the edit.
    await DB.prepare('UPDATE tracker_days SET payload=? WHERE day=?')
      .bind(JSON.stringify({ ...(await stored()), wake: '07:30' }), date)
      .run();
    assert.equal((await send(samples('00:10', '09:00'))).skipped, 'manual_exists');
    assert.equal((await stored()).wake, '07:30');

    const bad = await send({ samples: '7 Dec 2026 00:30|7 Dec 2026 07:00|Core' });
    assert.equal(bad.status, 400);
    assert.equal(bad.code, 'invalid_samples');
  } finally {
    close();
  }
});

test('measureSleep: stage names and numbers, awakenings inside the night only, overlaps counted once', () => {
  const line = (start, end, value) => `2026-12-23T${start}:00+03:00|2026-12-23T${end}:00+03:00|${value}`;
  const night = (core, deep, rem, awake) =>
    [
      line('00:36', '01:36', core), line('01:36', '03:34', deep), line('03:34', '05:28', rem),
      line('05:28', '06:30', core), line('06:30', '06:32', awake), line('06:32', '06:40', core), line('06:40', '07:00', awake),
    ].join('\n');
  const expected = { asleep: 362, deep: 118, light: 130, rem: 114, awake: 2, wakeups: 1 };
  assert.deepEqual(measureSleep(night('Core', 'Deep', 'REM', 'Awake')), expected);
  assert.deepEqual(measureSleep(night('3', '4', '5', '2')), expected);
  assert.deepEqual(measureSleep(night('Temel', 'Derin', 'REM', 'Uyanık')), expected);
  assert.deepEqual(measureSleep(`${night('Core', 'Deep', 'REM', 'Awake')}\n${night('Core', 'Deep', 'REM', 'Awake')}`), expected);
  assert.deepEqual(measureSleep(`${line('00:36', '06:40', 'Asleep')}\n${night('Core', 'Deep', 'REM', 'Awake')}`), expected);
  assert.deepEqual(measureSleep(line('00:00', '07:00', 'Asleep')), { asleep: 420, deep: 0, light: 0, rem: 0, awake: 0, wakeups: 0 });
  assert.equal(measureSleep(line('00:00', '07:00', 'In Bed')), undefined);
  assert.equal(measureSleep(''), undefined);
});

test('POST /api/sleep-sync: stages are stored, added to an older auto record, and ignored after a manual edit', async () => {
  const { DB, close } = sqliteD1();
  try {
    const token = 'b'.repeat(64);
    await DB.prepare("INSERT INTO device_tokens(id,token_hash,name,scopes,created_at) VALUES('d1',?,'iPhone','sleep-sync',1)")
      .bind(await digest(token))
      .run();
    const date = today();
    const send = async (text) => {
      const response = await worker.fetch(
        new Request(`${ORIGIN}/api/sleep-sync`, {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ samples: text }),
        }),
        { DB },
      );
      return response.json();
    };
    const line = (start, end, value) => `${date}T${start}:00+03:00|${date}T${end}:00+03:00|${value}`;
    const staged = [line('00:00', '03:00', 'Core'), line('03:00', '03:30', 'Awake'), line('03:30', '06:00', 'Deep')].join('\n');
    const stored = async () =>
      JSON.parse((await DB.prepare('SELECT payload FROM tracker_days WHERE day=?').bind(date).first()).payload);
    const put = async (patch) =>
      DB.prepare('UPDATE tracker_days SET payload=? WHERE day=?').bind(JSON.stringify({ ...(await stored()), ...patch }), date).run();

    // A record written before stages existed gets them from the same night; the user's rating stays.
    assert.equal((await send(line('00:00', '06:00', 'Asleep'))).saved, true);
    await put({ sleepStages: undefined, sleepQuality: 1, sleepTrouble: true });
    assert.equal(getSleepHours(await stored(), date), 6);
    assert.equal((await send(staged)).saved, true);
    let day = await stored();
    assert.deepEqual(day.sleepStages, { asleep: 330, deep: 150, light: 180, rem: 0, awake: 30, wakeups: 1 });
    assert.equal(getSleepHours(day, date), 5.5, 'awake time is not sleep');
    assert.equal(day.sleepQuality, 1);
    assert.equal(day.sleepTrouble, true);
    assert.equal((await send(staged)).unchanged, true);
    assert.equal((await send(line('00:00', '06:00', 'Asleep'))).unchanged, true, 'a poorer sync does not drop the stages');

    await put({ wake: '06:30' });
    day = await stored();
    assert.equal(getSleepStages(day), null);
    assert.equal(getSleepHours(day, date), 6.5);

    // Typed by hand with the same times: stays a manual record.
    await put({ wake: '06:00', sleepAuto: undefined, sleepStages: undefined });
    assert.equal((await send(staged)).unchanged, true);
    assert.equal((await stored()).sleepStages, undefined);
  } finally {
    close();
  }
});

test('POST /api/sleep-sync: a short last night is not lost to a longer previous night in the same sync', async () => {
  const { DB, close } = sqliteD1();
  try {
    const token = 'c'.repeat(64);
    await DB.prepare("INSERT INTO device_tokens(id,token_hash,name,scopes,created_at) VALUES('d1',?,'iPhone','sleep-sync',1)")
      .bind(await digest(token))
      .run();
    const send = async (...lines) => {
      const response = await worker.fetch(
        new Request(`${ORIGIN}/api/sleep-sync`, {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ samples: lines.join('\n') }),
        }),
        { DB },
      );
      return response.json();
    };
    const line = (date, start, end, value) => `${date}T${start}:00+03:00|${date}T${end}:00+03:00|${value}`;
    const stored = async (date) =>
      JSON.parse((await DB.prepare('SELECT payload FROM tracker_days WHERE day=?').bind(date).first()).payload);
    const date = today();
    const previous = shiftDate(date, -1);
    const longNight = line(previous, '01:09', '08:00', 'Core');
    const shortNight = line(date, '01:53', '07:19', 'Deep');

    assert.equal((await send(longNight)).saved, true);
    const second = await send(longNight, shortNight);
    assert.equal(second.saved, true);
    assert.deepEqual(second.sleep, { sleepDate: date, bedtime: '01:53', wakeDate: date, wake: '07:19' });
    assert.equal(second.alsoSaved, undefined);
    assert.deepEqual((await stored(date)).sleepStages, { asleep: 326, deep: 326, light: 0, rem: 0, awake: 0, wakeups: 0 });
    assert.equal((await stored(previous)).bedtime, '01:09');
    assert.equal((await stored(previous)).sleepStages.light, 411, 'each night keeps its own stages');
    assert.equal((await send(longNight, shortNight)).unchanged, true);

    // A missed day is filled by the next sync; a manual record on the older day stays.
    await DB.prepare('DELETE FROM tracker_days WHERE day=?').bind(previous).run();
    const third = await send(longNight, shortNight);
    assert.equal(third.unchanged, true);
    assert.deepEqual(third.alsoSaved, [previous]);
    await DB.prepare('UPDATE tracker_days SET payload=? WHERE day=?')
      .bind(JSON.stringify({ ...(await stored(previous)), wake: '07:30' }), previous)
      .run();
    assert.equal((await send(longNight, shortNight)).alsoSaved, undefined);
    assert.equal((await stored(previous)).wake, '07:30');
  } finally {
    close();
  }
});
