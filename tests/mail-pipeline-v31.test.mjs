// v3.1 Paket 4: AGÜ mail hattı — ek dosya adları, HTML yedeği, nabız, aksiyonlar, geri alma, sessiz durma uyarısı.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  buildMailPlanBlock,
  isMailSyncSilent,
  mailIngestItemSchema,
  mailIngestPayloadSchema,
  mailSuggestionActions,
  MAIL_SILENT_WARN_MS,
} from '../src/lib/mail-suggestions.ts';
import { buildAppsScriptSnippet } from '../src/lib/apps-script.ts';
import { preFilterEmail } from '../src/lib/mail-prefilter.ts';
import { DEFAULT_COURSES, skipCourseSlotsForWeek } from '../src/lib/academics.ts';
import { blocksSchema } from '../src/lib/timeline.ts';
import { buildNotifications } from '../src/lib/notifications.ts';
import { devicesRequest } from '../worker/devices.ts';
import { mailIngestRequest, mailSuggestionsRequest } from '../worker/mail-ingest.ts';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';
import { loadComponent } from './helpers/load-tsx.mjs';

const { default: MailSuggestionsCard } = loadComponent('../src/components/MailSuggestionsCard.tsx', import.meta.url);
const daysFromNow = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const TODAY = new Date().toISOString().slice(0, 10);

async function createMailToken(DB) {
  const res = await devicesRequest(
    new Request('https://pid.example/api/devices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Gmail AGÜ', scopes: ['mail-ingest'] }),
    }),
    '/api/devices',
    { DB },
  );
  assert.equal(res.status, 200);
  return res.token;
}
async function ingest(db, token, body) {
  const res = await mailIngestRequest(
    new Request('https://pid.example/api/mail-ingest', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
    { DB: db.DB },
  );
  return { status: res.status, body: await res.json() };
}
const suggestionsReq = (db, path, init = { method: 'GET' }) =>
  mailSuggestionsRequest(new Request(`https://pid.example${path}`, init), path.split('?')[0], { DB: db.DB });
const resolveReq = (db, id, status) =>
  suggestionsReq(db, `/api/mail-suggestions/${id}/resolve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status }),
  });

test('ingest şeması: attachments opsiyonel (eski betik uyumlu), fazlası reddedilmez kırpılır; boş liste = nabız', () => {
  const legacy = mailIngestItemSchema.parse({ messageId: 'm1', subject: 'x', body: 'y' });
  assert.deepEqual(legacy.attachments, []);
  const many = mailIngestItemSchema.parse({
    messageId: 'm2',
    attachments: [...Array.from({ length: 20 }, (_, i) => `dosya-${i}.pdf`), '  ', 'x'.repeat(300)],
  });
  assert.equal(many.attachments.length, 15);
  assert.ok(many.attachments.every((n) => n.length > 0 && n.length <= 120));
  const heartbeat = mailIngestPayloadSchema.safeParse({ emails: [] });
  assert.equal(heartbeat.success, true);
  assert.deepEqual(heartbeat.data.emails, []);
  assert.equal(mailIngestPayloadSchema.safeParse({ emails: Array.from({ length: 11 }, (_, i) => ({ messageId: `m${i}` })) }).success, false);
});

test('preFilterEmail: ek dosya adı (DE_Vize_Programi.pdf) sinyal sayılır; ek olmadan aynı mail elenir', () => {
  const base = { sender: 'ogrenci@agu.edu.tr', subject: 'Bilgilendirme', body: 'Ekteki dosyayı inceleyiniz.' };
  assert.equal(preFilterEmail(base, DEFAULT_COURSES, TODAY).relevant, false);
  const withFile = preFilterEmail({ ...base, attachments: ['DE_Vize_Programi.pdf'] }, DEFAULT_COURSES, TODAY);
  assert.equal(withFile.relevant, true);
  assert.equal(withFile.heuristic.kind, 'exam');
  assert.equal(withFile.heuristic.courseId, 'de');
  // Başlık/özet ek adından değil konu ve gövdeden gelir.
  assert.equal(withFile.heuristic.title, 'Bilgilendirme');
});

test('aksiyon uygunluğu, plan bloğu ve haftalık ders çizme', () => {
  const slots = [
    { id: 's1', courseId: 'de', skippedTerm: false },
    { id: 's2', courseId: 'de', skippedTerm: true },
    { id: 's3', courseId: 'calc', skippedTerm: false },
  ];
  assert.deepEqual(mailSuggestionActions({ kind: 'cancellation', courseId: 'de' }, slots), {
    crossWeek: true,
    openProject: false,
    addToPlan: false,
  });
  assert.equal(mailSuggestionActions({ kind: 'cancellation', courseId: 'ee999' }, slots).crossWeek, false);
  assert.equal(mailSuggestionActions({ kind: 'cancellation', courseId: null }, slots).crossWeek, false);
  assert.deepEqual(mailSuggestionActions({ kind: 'deadline', courseId: null }, []), {
    crossWeek: false,
    openProject: true,
    addToPlan: true,
  });
  assert.equal(mailSuggestionActions({ kind: 'exam', courseId: 'de' }, slots).openProject, false);

  const { skips, count } = skipCourseSlotsForWeek(
    { '2026-12-07': { s2: 'attend', s3: 'skip' } },
    slots,
    'de',
    '2026-12-07',
  );
  assert.equal(count, 2);
  assert.deepEqual(skips, { '2026-12-07': { s1: 'skip', s3: 'skip' } }, 'dönem boyu boş oturumun attend istisnası kalkar');
  assert.deepEqual(skipCourseSlotsForWeek(undefined, slots, 'yok', '2026-12-07'), { skips: {}, count: 0 });

  const study = buildMailPlanBlock({ title: 'EE201 ödev teslimi', summary: 'Rapor yükle.', courseId: 'de' }, 'b1', {
    validCourseIds: ['de'],
  });
  assert.equal(study.category, 'study');
  assert.equal(study.subject, 'de');
  assert.equal(blocksSchema.safeParse([study]).success, true);
  const personal = buildMailPlanBlock({ title: 'x'.repeat(150), summary: '', courseId: 'gone' }, 'b2', {
    validCourseIds: ['de'],
    fallbackActivity: 'Kişisel proje',
  });
  assert.equal(personal.category, 'personal');
  assert.equal(personal.title.length, 100);
  assert.equal(blocksSchema.safeParse([personal]).success, true);
});

test('sessiz durma: 48 saat eşiği; hiç kullanılmamış anahtarda oluşturma zamanı esas; Bildirim Merkezi uyarısı', () => {
  const now = Date.UTC(2026, 11, 9, 12);
  assert.equal(isMailSyncSilent(now - MAIL_SILENT_WARN_MS + 60_000, 0, now), false);
  assert.equal(isMailSyncSilent(now - MAIL_SILENT_WARN_MS - 60_000, 0, now), true);
  assert.equal(isMailSyncSilent(null, now - 3_600_000, now), false, 'yeni anahtar henüz uyarı vermez');
  assert.equal(isMailSyncSilent(null, now - 3 * 86_400_000, now), true);
  const list = buildNotifications({
    mailSuggestions: [],
    upcomingExams: [],
    readingStatus: null,
    backup: { due: false, days: null },
    sync: { failed: 0, error: false },
    staleProjects: [],
    lowStockCount: 0,
    mailSilent: true,
  });
  assert.deepEqual(list.map((n) => [n.id, n.level, n.title.key]), [['mail:silent', 'warning', 'notif.mailSilent']]);
});

function runScript(code, { messages, respond, props = new Map(), now = 1_796_650_000_000 }) {
  const sent = [];
  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor(...args) {
      super(...(args.length ? args : [now]));
    }
    static now() {
      return now;
    }
  }
  const sync = new Function(
    'GmailApp', 'PropertiesService', 'UrlFetchApp', 'Utilities', 'Logger', 'Date',
    `${code}\nreturn syncAguMailsToPid;`,
  )(
    {
      search: () => [
        {
          getMessages: () =>
            messages.map((m) => ({
              getId: () => m.id,
              getFrom: () => 'dr@agu.edu.tr',
              getSubject: () => m.subject ?? 'Duyuru',
              getPlainBody: () => m.plain ?? '',
              getBody: () => m.html ?? '',
              getAttachments: () => (m.attachments ?? []).map((n) => ({ getName: () => n })),
              getDate: () => new RealDate(now - 60_000),
            })),
        },
      ],
    },
    { getScriptProperties: () => ({ getProperty: (k) => props.get(k) ?? null, setProperty: (k, v) => props.set(k, v) }) },
    { fetch: (url, opts) => (sent.push(JSON.parse(opts.payload)), respond()) },
    { newBlob: (s) => ({ getBytes: () => Buffer.from(s, 'utf8') }) },
    { log() {} },
    FakeDate,
  );
  sync();
  return { sent, props };
}
const ok = () => ({ getResponseCode: () => 200, getContentText: () => '{"ok":true}' });

test('Apps Script: yalnızca HTML gövde düz metne çevrilir, ek adları gider; yeni mail yokken 6 saatte bir nabız', () => {
  const code = buildAppsScriptSnippet('https://pid.example', 'a'.repeat(64), 'AGU');
  const html =
    '<html><head><style>.x{color:red}</style></head><body><p>DE &amp; Calculus</p><div>Vize&nbsp;18.12.2026</div><script>alert(1)</script></body></html>';
  const run = runScript(code, {
    messages: [{ id: 'h1', plain: '   ', html, attachments: ['Vize_Programi.pdf', 'logo.png'] }],
    respond: ok,
  });
  assert.equal(run.sent.length, 1);
  const item = run.sent[0].emails[0];
  assert.match(item.body, /DE & Calculus/);
  assert.match(item.body, /Vize 18\.12\.2026/);
  assert.doesNotMatch(item.body, /color:red|alert|</);
  assert.deepEqual(item.attachments, ['Vize_Programi.pdf', 'logo.png']);
  assert.equal(mailIngestPayloadSchema.safeParse(run.sent[0]).success, true);
  const lastPing = Number(run.props.get('PID_LAST_PING'));
  assert.ok(lastPing > 0, 'başarılı gönderim nabız zamanını da yazar');

  // Aynı mail tekrar görülmez → 6 saat dolmadan istek yok; dolunca boş nabız; nabız başarısızsa zaman yazılmaz.
  const props = run.props;
  assert.equal(runScript(code, { messages: [{ id: 'h1' }], respond: ok, props, now: lastPing + 3_600_000 }).sent.length, 0);
  const later = runScript(code, { messages: [{ id: 'h1' }], respond: ok, props, now: lastPing + 7 * 3_600_000 });
  assert.deepEqual(later.sent, [{ emails: [] }]);
  assert.equal(Number(props.get('PID_LAST_PING')), lastPing + 7 * 3_600_000);
  const fail = () => ({ getResponseCode: () => 503, getContentText: () => '' });
  const failed = runScript(code, { messages: [], respond: fail, props, now: lastPing + 20 * 3_600_000 });
  assert.equal(failed.sent.length, 1);
  assert.equal(Number(props.get('PID_LAST_PING')), lastPing + 7 * 3_600_000);
});

test('Worker: nabız yalnızca son kullanım zamanını yazar (öneri/sınır yok); ek adıyla gelen sınav maili öneri olur', async () => {
  const db = sqliteD1();
  try {
    const token = await createMailToken(db.DB);
    const row = () => db.sqlite.prepare('SELECT last_used_at FROM device_tokens').get();
    const before = Date.now();
    const beat = await ingest(db, token, { emails: [] });
    assert.equal(beat.status, 200);
    assert.equal(beat.body.heartbeat, true);
    assert.ok(row().last_used_at >= before);
    assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS n FROM mail_suggestions').get().n, 0);
    assert.equal(
      db.sqlite.prepare("SELECT COUNT(*) AS n FROM usage_counters WHERE key LIKE 'mail%'").get().n,
      0,
      'nabız günlük aktarım sınırından düşmez',
    );
    const res = await ingest(db, token, {
      emails: [{ messageId: 'att-1', sender: 'dr@agu.edu.tr', subject: 'Bilgilendirme', body: `Detaylar ekte. ${daysFromNow(5)}`, attachments: ['DE_Vize_Programi.pdf'] }],
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.created, 1);
  } finally {
    db.close();
  }
});

test('Worker: includeResolved son çözülenleri döndürür; resolve "pending" geri alır (resolved_at temizlenir)', async () => {
  const db = sqliteD1();
  try {
    const token = await createMailToken(db.DB);
    await ingest(db, token, {
      emails: [
        { messageId: 'r1', sender: 'dr@agu.edu.tr', subject: 'DE vize sınavı', body: `Vize ${daysFromNow(4)} tarihinde.` },
        { messageId: 'r2', sender: 'dr@agu.edu.tr', subject: 'Calculus ödev teslimi', body: `Ödev son teslim ${daysFromNow(6)}.` },
      ],
    });
    const plain = await (await suggestionsReq(db, '/api/mail-suggestions')).json();
    assert.equal(plain.suggestions.length, 2);
    assert.equal(plain.recentResolved, undefined, 'parametresiz yanıt eskisiyle aynı');
    const [first] = plain.suggestions;

    assert.equal((await resolveReq(db, first.id, 'accepted')).status, 200);
    const withResolved = await (await suggestionsReq(db, '/api/mail-suggestions?includeResolved=1')).json();
    assert.equal(withResolved.suggestions.length, 1);
    assert.deepEqual(withResolved.recentResolved.map((s) => [s.id, s.status]), [[first.id, 'accepted']]);
    assert.ok(withResolved.recentResolved[0].resolvedAt > 0);

    const undo = await resolveReq(db, first.id, 'pending');
    assert.equal(undo.status, 200);
    const back = await (await suggestionsReq(db, '/api/mail-suggestions?includeResolved=1')).json();
    assert.equal(back.suggestions.length, 2);
    assert.deepEqual(back.recentResolved, []);
    assert.equal(back.suggestions.find((s) => s.id === first.id).resolvedAt, null);
    assert.equal((await resolveReq(db, first.id, 'deleted')).status, 400);
    assert.equal((await resolveReq(db, 'yok', 'pending')).status, 404);
  } finally {
    db.close();
  }
});

test('MailSuggestionsCard: iptal → "O günü çiz" (gün yoksa haftası), son tarih → proje/plan; son işlem yapılanlar + geri al uyarısı', () => {
  const base = {
    urgency: 'high',
    summary: 'Özet',
    endDate: null,
    sender: 'dr@agu.edu.tr',
    subject: 'Konu',
    receivedAt: 1,
    status: 'pending',
    createdAt: 1,
    resolvedAt: null,
  };
  const suggestions = [
    { ...base, id: 'c1', kind: 'cancellation', courseId: 'de', title: 'DE dersi iptal', startDate: '2099-12-10' },
    { ...base, id: 'c2', kind: 'cancellation', courseId: 'de', title: 'DE dersi iptal, gün yok', startDate: null },
    { ...base, id: 'd1', kind: 'deadline', courseId: null, title: 'Rapor teslimi', startDate: '2099-12-12' },
  ];
  const html = renderToStaticMarkup(
    createElement(MailSuggestionsCard, {
      suggestions,
      courses: DEFAULT_COURSES,
      scheduleSlots: [{ id: 's1', courseId: 'de', weekday: 4 }],
      recentResolved: [{ ...base, id: 'x1', kind: 'exam', courseId: 'de', title: 'Eski öneri', startDate: null, status: 'accepted', resolvedAt: 5 }],
      onAddExam() {},
      onAddNote() {},
      onDismiss() {},
      onCrossDay() {},
      onCrossWeek() {},
      onOpenProject() {},
      onAddToPlan() {},
      onUndo() {},
    }),
  );
  assert.match(html, /class="button primary" data-mail-action="cross-day"/);
  assert.match(html, /O günü çiz/);
  assert.equal((html.match(/data-mail-action="cross-day"/g) ?? []).length, 1);
  assert.match(html, /data-mail-action="cross-week"/);
  assert.match(html, /haftasını programdan çiz/);
  assert.match(html, /data-mail-action="open-project"/);
  assert.match(html, /data-mail-action="add-to-plan"/);
  assert.equal((html.match(/data-mail-action="cross-week"/g) ?? []).length, 1, 'yalnızca günü yazmayan iptal önerisinde');
  assert.match(html, /Son işlem yapılanlar \(1\)/);
  // Yalnızca çözülmüş öneri varken de kart görünür (geri alınabilsin).
  const onlyResolved = renderToStaticMarkup(
    createElement(MailSuggestionsCard, {
      suggestions: [],
      courses: DEFAULT_COURSES,
      recentResolved: [{ ...base, id: 'x1', kind: 'exam', courseId: 'de', title: 'Eski', startDate: null, status: 'dismissed', resolvedAt: 5 }],
      onAddExam() {},
      onAddNote() {},
      onDismiss() {},
      onUndo() {},
    }),
  );
  assert.match(onlyResolved, /data-testid="mail-recent"/);
});
