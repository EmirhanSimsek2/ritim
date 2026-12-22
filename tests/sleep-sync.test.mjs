import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSleepSamples, resolveMainSleepFromSegments } from '../worker/sleep-sync.ts';
import worker from '../worker/index.ts';
import { digest } from '../worker/crypto.ts';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';
import { shiftDate, today } from '../src/lib/model.ts';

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
