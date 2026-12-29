import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { clampPastUrgency, mailIngestPayloadSchema, MAX_MAIL_INGEST_BYTES } from '../src/lib/mail-suggestions.ts';
import { buildAppsScriptSnippet } from '../src/lib/apps-script.ts';
import { extractDatesFromText } from '../src/lib/text-dates.ts';
import { mailDuplicateKey } from '../src/lib/mail-text.ts';
import { matchCourseFromText, preFilterEmail } from '../src/lib/mail-prefilter.ts';
import { parseAiSuggestionJson } from '../src/lib/mail-ai.ts';
import { DEFAULT_COURSES } from '../src/lib/academics.ts';
import { devicesRequest } from '../worker/devices.ts';
import { mailIngestRequest, mailSuggestionsRequest, MAIL_INGEST_PER_DAY } from '../worker/mail-ingest.ts';
import { pushRequest } from '../worker/push.ts';
import { aiKey, MAIL_AI_NEURONS, mailAiKey, USAGE_BUDGET } from '../worker/usage-budget.ts';
import { resolveMailSuggestionRemote } from '../src/lib/mail-suggestions-api.ts';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';
import { loadComponent } from './helpers/load-tsx.mjs';

// Sabit takvim tarihi yerine bugünden göreli gelecek tarih: "acil" kuralı gelecek tarih ister.
const daysFromNow = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

const COURSES = [
  ...DEFAULT_COURSES,
  { id: 'ee201', name: 'Devre Analizi', code: 'EE201', color: '#2563eb' },
];

async function createMailToken(DB, scopes = ['mail-ingest']) {
  const req = new Request('https://pid.example/api/devices', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Gmail AGÜ', scopes }),
  });
  const res = await devicesRequest(req, '/api/devices', { DB });
  assert.equal(res.status, 200);
  return res.token;
}

test('extractDatesFromText: ISO, GG.AA.YYYY, TR/EN aylar ve yıl devri', () => {
  assert.deepEqual(
    extractDatesFromText('Sınav 18.12.2026 tarihinde, teslim 2026-12-22.', '2026-12-07'),
    ['2026-12-18', '2026-12-22'],
  );
  assert.deepEqual(
    extractDatesFromText('Final 10 Ocak tarihinde yapılacak, mazeret Dec 19, 2026.', '2026-12-07'),
    ['2026-12-19', '2027-01-10'],
  );
  assert.deepEqual(
    extractDatesFromText('Geçersiz tarih 2026-02-30 ve 31.04.2026 yoksayılır.', '2026-12-07'),
    [],
  );
});

test('matchCourseFromText: 2 harfli kodlarda bağlaç yanlış eşleşmesini önler', () => {
  // Türkçe "de" bağlacı Differential Equations (DE) olarak eşleşmemeli.
  assert.equal(
    matchCourseFromText('Bu hafta kampüste de etkinlik yapılacak.', COURSES),
    null,
  );
  // Büyük harfli tam sözcük DE eşleşmeli.
  assert.equal(
    matchCourseFromText('DE Midterm 2 sınavı 18 Aralık tarihinde.', COURSES),
    'de',
  );
  // 3+ karakter kod harf duyarsız ve boşluk toleranslı eşleşmeli.
  assert.equal(
    matchCourseFromText('ee 201 lab raporu son teslim tarihi', COURSES),
    'ee201',
  );
  // Boşluksuz/bölümlü resmi kodlar (MATH207, MATH 165) eşleşmeli.
  assert.equal(
    matchCourseFromText('MATH207 midterm 2 announcement', COURSES),
    'de',
  );
  assert.equal(
    matchCourseFromText('MATH 165 quiz 1 syllabus', COURSES),
    'la',
  );
  // Ders adı eşleşmesi (TR/EN, harf duyarsız).
  assert.equal(
    matchCourseFromText('Differential Equations class is cancelled today.', COURSES),
    'de',
  );
  assert.equal(
    matchCourseFromText('Devre Analizi dersi iptal edilmiştir.', COURSES),
    'ee201',
  );
});

test('preFilterEmail: sınav ve iptali yüksek öncelikle yakalar, bülteni eler', () => {
  const exam = preFilterEmail(
    {
      sender: 'dr.x@agu.edu.tr',
      subject: 'Re: DE Midterm 2 Announcement',
      body: 'Dear students, DE midterm 2 will be held on 18.12.2026 at B204.',
    },
    COURSES,
    '2026-12-07',
  );
  assert.equal(exam.relevant, true);
  assert.equal(exam.heuristic.kind, 'exam');
  assert.equal(exam.heuristic.urgency, 'high');
  assert.equal(exam.heuristic.courseId, 'de');
  assert.equal(exam.heuristic.startDate, '2026-12-18');
  assert.equal(exam.heuristic.title, 'DE Midterm 2 Announcement');

  const cancel = preFilterEmail(
    {
      sender: 'prof@agu.edu.tr',
      subject: 'EE201 bugünkü ders iptal',
      body: 'Bugünkü Devre Analizi dersi sağlık sebebiyle yapılmayacaktır.',
    },
    COURSES,
    '2026-12-07',
  );
  assert.equal(cancel.relevant, true);
  assert.equal(cancel.heuristic.kind, 'cancellation');
  assert.equal(cancel.heuristic.urgency, 'high');
  assert.equal(cancel.heuristic.courseId, 'ee201');

  const newsletter = preFilterEmail(
    {
      sender: 'kulup@agu.edu.tr',
      subject: 'Kahve Sohbetleri Başlıyor',
      body: 'Bu hafta da kampüste kahve ikramımız var, herkesi bekleriz.',
    },
    COURSES,
    '2026-12-07',
  );
  assert.equal(newsletter.relevant, false);
});

test('parseAiSuggestionJson: geçerli JSON, relevant=false, bozuk çıktı yedeği ve geçersiz ders koruması', () => {
  const fallback = {
    kind: 'exam',
    urgency: 'high',
    courseId: 'de',
    title: 'DE Midterm 2',
    summary: 'Yedek özet',
    startDate: '2026-12-18',
    endDate: null,
  };
  const validIds = new Set(COURSES.map((c) => c.id));
  const message = { text: 'EE201 Vize\nVize 20.12.2026 günü B204 salonunda.', referenceDate: '2026-12-07', courses: COURSES };

  const ok = parseAiSuggestionJson(
    '```json\n{"relevant":true,"kind":"exam","urgency":"high","courseId":"ee201","title":"EE201 Vize","facts":[{"quote":"Vize 20.12.2026 günü B204 salonunda","tr":"B204 salonunda."}],"startDate":"2026-12-20","endDate":"2026-12-19"}\n```',
    fallback,
    validIds,
    message,
  );
  assert.equal(ok?.summary, 'B204 salonunda.');
  assert.equal(ok?.courseId, 'ee201');
  assert.equal(ok?.title, 'EE201 Vize');
  assert.equal(ok?.startDate, '2026-12-20');
  // endDate < startDate olduğu için reddedilip fallback (null) kalmalı.
  assert.equal(ok?.endDate, null);

  // Bilinmeyen courseId fallback'a düşer.
  const badCourse = parseAiSuggestionJson(
    '{"relevant":true,"courseId":"uydurma-ders","title":"Sınav"}',
    fallback,
    validIds,
    message,
  );
  assert.equal(badCourse?.courseId, 'de');

  // AI relevant: false derse null döner.
  assert.equal(parseAiSuggestionJson('{"relevant":false}', fallback, validIds, message), null);

  // Bozuk JSON'da fallback korunur.
  assert.deepEqual(parseAiSuggestionJson('not json at all', fallback, validIds, message), fallback);
});

test('buildAppsScriptSnippet: URL, anahtar, PropertiesService ve etiketi içerir', () => {
  const code = buildAppsScriptSnippet('https://pid.example/', 'tok123', 'AGU-Ders');
  assert.match(code, /https:\/\/pid\.example\/api\/mail-ingest/);
  assert.match(code, /tok123/);
  assert.match(code, /label:AGU-Ders newer_than:7d/);
  // Boşluklu etiket Gmail arama sözdizimine çevrilir.
  assert.match(buildAppsScriptSnippet('https://pid.example', 'tok', 'AGU Dersler'), /label:AGU-Dersler newer_than:7d/);
  assert.match(code, /PropertiesService\.getScriptProperties/);
});

test('POST /api/mail-ingest: kapsam doğrulaması, kopyasız ingest, AI kota yedeği ve resolve akışı', async () => {
  const db = sqliteD1();
  try {
    // Anahtarsız → 401
    const unauth = await mailIngestRequest(
      new Request('https://pid.example/api/mail-ingest', { method: 'POST', body: '{}' }),
      { DB: db.DB },
    );
    assert.equal(unauth.status, 401);

    // Yanlış kapsamlı anahtar (quick-note) → 403
    const wrongToken = await createMailToken(db.DB, ['quick-note']);
    const wrongScope = await mailIngestRequest(
      new Request('https://pid.example/api/mail-ingest', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${wrongToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ messageId: 'm0', subject: 'DE Exam', body: '18.12.2026' }),
      }),
      { DB: db.DB },
    );
    assert.equal(wrongScope.status, 403);

    const token = await createMailToken(db.DB, ['mail-ingest']);
    let aiCalls = 0;
    const mockAi = {
      async run() {
        aiCalls++;
        return {
          response: JSON.stringify({
            relevant: true,
            kind: 'exam',
            urgency: 'high',
            courseId: 'de',
            title: 'DE Midterm 2 (B204)',
            facts: [{ quote: 'Exam is on 18.12.2026 at 14:00 in B204', tr: '18 Aralık 14:00 tarihinde B204 salonunda yapılacak.' }],
            startDate: '2026-12-18',
            endDate: null,
          }),
        };
      },
    };

    const payload = {
      emails: [
        {
          messageId: 'gmail-msg-1',
          sender: 'hocam@agu.edu.tr',
          subject: 'DE Midterm 2',
          body: 'Exam is on 18.12.2026 at 14:00 in B204.',
          receivedAt: 1796650000000,
        },
        {
          messageId: 'gmail-msg-2',
          sender: 'kulup@agu.edu.tr',
          subject: 'Müzik akşamı',
          body: 'Kampüste konser var, hepinizi bekleriz.',
          receivedAt: 1796650100000,
        },
      ],
    };

    const res1 = await mailIngestRequest(
      new Request('https://pid.example/api/mail-ingest', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }),
      { DB: db.DB, AI: mockAi },
    );
    assert.equal(res1.status, 200);
    const body1 = await res1.json();
    assert.equal(body1.created, 1);
    assert.equal(body1.skipped, 1);
    assert.equal(body1.duplicates, 0);
    assert.equal(body1.aiUsed, 1);
    assert.equal(aiCalls, 1);

    // Aynı mail tekrar gönderilince kopya oluşturmamalı ve AI çağırmamalı.
    const res2 = await mailIngestRequest(
      new Request('https://pid.example/api/mail-ingest', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ emails: [payload.emails[0]] }),
      }),
      { DB: db.DB, AI: mockAi },
    );
    const body2 = await res2.json();
    assert.equal(body2.created, 0);
    assert.equal(body2.duplicates, 1);
    assert.equal(aiCalls, 1);

    // AI günlük kotası dolduğunda bile ingest başarısız olmaz; kural tabanlı yedekle öneri üretir.
    db.sqlite
      .prepare('INSERT INTO usage_counters(key,amount) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET amount=excluded.amount')
      .run(aiKey(), USAGE_BUDGET.aiNeuronsPerDay);

    const res3 = await mailIngestRequest(
      new Request('https://pid.example/api/mail-ingest', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messageId: 'gmail-msg-3',
          sender: 'prof@agu.edu.tr',
          subject: 'LA dersi iptal edildi',
          body: 'Bugünkü LA dersi yapılmayacaktır.',
          receivedAt: 1796650200000,
        }),
      }),
      { DB: db.DB, AI: mockAi },
    );
    assert.equal(res3.status, 200);
    const body3 = await res3.json();
    assert.equal(body3.created, 1);
    assert.equal(body3.aiUsed, 0);
    assert.equal(aiCalls, 1);

    // GET /api/mail-suggestions bekleyen 2 öneriyi döndürür.
    const listRes = await mailSuggestionsRequest(
      new Request('https://pid.example/api/mail-suggestions', { method: 'GET' }),
      '/api/mail-suggestions',
      { DB: db.DB },
    );
    assert.equal(listRes.status, 200);
    const listBody = await listRes.json();
    assert.equal(listBody.suggestions.length, 2);
    assert.equal(listBody.suggestions[0].title, 'LA dersi iptal edildi');
    assert.equal(listBody.suggestions[1].title, 'DE Midterm 2 (B204)');

    // Geçersiz resolve durumu → 400
    const badResolve = await mailSuggestionsRequest(
      new Request(`https://pid.example/api/mail-suggestions/${listBody.suggestions[0].id}/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'deleted' }),
      }),
      `/api/mail-suggestions/${listBody.suggestions[0].id}/resolve`,
      { DB: db.DB },
    );
    assert.equal(badResolve.status, 400);

    // Dismiss sonrası listeden düşer.
    const resolveOk = await mailSuggestionsRequest(
      new Request(`https://pid.example/api/mail-suggestions/${listBody.suggestions[0].id}/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'dismissed' }),
      }),
      `/api/mail-suggestions/${listBody.suggestions[0].id}/resolve`,
      { DB: db.DB },
    );
    assert.equal(resolveOk.status, 200);

    const afterList = await (
      await mailSuggestionsRequest(
        new Request('https://pid.example/api/mail-suggestions', { method: 'GET' }),
        '/api/mail-suggestions',
        { DB: db.DB },
      )
    ).json();
    assert.equal(afterList.suggestions.length, 1);

    // Bilinmeyen ID → 404
    const notFound = await mailSuggestionsRequest(
      new Request('https://pid.example/api/mail-suggestions/missing-id/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'accepted' }),
      }),
      '/api/mail-suggestions/missing-id/resolve',
      { DB: db.DB },
    );
    assert.equal(notFound.status, 404);
  } finally {
    db.close();
  }
});

test('mail-ingest: günlük hız sınırı (429) ve mailEnabled push tercihi kontrolü', async () => {
  const db = sqliteD1();
  try {
    const token = await createMailToken(db.DB, ['mail-ingest']);

    // VAPID çifti + gerçek P-256 abonelik anahtarı oluştur
    const vapidPair = await crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      true,
      ['sign', 'verify'],
    );
    const vapidPubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', vapidPair.publicKey));
    const vapidJwk = await crypto.subtle.exportKey('jwk', vapidPair.privateKey);
    const toB64Url = (u8) =>
      Buffer.from(u8).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const subPair = await crypto.subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      ['deriveBits'],
    );
    const subPubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', subPair.publicKey));
    const subAuth = crypto.getRandomValues(new Uint8Array(16));

    db.sqlite
      .prepare(
        'INSERT INTO push_subscriptions(id,endpoint,p256dh,auth,user_agent,created_at,updated_at) VALUES(?,?,?,?,?,?,?)',
      )
      .run(
        'sub-1',
        'https://fcm.googleapis.com/fcm/send/test-sub',
        toB64Url(subPubRaw),
        toB64Url(subAuth),
        'test',
        Date.now(),
        Date.now(),
      );

    const env = {
      DB: db.DB,
      VAPID_PUBLIC_KEY: toB64Url(vapidPubRaw),
      VAPID_PRIVATE_KEY: vapidJwk.d,
      VAPID_SUBJECT: 'mailto:test@example.com',
    };

    let pushCount = 0;
    const mockFetch = async () => {
      pushCount++;
      return new Response('', { status: 201 });
    };

    // Varsayılan mailEnabled=true → acil sınav maili push göndermeli.
    const r1 = await mailIngestRequest(
      new Request('https://pid.example/api/mail-ingest', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messageId: 'push-test-1',
          sender: 'dr@agu.edu.tr',
          subject: 'DE Final Exam Date',
          body: `Final exam is on ${daysFromNow(10)}.`,
        }),
      }),
      env,
      mockFetch,
    );
    assert.equal((await r1.json()).pushed, 1);
    assert.equal(pushCount, 1);

    // mailEnabled=false yapılınca push gönderilmemeli (okuma/sınav tercihleri korunur).
    const prefRes = await pushRequest(
      new Request('https://pid.example/api/push/prefs', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mailEnabled: false }),
      }),
      '/api/push/prefs',
      env,
    );
    const prefBody = await prefRes.json();
    assert.equal(prefBody.prefs.mailEnabled, false);
    assert.equal(prefBody.prefs.readingEnabled, true);

    // Eski PushSettings tam gövde gönderir ama mailEnabled göndermez → kapalı tercih korunmalı.
    const legacyPut = await pushRequest(
      new Request('https://pid.example/api/push/prefs', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ readingEnabled: false, readingHour: 20, examEnabled: true, examDaysBefore: [2] }),
      }),
      '/api/push/prefs',
      env,
    );
    const legacyBody = await legacyPut.json();
    assert.equal(legacyBody.prefs.mailEnabled, false);
    assert.equal(legacyBody.prefs.readingEnabled, false);
    assert.equal(legacyBody.prefs.readingHour, 20);

    const r2 = await mailIngestRequest(
      new Request('https://pid.example/api/mail-ingest', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messageId: 'push-test-2',
          sender: 'dr@agu.edu.tr',
          subject: 'LA Quiz 3',
          body: `Quiz 3 on ${daysFromNow(11)}.`,
        }),
      }),
      env,
      mockFetch,
    );
    assert.equal((await r2.json()).pushed, 0);
    assert.equal(pushCount, 1);

    // Günlük limit dolu → 429 mail_rate_limit
    db.sqlite
      .prepare('INSERT INTO usage_counters(key,amount) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET amount=excluded.amount')
      .run(`mi:${new Date().toISOString().slice(0, 10)}`, MAIL_INGEST_PER_DAY);

    const limited = await mailIngestRequest(
      new Request('https://pid.example/api/mail-ingest', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messageId: 'push-test-3',
          sender: 'dr@agu.edu.tr',
          subject: 'DE Quiz',
          body: 'Quiz tomorrow.',
        }),
      }),
      env,
      mockFetch,
    );
    assert.equal(limited.status, 429);
    assert.equal((await limited.json()).code, 'mail_rate_limit');
    assert.ok(MAIL_AI_NEURONS > 0);
  } finally {
    db.close();
  }
});

test('MailSuggestionsCard ve MailSyncSettings render testi', async () => {
  const { default: MailSuggestionsCard } = await loadComponent(
    '../src/components/MailSuggestionsCard.tsx',
    import.meta.url,
  );
  const { default: MailSyncSettings } = await loadComponent(
    '../src/components/MailSyncSettings.tsx',
    import.meta.url,
  );

  const emptyHtml = renderToStaticMarkup(
    createElement(MailSuggestionsCard, {
      suggestions: [],
      courses: COURSES,
      onAddExam: () => {},
      onAddNote: () => {},
      onDismiss: () => {},
    }),
  );
  assert.equal(emptyHtml, '');

  const cardHtml = renderToStaticMarkup(
    createElement(MailSuggestionsCard, {
      suggestions: [
        {
          id: 's1',
          kind: 'exam',
          urgency: 'high',
          courseId: 'de',
          title: 'DE Midterm 2',
          summary: 'B204 salonunda 14:00',
          startDate: '2026-12-18',
          endDate: null,
          sender: 'dr@agu.edu.tr',
          subject: 'Midterm 2 Announcement',
          receivedAt: 1796650000000,
          status: 'pending',
          createdAt: 1796650000000,
          resolvedAt: null,
        },
      ],
      courses: COURSES,
      onAddExam: () => {},
      onAddNote: () => {},
      onDismiss: () => {},
    }),
  );
  assert.match(cardHtml, /DE Midterm 2/);
  assert.match(cardHtml, /B204 salonunda/);
  assert.match(cardHtml, /Sınavlara ekle/);
  assert.match(cardHtml, /Not ekle/);
  assert.match(cardHtml, /Yoksay/);

  const settingsHtml = renderToStaticMarkup(
    createElement(MailSyncSettings, { demo: false, readOnly: false }),
  );
  assert.match(settingsHtml, /AGÜ Mail bağlantısı/);
  assert.match(settingsHtml, /Anahtar oluştur/);
});

test('preFilterEmail: Türkçe ekli sınav/ödev/iptal yazımlarını yakalar', () => {
  const ref = '2026-12-07';
  const cases = [
    ['Vizeler hakkında', 'Vizeler 12 Kasım tarihinde yapılacaktır.', 'exam'],
    ['Finaller', 'Finaller 5 Ocak haftasında başlıyor.', 'exam'],
    ['Ders iptali', 'Yarınki ders iptali hakkında bilginize.', 'cancellation'],
    ['Ödevler', "Ödevlerinizi 10 Aralık'a kadar yükleyiniz.", 'deadline'],
    ['Sınav duyurusu', 'Sınavınız ertelenmiştir.', 'cancellation'],
  ];
  for (const [subject, body, kind] of cases) {
    const r = preFilterEmail({ sender: 'x@agu.edu.tr', subject, body }, COURSES, ref);
    assert.equal(r.relevant, true, subject);
    assert.equal(r.heuristic.kind, kind, subject);
    // Ders eşleşmesi yok → kural tabanlı yedek push tetiklemez.
    assert.equal(r.heuristic.urgency, 'normal', subject);
  }

  const withCourse = preFilterEmail(
    { sender: 'x@agu.edu.tr', subject: 'EE201 vizeleri', body: "Vizeler 18 Aralık'ta B204'te yapılacak." },
    COURSES,
    ref,
  );
  assert.equal(withCourse.heuristic.kind, 'exam');
  assert.equal(withCourse.heuristic.urgency, 'high');
  assert.equal(withCourse.heuristic.courseId, 'ee201');
  assert.equal(withCourse.heuristic.startDate, '2026-12-18');
});

test('preFilterEmail: bülten kalıpları acil üretmez, "ara sınav" tarih sayılmaz, geçmiş tarih acil değildir', () => {
  const ref = '2026-12-07';
  const club = preFilterEmail(
    { sender: 'kulup@agu.edu.tr', subject: 'Final project showcase', body: 'Club newsletter: our final project showcase is on December 20.' },
    COURSES,
    ref,
  );
  assert.equal(club.relevant, true);
  assert.notEqual(club.heuristic.kind, 'exam');
  assert.equal(club.heuristic.urgency, 'normal');

  const event = preFilterEmail(
    { sender: 'kulup@agu.edu.tr', subject: 'Kulüp etkinliği', body: 'Due to high demand, the event moved to Hall B on Dec 12.' },
    COURSES,
    ref,
  );
  assert.equal(event.relevant, false);

  const ara = preFilterEmail(
    { sender: 'dr@agu.edu.tr', subject: 'MATH 207 duyuru', body: '2 ara sınav ve 1 final olacak.' },
    COURSES,
    ref,
  );
  assert.equal(ara.heuristic.courseId, 'de');
  assert.equal(ara.heuristic.startDate, null);
  assert.equal(ara.heuristic.urgency, 'normal');
  assert.deepEqual(extractDatesFromText('Ödevin 3 eki var, 2 ara sınav yapılacak.', ref), []);

  const past = preFilterEmail(
    { sender: 'dr@agu.edu.tr', subject: 'DE midterm sonuçları', body: 'DE midterm 2 sınavı 12.11.2026 tarihinde yapıldı.' },
    COURSES,
    ref,
  );
  assert.equal(past.heuristic.kind, 'exam');
  assert.equal(past.heuristic.urgency, 'normal');
  assert.equal(past.heuristic.startDate, '2026-11-12');

  // Geçmiş ve gelecek tarih birlikteyse gelecekteki odak alınır.
  const makeup = preFilterEmail(
    { sender: 'dr@agu.edu.tr', subject: 'DE telafi sınavı', body: '12.11.2026 vizesine giremeyenler için telafi 20.12.2026.' },
    COURSES,
    ref,
  );
  assert.equal(makeup.heuristic.startDate, '2026-12-20');
  assert.equal(makeup.heuristic.endDate, null);
  assert.equal(makeup.heuristic.urgency, 'high');

  // Ders kodlu "final project" sınav değil, tarihli teslimdir.
  const project = preFilterEmail(
    { sender: 'dr@agu.edu.tr', subject: 'MATH 207 final project', body: 'Final project due 20.12.2026.' },
    COURSES,
    ref,
  );
  assert.equal(project.heuristic.kind, 'deadline');
  assert.equal(project.heuristic.urgency, 'high');

  const base = { kind: 'exam', urgency: 'high', courseId: 'de', title: 'x', summary: '', startDate: '2026-11-01', endDate: null };
  assert.equal(clampPastUrgency(base, ref).urgency, 'normal');
  assert.equal(clampPastUrgency({ ...base, endDate: '2026-12-10' }, ref).urgency, 'high');
  assert.equal(clampPastUrgency({ ...base, startDate: '2026-12-20' }, ref).urgency, 'high');
  assert.equal(clampPastUrgency({ ...base, startDate: null }, ref).urgency, 'high');
});

function runAppsScript(code, { messages, respond, props = new Map() }) {
  const sent = [];
  const logs = [];
  const PropertiesService = {
    getScriptProperties: () => ({
      getProperty: (k) => props.get(k) ?? null,
      setProperty: (k, v) => props.set(k, v),
    }),
  };
  const GmailApp = {
    search: () => [
      {
        getMessages: () =>
          messages.map((m) => ({
            getId: () => m.id,
            getFrom: () => 'dr@agu.edu.tr',
            getSubject: () => m.subject ?? 'DE Sınav',
            getPlainBody: () => m.body ?? 'Sınav 18.12.2026',
            getBody: () => m.html ?? '',
            getAttachments: () => (m.attachments ?? []).map((name) => ({ getName: () => name })),
            getDate: () => new Date(1796650000000),
          })),
      },
    ],
  };
  const UrlFetchApp = {
    fetch: (url, opts) => {
      sent.push({ url, opts });
      return respond(opts);
    },
  };
  const Utilities = { newBlob: (str) => ({ getBytes: () => Buffer.from(str, 'utf8') }) };
  const Logger = { log: (m) => logs.push(String(m)) };
  const sync = new Function(
    'GmailApp', 'PropertiesService', 'UrlFetchApp', 'Utilities', 'Logger',
    `${code}\nreturn syncAguMailsToPid;`,
  )(GmailApp, PropertiesService, UrlFetchApp, Utilities, Logger);
  sync();
  return { sent, logs, props, seen: JSON.parse(props.get('PID_SEEN_IDS') ?? '[]') };
}

test('Apps Script şablonu: kalıcı 4xx partiyi atlar, 429/401/5xx/ağ hatasında yeniden dener, bayt sınırına sığar', () => {
  const code = buildAppsScriptSnippet('https://pid.example', 'a'.repeat(64), 'AGU');
  const messages = [{ id: 'g1' }, { id: 'g2' }];
  const reply = (status) => () => ({ getResponseCode: () => status, getContentText: () => '{"code":"x"}' });

  assert.deepEqual(runAppsScript(code, { messages, respond: reply(200) }).seen, ['g1', 'g2']);

  const poisoned = runAppsScript(code, { messages, respond: reply(413) });
  assert.deepEqual(poisoned.seen, ['g1', 'g2']);
  assert.match(poisoned.logs.join('\n'), /parti atlandi/);
  assert.deepEqual(runAppsScript(code, { messages, respond: reply(400) }).seen, ['g1', 'g2']);

  for (const status of [401, 403, 429, 500, 503]) {
    const r = runAppsScript(code, { messages, respond: reply(status) });
    assert.deepEqual(r.seen, [], `status ${status}`);
    assert.match(r.logs.join('\n'), /yeniden denenecek/);
  }

  const offline = runAppsScript(code, {
    messages,
    respond: () => {
      throw new Error('DNS error');
    },
  });
  assert.deepEqual(offline.seen, []);
  assert.match(offline.logs.join('\n'), /ag hatasi/);

  // Emoji yoğun 12 mail: yalnızca 10'u gider, gövde sunucu sınırının altında kalır ve şemadan geçer.
  const heavy = Array.from({ length: 12 }, (_, i) => ({ id: `h${i}`, subject: '😀'.repeat(150), body: '😀'.repeat(2000) }));
  const big = runAppsScript(code, { messages: heavy, respond: reply(200) });
  const payload = big.sent[0].opts.payload;
  assert.ok(Buffer.byteLength(payload, 'utf8') < MAX_MAIL_INGEST_BYTES, `${Buffer.byteLength(payload, 'utf8')} bayt`);
  const parsed = mailIngestPayloadSchema.safeParse(JSON.parse(payload));
  assert.equal(parsed.success, true);
  assert.equal(parsed.data.emails.length, 10);
  assert.ok(parsed.data.emails.every((e) => e.body.length > 0));
});

async function ingest(db, token, body, env = {}) {
  const res = await mailIngestRequest(
    new Request('https://pid.example/api/mail-ingest', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
    { DB: db.DB, ...env },
  );
  return { status: res.status, body: await res.json() };
}

const counter = (db, key) =>
  db.sqlite.prepare('SELECT amount FROM usage_counters WHERE key=?').get(key)?.amount ?? 0;

test('mail-ingest: mail AI alt tavanı ortak bütçeyi korur; ortak bütçe doluysa alt tavan payı iade edilir', async () => {
  const db = sqliteD1();
  try {
    const token = await createMailToken(db.DB);
    let aiCalls = 0;
    const AI = {
      async run() {
        aiCalls++;
        return { response: '{"relevant":true}' };
      },
    };
    // Konular farklı: aynı gönderen + aynı konu 48 saat içinde kopya sayılır.
    const exam = (id) => ({ messageId: id, sender: 'dr@agu.edu.tr', subject: `DE Midterm ${id}`, body: `Exam on ${daysFromNow(9)}.` });

    // Normal: iki sayaç da 1 mail kadar artar.
    const ok = await ingest(db, token, exam('cap-1'), { AI });
    assert.equal(ok.body.aiUsed, 1);
    assert.equal(counter(db, mailAiKey()), MAIL_AI_NEURONS);
    assert.equal(counter(db, aiKey()), MAIL_AI_NEURONS);

    // Mail alt tavanı dolu → AI çağrılmaz, ortak bütçeye dokunulmaz, yine de öneri oluşur.
    db.sqlite.prepare('UPDATE usage_counters SET amount=? WHERE key=?').run(USAGE_BUDGET.mailAiNeuronsPerDay, mailAiKey());
    const capped = await ingest(db, token, exam('cap-2'), { AI });
    assert.equal(capped.body.created, 1);
    assert.equal(capped.body.aiUsed, 0);
    assert.equal(aiCalls, 1);
    assert.equal(counter(db, aiKey()), MAIL_AI_NEURONS);
    assert.ok(USAGE_BUDGET.mailAiNeuronsPerDay < USAGE_BUDGET.aiNeuronsPerDay);

    // Ortak bütçe dolu → alt tavandan ayrılan pay geri verilir.
    db.sqlite.prepare('UPDATE usage_counters SET amount=0 WHERE key=?').run(mailAiKey());
    db.sqlite.prepare('UPDATE usage_counters SET amount=? WHERE key=?').run(USAGE_BUDGET.aiNeuronsPerDay, aiKey());
    const global = await ingest(db, token, exam('cap-3'), { AI });
    assert.equal(global.body.aiUsed, 0);
    assert.equal(aiCalls, 1);
    assert.equal(counter(db, mailAiKey()), 0);
  } finally {
    db.close();
  }
});

test('mail-ingest: parti içi kopya, geçmiş tarihli AI "high" kırpması ve 10 maillik partide D1 sorgu bütçesi', async () => {
  const db = sqliteD1();
  try {
    const token = await createMailToken(db.DB);
    const AI = {
      async run() {
        return {
          response: JSON.stringify({ relevant: true, kind: 'exam', urgency: 'high', courseId: 'de', title: 'Eski sınav', summary: 'x', startDate: daysFromNow(-30), endDate: null }),
        };
      },
    };
    const emails = Array.from({ length: 10 }, (_, i) => ({
      messageId: i === 9 ? 'batch-0' : `batch-${i}`,
      sender: 'dr@agu.edu.tr',
      subject: `MATH 207 Midterm ${i}`,
      body: `Midterm exam on ${daysFromNow(5)}.`,
    }));
    const before = db.metrics.queries;
    const r = await ingest(db, token, { emails }, { AI });
    const used = db.metrics.queries - before;
    assert.equal(r.status, 200);
    assert.equal(r.body.created, 9);
    assert.equal(r.body.duplicates, 1);
    // Workers Free istek başına 50 D1 sorgusu; push için pay bırakılır.
    assert.ok(used <= 42, `D1 sorgu sayısı ${used}`);

    const list = await (
      await mailSuggestionsRequest(new Request('https://pid.example/api/mail-suggestions'), '/api/mail-suggestions', { DB: db.DB })
    ).json();
    assert.equal(list.suggestions.length, 9);
    assert.ok(list.suggestions.every((s) => s.urgency === 'normal'));
  } finally {
    db.close();
  }
});

test('resolveMailSuggestionRemote: ağ hatası, sunucu hatası ve başarıda hiçbir zaman fırlatmaz', async () => {
  const realFetch = globalThis.fetch;
  const calls = [];
  try {
    globalThis.fetch = async () => {
      throw new TypeError('Failed to fetch');
    };
    const offline = await resolveMailSuggestionRemote('a/b', 'accepted', 'Öneri durumu güncellenemedi.');
    assert.equal(offline.ok, false);
    assert.match(offline.error, /Öneri durumu güncellenemedi/);

    globalThis.fetch = async () => Response.json({ error: 'Öneri bulunamadı.', code: 'not_found' }, { status: 404 });
    const missing = await resolveMailSuggestionRemote('x', 'dismissed', 'fallback');
    assert.equal(missing.ok, false);
    assert.ok(missing.error.length > 0);

    globalThis.fetch = async (url, init) => {
      calls.push({ url, init });
      return Response.json({ ok: true });
    };
    assert.deepEqual(await resolveMailSuggestionRemote('a/b', 'dismissed', 'fallback'), { ok: true });
    assert.equal(calls[0].url, '/api/mail-suggestions/a%2Fb/resolve');
    assert.equal(calls[0].init.method, 'POST');
    assert.deepEqual(JSON.parse(calls[0].init.body), { status: 'dismissed' });
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('preFilterEmail: kampüs etkinlikleri elenir, dersle ilgili mail korunur, "dersler online" değişiklik sayılır', () => {
  const ref = '2026-12-07';
  const filter = (subject, body) => preFilterEmail({ sender: 'x@agu.edu.tr', subject, body }, COURSES, ref);

  for (const [subject, body] of [
    ['Konferans Duyurusu / Conference Announcement', 'Prof. Dr. X, 8 Aralık 2026 Salı günü saat 15.00 konferans verecektir.'],
    ['Konser Duyurusu – Concert Announcement', 'AGÜ Kültür ve Edebiyat Kulübü sunar: Halk Müziği Konseri, 9 Aralık 2026.'],
    ['Kan Bağış Kampanyası Hk.', 'Kızılay tarafından 7 Aralık 2026 tarihinde kan bağışı kampanyası düzenlenecektir.'],
    ['Kariyer Merkezi Haftalık Etkinlik Takvimi', '07 - 11 Aralık 2026 haftası etkinlik programımız ektedir.'],
  ]) {
    const r = filter(subject, body);
    assert.equal(r.relevant, false, subject);
    assert.equal(r.reason, 'campus_event', subject);
  }

  // Ders eşleşmesi veya sınav sinyali varsa etkinlik kelimesi (salon adı vb.) elemeye yol açmaz.
  const exam = filter('DE Midterm', 'Midterm exam will be held in the conference hall on 18.12.2026.');
  assert.equal(exam.relevant, true);
  assert.equal(exam.heuristic.kind, 'exam');
  assert.equal(exam.heuristic.urgency, 'high');

  // Son başvuru tarihli duyuru (ör. staj) etkinlik sayılmaz.
  const internship = filter('Ulusal Staj Programı Başvuruları', 'Başvurular 14 Aralık 2026 tarihine kadar, son teslim tarihi.');
  assert.equal(internship.relevant, true);
  assert.equal(internship.heuristic.kind, 'deadline');

  const online = filter(
    'Önemli Duyuru - Important Notice',
    'Olumsuz hava koşulları nedeniyle 8 Aralık 2026 Salı Günü tüm dersler online (Teams üzerinden) yapılacaktır.',
  );
  assert.equal(online.relevant, true);
  assert.equal(online.heuristic.kind, 'cancellation');
  assert.equal(online.heuristic.urgency, 'normal');
});

test('mailDuplicateKey: görünen ad, Re:/Fwd: ve boşluk/noktalama farkını yok sayar', () => {
  const a = mailDuplicateKey('"Öğrenci İşleri Otomasyon Sistemi" <sis@agu.edu.tr>', 'Önemli Bilgilendirme/Important Announcement');
  const b = mailDuplicateKey('SIS@agu.edu.tr', 'Re: Önemli Bilgilendirme/ Important Announcement');
  assert.equal(a, b);
  assert.notEqual(a, mailDuplicateKey('notices@agu.edu.tr', 'Önemli Bilgilendirme/Important Announcement'));
  assert.notEqual(a, mailDuplicateKey('sis@agu.edu.tr', 'Sınav Programı'));
  assert.equal(mailDuplicateKey('sis@agu.edu.tr', 'Re: '), null);
});

test('mail-ingest: aynı duyurunun kopyaları 48 saat içinde tek öneri olur; son aktarım zamanı yazılır', async () => {
  const db = sqliteD1();
  try {
    const token = await createMailToken(db.DB);
    const deviceRow = () => db.sqlite.prepare('SELECT last_used_at FROM device_tokens').get();
    assert.equal(deviceRow().last_used_at, null);

    const now = Date.now();
    const notice = (id, subject, receivedAt) => ({
      messageId: id,
      sender: '"Öğrenci İşleri Otomasyon Sistemi" <sis@agu.edu.tr>',
      subject,
      body: `DE dersinin sınavı ${daysFromNow(6)} tarihinde yapılacaktır.`,
      receivedAt,
    });

    // Aynı partide iki kopya (konu boşluk farkıyla) → 1 öneri.
    const first = await ingest(db, token, {
      emails: [
        notice('sis-1', 'Önemli Bilgilendirme/Important Announcement', now - 3_600_000),
        notice('sis-2', 'Önemli Bilgilendirme/ Important Announcement', now - 1_800_000),
      ],
    });
    assert.equal(first.status, 200);
    assert.equal(first.body.created, 1);
    assert.equal(first.body.duplicates, 1);
    assert.ok(deviceRow().last_used_at >= now);

    // Sonraki partide üçüncü kopya → yine kopya.
    const third = await ingest(db, token, notice('sis-3', 'Önemli Bilgilendirme/Important Announcement', now));
    assert.equal(third.body.created, 0);
    assert.equal(third.body.duplicates, 1);

    // Aynı konu 48 saatten uzak bir zamanda → yeni duyuru sayılır.
    const later = await ingest(db, token, notice('sis-4', 'Önemli Bilgilendirme/Important Announcement', now - 5 * 86_400_000));
    assert.equal(later.body.created, 1);

    // Farklı konu → ayrı öneri.
    const other = await ingest(db, token, notice('sis-5', 'DE Sınav Programı', now));
    assert.equal(other.body.created, 1);
  } finally {
    db.close();
  }
});

const WEATHER_BODY = [
  'Abdullah Gül Üniversitesi 07.12.2026',
  '',
  'Değerli AGÜ Ailesi,',
  '',
  'Olumsuz hava koşulları nedeniyle 8 Aralık 2026 Salı günü yüz yüze eğitime ara verilmiştir. Dersler aynı saatlerde çevrim içi işlenecektir.',
  '',
  'Saygılarımızla,',
  'Rektörlük',
  '',
  'Dear AGU Family,',
  '',
  'Face-to-face education is suspended on December 8, 2026 due to adverse weather.',
].join('\n');
const WEATHER_QUOTE = 'Dersler aynı saatlerde çevrim içi işlenecektir.';

test('preFilterEmail özeti: antet, tarih, hitap ve kapanışı atlayıp asıl cümleyi alır', () => {
  const r = preFilterEmail(
    { sender: 'sis@agu.edu.tr', subject: 'Önemli Bilgilendirme/Important Announcement', body: WEATHER_BODY },
    COURSES,
    '2026-12-07',
  );
  assert.equal(r.relevant, true);
  const summary = r.heuristic.summary;
  assert.match(summary, /^Olumsuz hava koşulları nedeniyle 8 Aralık 2026/);
  assert.match(summary, /çevrim içi/);
  assert.doesNotMatch(summary, /Değerli|Abdullah Gül|Saygılarımızla|Dear|Face-to-face/);
  assert.ok(summary.length <= 300);

  // Aynı satırdaki hitap da atılır; konu tekrarı satırı özete girmez.
  const inline = preFilterEmail(
    {
      sender: 'sis@agu.edu.tr',
      subject: 'DE Sınav Programı',
      body: `DE Sınav Programı\nSayın öğrenciler, DE ara sınavı ${daysFromNow(5)} tarihinde B204 salonunda yapılacaktır.`,
    },
    COURSES,
    '2026-12-07',
  );
  assert.match(inline.heuristic.summary, /^DE ara sınavı/);

  // Uzun gövde kelime sınırında kısaltılır.
  const long = preFilterEmail(
    { sender: 'x@agu.edu.tr', subject: 'DE Ödev', body: `DE ödevi teslim tarihi ${daysFromNow(4)}. ${'Açıklama metni '.repeat(40)}` },
    COURSES,
    '2026-12-07',
  );
  assert.ok(long.heuristic.summary.length <= 300);
  assert.match(long.heuristic.summary, /metni\.\.\.$/);

  // Gövdede anlamlı satır yoksa konu kullanılır.
  const empty = preFilterEmail(
    { sender: 'x@agu.edu.tr', subject: 'Re: DE Midterm Duyurusu', body: `Değerli Öğrenciler,\n${daysFromNow(3)}` },
    COURSES,
    '2026-12-07',
  );
  assert.equal(empty.heuristic.summary, 'DE Midterm Duyurusu');
});

test('aiResponseText: dize, hazır nesne ve OpenAI biçimli yanıtları metne çevirir', async () => {
  const { aiResponseText, TEXT_MODEL } = await import('../worker/ai-models.ts');
  assert.doesNotMatch(TEXT_MODEL, /llama-3\.1-8b/);
  assert.equal(aiResponseText({ response: '{"a":1}' }), '{"a":1}');
  assert.equal(aiResponseText({ response: { a: 1 } }), '{"a":1}');
  assert.equal(aiResponseText({ choices: [{ message: { content: 'merhaba' } }] }), 'merhaba');
  assert.equal(aiResponseText({ choices: [{ message: { content: null } }] }), '');
  assert.equal(aiResponseText(null), '');
  assert.equal(aiResponseText('düz'), 'düz');
});

test('mail-ingest: AI yanıtı nesne olarak gelse de kullanılır; AI hatasında anlamlı kural tabanlı özet kalır', async () => {
  const db = sqliteD1();
  try {
    const token = await createMailToken(db.DB);
    const calls = [];
    const objectAi = {
      async run(model, input) {
        calls.push({ model, input });
        return {
          response: {
            relevant: true,
            kind: 'cancellation',
            urgency: 'normal',
            courseId: null,
            title: 'Yüz yüze eğitime ara verildi',
            facts: [{ quote: WEATHER_QUOTE, tr: '8 Aralık 2026 Salı dersler çevrim içi işlenecek.' }],
            startDate: '2026-12-08',
            endDate: null,
          },
        };
      },
    };
    const mail = (id, subject) => ({
      messageId: id,
      sender: 'sis@agu.edu.tr',
      subject,
      body: WEATHER_BODY,
      receivedAt: Date.now(),
    });
    const ok = await ingest(db, token, mail('obj-1', 'Önemli Bilgilendirme'), { AI: objectAi });
    assert.equal(ok.body.created, 1);
    assert.equal(calls[0].model, '@cf/meta/llama-3.3-70b-instruct-fp8-fast');
    assert.ok(calls[0].input.max_tokens >= 512);

    const failingAi = {
      async run() {
        throw new Error('5028: model deprecated');
      },
    };
    const originalWarn = console.warn;
    console.warn = () => {};
    try {
      const fallback = await ingest(db, token, mail('obj-2', 'Hava Durumu Duyurusu'), { AI: failingAi });
      assert.equal(fallback.body.created, 1);
    } finally {
      console.warn = originalWarn;
    }

    const rows = db.sqlite.prepare('SELECT subject,title,summary FROM mail_suggestions ORDER BY subject').all();
    const byAi = rows.find((r) => r.subject === 'Önemli Bilgilendirme');
    assert.equal(byAi.title, 'Yüz yüze eğitime ara verildi');
    assert.equal(byAi.summary, '8 Aralık 2026 Salı dersler çevrim içi işlenecek.');
    const byRules = rows.find((r) => r.subject === 'Hava Durumu Duyurusu');
    assert.match(byRules.summary, /^Olumsuz hava koşulları/);
  } finally {
    db.close();
  }
});

test('gmailSearchUrl: gönderen adresi + konu araması, hesap seçimi ve geçersiz girdiler', async () => {
  const { gmailSearchUrl, isValidMailAccount } = await import('../src/lib/mail-link.ts');
  const url = gmailSearchUrl('"Öğrenci İşleri" <sis@agu.edu.tr>', 'Re: Önemli "Duyuru"');
  assert.ok(url.startsWith('https://mail.google.com/mail/u/0/#search/'));
  const query = decodeURIComponent(url.split('#search/')[1]);
  assert.equal(query, 'from:sis@agu.edu.tr subject:"Önemli Duyuru"');

  const withAccount = gmailSearchUrl('sis@agu.edu.tr', 'Sınav', 'ogrenci.agu@gmail.com');
  assert.ok(withAccount.startsWith('https://mail.google.com/mail/?authuser=ogrenci.agu%40gmail.com#search/'));
  // Geçersiz hesap (yol/parça enjeksiyonu dahil) yok sayılır.
  assert.ok(gmailSearchUrl('sis@agu.edu.tr', 'Sınav', 'kötü/../#x').includes('/mail/u/0/'));
  assert.equal(isValidMailAccount('a@b.co'), true);
  assert.equal(isValidMailAccount('a@b'), false);

  // Adres yoksa yalnızca konu; ikisi de yoksa bağlantı yok.
  assert.equal(
    decodeURIComponent(gmailSearchUrl('Öğrenci İşleri', 'Sınav').split('#search/')[1]),
    'subject:"Sınav"',
  );
  assert.equal(gmailSearchUrl('', '  '), null);
});

test('MailSuggestionsCard: her öneride yeni sekmede açılan "Gmail\'de aç" bağlantısı', async () => {
  const { default: MailSuggestionsCard } = await loadComponent(
    '../src/components/MailSuggestionsCard.tsx',
    import.meta.url,
  );
  const html = renderToStaticMarkup(
    createElement(MailSuggestionsCard, {
      suggestions: [
        {
          id: 's1',
          kind: 'announcement',
          urgency: 'normal',
          courseId: null,
          title: 'Önemli Duyuru',
          summary: 'Değerli AGÜ Ailesi,',
          startDate: null,
          endDate: null,
          sender: 'sis@agu.edu.tr',
          subject: 'Önemli Duyuru - Important Notice',
          receivedAt: 1796650000000,
          status: 'pending',
          createdAt: 1796650000000,
          resolvedAt: null,
        },
      ],
      courses: COURSES,
      onAddExam: () => {},
      onAddNote: () => {},
      onDismiss: () => {},
    }),
  );
  assert.match(html, /class="mail-suggestion-open" href="https:\/\/mail\.google\.com\/mail\/u\/0\/#search\/from%3Asis%40agu\.edu\.tr/);
  assert.match(html, /target="_blank" rel="noopener noreferrer"/);
  assert.match(html, /Gmail&#x27;de aç/);

  const { default: MailSyncSettings } = await loadComponent(
    '../src/components/MailSyncSettings.tsx',
    import.meta.url,
  );
  const settingsHtml = renderToStaticMarkup(createElement(MailSyncSettings, { demo: false, readOnly: false }));
  assert.match(settingsHtml, /Gmail hesabı \(isteğe bağlı\)/);
});
