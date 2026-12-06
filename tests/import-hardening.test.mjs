// Gerileme testleri: yedek içe aktarımında yetim medya temizliği, not kimliği ve gelecek tarih korumaları.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import worker from '../worker/index.ts';
import { prepareImport, parseBackupNotes } from '../src/lib/import-backup.ts';
import { blankDay, initialState, shiftDate, today } from '../src/lib/model.ts';
import { noteSchema } from '../src/lib/notes.ts';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';
import { memoryR2 } from './helpers/memory-r2.mjs';

const makeNote = (id, extra = {}) => ({
  id,
  version: 2,
  createdAt: 1000,
  updatedAt: 2000,
  kind: 'note',
  title: 'Not ' + id,
  doc: { type: 'doc', content: [] },
  text: 'Metin ' + id,
  space: null,
  inbox: true,
  tags: [],
  stage: null,
  priority: null,
  pinned: false,
  archived: false,
  bom: [],
  links: [],
  media: [],
  drawing: null,
  ...extra,
});

function setup() {
  const db = sqliteD1();
  const r2 = memoryR2();
  const { entries, days, habitDays, ...config } = initialState();
  db.sqlite
    .prepare("INSERT INTO tracker_meta(id,revision,config) VALUES('owner',7,?)")
    .run(JSON.stringify(config));
  const token = 'b'.repeat(64);
  db.sqlite
    .prepare('INSERT INTO sessions(token_hash,expires_at) VALUES(?,?)')
    .run(createHash('sha256').update(token).digest('hex'), Date.now() + 60_000);
  const env = {
    DB: db.DB,
    MEDIA: r2.bucket,
    ASSETS: { fetch() { throw Error('Unexpected asset request'); } },
  };
  async function call(path, payload, method) {
    const response = await worker.fetch(
      new Request('https://ritim.test' + path, {
        method: method ?? (payload === undefined ? 'GET' : 'POST'),
        headers: {
          Origin: 'https://ritim.test',
          Cookie: 'ritim_session=' + token,
          'Content-Type': 'application/json',
        },
        ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
      }),
      env,
    );
    return { status: response.status, data: await response.json() };
  }
  return { db, r2, call };
}

test('Notlu yedek commit edilince silinen notların yetim medya satırları ve R2 dosyaları temizlenir', async () => {
  const { db, r2, call } = setup();
  try {
    // Canlıda iki not ve her birinin R2 medyası olsun; yedekte yalnızca n-keep kalıyor.
    for (const id of ['n-old', 'n-keep']) {
      db.sqlite
        .prepare('INSERT INTO notes(id,version,updated_at,archived,payload,scene) VALUES(?,?,?,?,?,?)')
        .run(id, 1, 1000, 0, JSON.stringify(makeNote(id)), null);
    }
    await r2.bucket.put('media-orphan-1', new Uint8Array([1, 2, 3]));
    await r2.bucket.put('media-kept-1', new Uint8Array([4, 5, 6]));
    db.sqlite
      .prepare('INSERT INTO media(id,note_id,kind,mime,bytes,created_at) VALUES(?,?,?,?,?,?)')
      .run('media-orphan-1', 'n-old', 'image', 'image/png', 3, 1000);
    db.sqlite
      .prepare('INSERT INTO media(id,note_id,kind,mime,bytes,created_at) VALUES(?,?,?,?,?,?)')
      .run('media-kept-1', 'n-keep', 'image', 'image/png', 3, 1000);

    const prepared = prepareImport(initialState(), 7, parseBackupNotes([makeNote('n-keep')]));
    const begin = await call('/api/import/begin', prepared.begin);
    assert.equal(begin.status, 200);
    const base = `/api/import/${begin.data.id}`;
    for (const batch of prepared.notes) {
      assert.equal((await call(`${base}/notes`, batch)).status, 200);
    }
    const commit = await call(`${base}/commit`, {});
    assert.equal(commit.status, 200);

    const rows = db.sqlite.prepare('SELECT id FROM media ORDER BY id').all().map((r) => r.id);
    assert.deepEqual(rows, ['media-kept-1']);
    assert.equal(await r2.bucket.get('media-orphan-1'), null, 'Yetim R2 nesnesi silinmeli');
    assert.ok(await r2.bucket.get('media-kept-1'), 'Kalan notun R2 nesnesi korunmalı');
  } finally {
    db.close();
  }
});

test('Not kimliği yalnızca rota karakterlerini ([A-Za-z0-9_-]) kabul eder', async () => {
  assert.equal(noteSchema.safeParse(makeNote('bad/id')).success, false);
  assert.equal(noteSchema.safeParse(makeNote('bad id')).success, false);
  assert.equal(noteSchema.safeParse(makeNote('ok_id-123')).success, true);

  const { db, call } = setup();
  try {
    const prepared = prepareImport(initialState(), 7);
    const begin = await call('/api/import/begin', { ...prepared.begin, notes: 1 });
    const res = await call(`/api/import/${begin.data.id}/notes`, [{ note: makeNote('bad/id'), scene: null }]);
    assert.equal(res.status, 400);
  } finally {
    db.close();
  }
});

test('Yedek içe aktarma gelecek tarih korumalarını uygular, yalnız planlı bloklara izin verir', async () => {
  const { db, call } = setup();
  try {
    const future = shiftDate(today(), 2);
    const prepared = prepareImport(initialState(), 7);
    const begin = await call('/api/import/begin', { ...prepared.begin, days: 1 });
    const base = `/api/import/${begin.data.id}`;

    const futureEntry = await call(`${base}/entries`, [
      {
        id: 'e-fut',
        date: future,
        kind: 'study',
        subject: 'ss',
        seconds: 600,
        topic: '',
        method: '',
        focus: null,
        learning: '',
        result: '',
        attempted: null,
        correct: null,
        obstacle: '',
      },
    ]);
    assert.equal(futureEntry.status, 400);
    assert.equal(futureEntry.data.code, 'future_date');

    const futureHabit = await call(`${base}/habit-days`, [
      { date: future, data: { logs: { h1: { status: 'done', note: '', obstacle: '' } } } },
    ]);
    assert.equal(futureHabit.status, 400);
    assert.equal(futureHabit.data.code, 'future_date');

    const futureDoneBlock = await call(`${base}/days`, [
      {
        date: future,
        data: {
          ...blankDay(),
          blocks: [
            {
              id: 'b1',
              lane: 'activity',
              title: 'Tamamlandı',
              start: 540,
              end: 600,
              category: 'study',
              subject: 'ss',
              status: 'happened',
              approximate: false,
              notes: '',
            },
          ],
        },
      },
    ]);
    assert.equal(futureDoneBlock.status, 400);
    assert.equal(futureDoneBlock.data.code, 'future_plan_only');

    const futureLog = await call(`${base}/days`, [{ date: future, data: { ...blankDay(), notes: 'Gelecek not' } }]);
    assert.equal(futureLog.status, 400);
    assert.equal(futureLog.data.code, 'future_log');

    const futureLearning = await call(`${base}/days`, [
      { date: future, data: { ...blankDay(), learnings: [{ id: 'l1', text: 'Öğrenme' }] } },
    ]);
    assert.equal(futureLearning.status, 400);
    assert.equal(futureLearning.data.code, 'future_learnings');

    // Yalnızca planlı blok içeren gelecek gün kabul edilmelidir.
    const plannedFuture = await call(`${base}/days`, [
      {
        date: future,
        data: {
          ...blankDay(),
          blocks: [
            {
              id: 'b2',
              lane: 'activity',
              title: 'Sınav çalışma planı',
              start: 540,
              end: 600,
              category: 'study',
              subject: 'ss',
              status: 'planned',
              approximate: false,
              notes: '',
            },
          ],
        },
      },
    ]);
    assert.equal(plannedFuture.status, 200);
    assert.equal((await call(`${base}/commit`, {})).status, 200);
  } finally {
    db.close();
  }
});
