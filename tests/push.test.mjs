import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createVapidHeaders,
  encryptPushPayload,
  fromBase64Url,
  toBase64Url,
} from '../worker/web-push-crypto.ts';
import { runScheduledNotifications } from '../worker/push.ts';
import worker from '../worker/index.ts';
import { digest } from '../worker/crypto.ts';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';
import { initialState } from '../src/lib/model.ts';

const ORIGIN = 'https://ritim.test';

async function generateP256Pair() {
  const pair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  );
  const pubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  return {
    publicKey: toBase64Url(pubRaw),
    privateKey: jwk.d,
    pubCryptoKey: pair.publicKey,
  };
}

test('RFC 8291 §5 Appendix A resmi test vektörü: aes128gcm çıktısı birebir eşleşir', async () => {
  // RFC 8291 Appendix A değerleri:
  const uaPublic = 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';
  const authSecret = 'BTBZMqHH6r4Tts7J_aSIgg';
  const asPublic = 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8';
  const asPrivate = 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw';
  const salt = fromBase64Url('DGv6ra1nlYgDCS1FRnbzlw');
  const plaintext = 'When I grow up, I want to be a watermelon';

  const asPubRaw = fromBase64Url(asPublic);
  const asPrivateKey = await crypto.subtle.importKey(
    'jwk',
    {
      kty: 'EC',
      crv: 'P-256',
      x: toBase64Url(asPubRaw.subarray(1, 33)),
      y: toBase64Url(asPubRaw.subarray(33, 65)),
      d: asPrivate,
    },
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits'],
  );

  const encrypted = await encryptPushPayload({
    payload: plaintext,
    userPublicKey: uaPublic,
    userAuthSecret: authSecret,
    testOverrides: { salt, asPublicRaw: asPubRaw, asPrivateKey },
  });

  // RFC 8291 Appendix A beklenen tam aes128gcm gövdesi:
  const expectedB64 =
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN';
  assert.equal(toBase64Url(encrypted), expectedB64);
});

test('VAPID ES256 başlığı geçerli JWT üretir ve ECDSA açık anahtarıyla doğrulanır', async () => {
  const pair = await generateP256Pair();
  const { Authorization } = await createVapidHeaders({
    endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
    subject: 'mailto:test@pid.local',
    vapidPublicKey: pair.publicKey,
    vapidPrivateKey: pair.privateKey,
    nowSec: 1_700_000_000,
  });
  assert.match(Authorization, /^vapid t=[^,]+, k=/);
  const jwt = Authorization.slice('vapid t='.length, Authorization.indexOf(', k='));
  const [h, p, s] = jwt.split('.');
  const payload = JSON.parse(new TextDecoder().decode(fromBase64Url(p)));
  assert.equal(payload.aud, 'https://fcm.googleapis.com');
  assert.equal(payload.sub, 'mailto:test@pid.local');
  const valid = await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    pair.pubCryptoKey,
    fromBase64Url(s),
    new TextEncoder().encode(`${h}.${p}`),
  );
  assert.equal(valid, true);
});

test('Push API + Cron: okuma hatırlatması, yaklaşan sınav uyarısı, dedupe ve 410 Gone temizliği', async () => {
  const { DB, close } = sqliteD1();
  try {
    const vapid = await generateP256Pair();
    const uaPair = await generateP256Pair();
    const key = 'd'.repeat(40);
    const env = {
      DB,
      LOGIN_KEY_HASH: await digest(key),
      VAPID_PUBLIC_KEY: vapid.publicKey,
      VAPID_PRIVATE_KEY: vapid.privateKey,
      VAPID_SUBJECT: 'mailto:test@pid.local',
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

    // Hedef ve sınav içeren state yaz
    const st = initialState();
    st.goals = { from: '2026-11-30', studyTotal: null, courseHours: {}, pages: 30, sleepHours: 7.5 };
    st.exams = [
      { id: 'ex-1', course: 'de', label: 'Final', start: '2026-12-10', end: '', note: '', source: 'Syllabus' },
    ];
    const { entries: _e, days: _d, habitDays: _h, ...cfg } = st;
    await DB.prepare("INSERT OR REPLACE INTO tracker_meta(id,revision,config) VALUES('owner',1,?)")
      .bind(JSON.stringify(cfg))
      .run();

    // 2 cihaz abone et: biri aktif (201), biri 410 Gone dönecek
    const authB64 = toBase64Url(crypto.getRandomValues(new Uint8Array(16)));
    for (const ep of ['https://fcm.googleapis.com/fcm/send/ok', 'https://fcm.googleapis.com/fcm/send/gone']) {
      const sub = await worker.fetch(
        new Request(`${ORIGIN}/api/push/subscribe`, {
          method: 'POST',
          headers: { origin: ORIGIN, cookie, 'content-type': 'application/json' },
          body: JSON.stringify({ endpoint: ep, keys: { p256dh: uaPair.publicKey, auth: authB64 } }),
        }),
        env,
      );
      assert.equal(sub.status, 200);
    }

    const calls = [];
    const mockFetch = async (url, init) => {
      calls.push({ url: String(url), encoding: init.headers['Content-Encoding'] });
      if (String(url).endsWith('/gone')) return new Response(null, { status: 410 });
      return new Response(null, { status: 201 });
    };

    // 1) İstanbul saat 21:00 (UTC 18:00), tarih 2026-12-07 -> okuma hatırlatması gönderilir, /gone silinir
    const res1 = await runScheduledNotifications(env, {
      now: new Date('2026-12-07T18:00:00Z'),
      fetchImpl: mockFetch,
    });
    assert.equal(res1.readingSent, 1);
    assert.equal(res1.removed, 1);
    assert.equal(calls.every((c) => c.encoding === 'aes128gcm'), true);

    // Aynı gün tekrar çalışırsa dedupe engeller
    const resDup = await runScheduledNotifications(env, {
      now: new Date('2026-12-07T18:10:00Z'),
      fetchImpl: mockFetch,
    });
    assert.equal(resDup.readingSent, 0);

    // 2) İstanbul saat 09:00 (UTC 06:00), 2026-12-07 -> 2026-12-10 (3 gün kaldı) sınav uyarısı gider.
    // The separate exam push only runs while the morning digest (default on since 0013) is off.
    const setPrefs = (prefs) =>
      worker.fetch(
        new Request(`${ORIGIN}/api/push/prefs`, {
          method: 'PUT',
          headers: { origin: ORIGIN, cookie, 'content-type': 'application/json' },
          body: JSON.stringify(prefs),
        }),
        env,
      );
    assert.equal((await setPrefs({ digestEnabled: false })).status, 200);
    const resExam = await runScheduledNotifications(env, {
      now: new Date('2026-12-07T06:00:00Z'),
      fetchImpl: mockFetch,
    });
    assert.equal(resExam.examSent, 1);

    // With the digest on, the exam is in the digest instead: no separate push (2026-12-09 = 1 day before).
    assert.equal((await setPrefs({ digestEnabled: true })).status, 200);
    const resFolded = await runScheduledNotifications(env, {
      now: new Date('2026-12-09T06:00:00Z'),
      fetchImpl: mockFetch,
    });
    assert.equal(resFolded.examSent, 0);

    // 410 Gone abonelik gerçekten silinmiş olmalı (1 abonelik kaldı)
    const cfgRes = await worker.fetch(new Request(`${ORIGIN}/api/push/config`, { headers: { cookie } }), env);
    assert.equal((await cfgRes.json()).subscriptionCount, 1);
  } finally {
    close();
  }
});
