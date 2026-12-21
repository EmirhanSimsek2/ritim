// Gerileme testleri: Worker medya yarışı, R2 silme dayanıklılığı, AI bütçe iadesi, çıkış başlığı ve quick-notes hız sınırı.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import worker from '../worker/index.ts';
import { aiKey } from '../worker/usage-budget.ts';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';
import { memoryR2 } from './helpers/memory-r2.mjs';

const VALID_KEY = 'synthetic-test-key-with-sufficient-length-32-chars';
const KEY_HASH = createHash('sha256').update(VALID_KEY).digest('hex');
const ORIGIN = 'https://ritim.test';

const makeNote = (id) => ({
  id,
  version: 1,
  createdAt: 1000,
  updatedAt: 1000,
  kind: 'note',
  title: 'Test',
  doc: { type: 'doc', content: [] },
  text: '',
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
});

const png = (size = 64, fill = 7) => {
  const b = new Uint8Array(size);
  b.set([0x89, 0x50, 0x4e, 0x47]);
  for (let i = 4; i < size; i++) b[i] = fill;
  return b;
};

const webm = (size = 64) => {
  const b = new Uint8Array(size);
  b.set([0x1a, 0x45, 0xdf, 0xa3]);
  return b;
};

async function setup({ wrapBucket, ai } = {}) {
  const db = sqliteD1();
  const r2 = memoryR2();
  const bucket = wrapBucket ? wrapBucket(r2.bucket, db, r2) : r2.bucket;
  const env = {
    DB: db.DB,
    LOGIN_KEY_HASH: KEY_HASH,
    MEDIA: bucket,
    ASSETS: { fetch() { throw Error('Unexpected asset request'); } },
    ...(ai ? { AI: ai } : {}),
  };
  const raw = (path, { method = 'GET', body, cookie, headers = {} } = {}) => {
    const h = { 'CF-Connecting-IP': '203.0.113.42', Origin: ORIGIN, ...headers };
    if (cookie) h.Cookie = cookie;
    return worker.fetch(new Request(ORIGIN + path, { method, headers: h, body }), env);
  };
  const loginRes = await raw('/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: VALID_KEY }),
  });
  const cookie = loginRes.headers.get('Set-Cookie').split(';')[0];
  const putNote = async (id = 'n-hard-1') => {
    const res = await raw(`/api/notes/${id}`, {
      method: 'PUT',
      cookie,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ baseVersion: 0, note: makeNote(id) }),
    });
    assert.equal(res.status, 200);
  };
  return { db, r2, env, raw, cookie, putNote };
}

test('Eşzamanlı PUT /api/media/:id yarışı mevcut canlı R2 nesnesini silmez ve üzerine yazmaz', async () => {
  const original = png(64, 11);
  const attacker = png(80, 22);
  let raced = false;
  const t = await setup({
    wrapBucket(base, db) {
      return {
        ...base,
        async put(key, body, options) {
          if (!raced) {
            raced = true;
            // İkinci istek R2'ye ulaşmadan önce ilk istek R2 + D1 yazımını tamamlamış olsun.
            await base.put(key, original, options);
            db.sqlite
              .prepare('INSERT INTO media(id,note_id,kind,mime,bytes,created_at) VALUES(?,?,?,?,?,?)')
              .run(key, 'n-hard-1', 'image', 'image/png', original.byteLength, 1000);
          }
          return base.put(key, body, options);
        },
      };
    },
  });
  try {
    await t.putNote('n-hard-1');
    const res = await t.raw('/api/media/race-media-1?note=n-hard-1&kind=image', {
      method: 'PUT',
      cookie: t.cookie,
      body: attacker,
      headers: { 'Content-Type': 'image/png' },
    });
    assert.equal(res.status, 409);
    const live = await t.r2.bucket.get('race-media-1');
    assert.ok(live, 'Canlı R2 nesnesi yarış sırasında silinmemeli');
    assert.deepEqual(new Uint8Array(await live.arrayBuffer()), original, 'Canlı R2 içeriği üzerine yazılmamalı');
  } finally {
    t.db.close();
  }
});

test('DELETE /api/notes/:id ve DELETE /api/media/:id D1 sonrası R2 hatasında 503 dönmez ve 1000+ anahtarı parçalar', async () => {
  const deleteChunks = [];
  let failDelete = false;
  const t = await setup({
    wrapBucket(base) {
      return {
        ...base,
        async delete(keys) {
          if (failDelete) throw Error('Transient R2 error');
          const list = Array.isArray(keys) ? keys : [keys];
          deleteChunks.push(list.length);
          assert.ok(list.length <= 1000, `R2 delete çağrısı en çok 1000 anahtar almalı, gelen: ${list.length}`);
          return base.delete(keys);
        },
      };
    },
  });
  try {
    await t.putNote('n-many-media');
    const ins = t.db.sqlite.prepare(
      'INSERT INTO media(id,note_id,kind,mime,bytes,created_at) VALUES(?,?,?,?,?,?)',
    );
    t.db.sqlite.exec('BEGIN');
    for (let i = 0; i < 1005; i++) {
      ins.run(`m-bulk-${String(i).padStart(4, '0')}`, 'n-many-media', 'image', 'image/png', 16, 1000);
    }
    t.db.sqlite.exec('COMMIT');

    const delNote = await t.raw('/api/notes/n-many-media?baseVersion=1', {
      method: 'DELETE',
      cookie: t.cookie,
    });
    assert.equal(delNote.status, 200);
    assert.deepEqual(deleteChunks, [1000, 5]);

    await t.putNote('n-fail-r2');
    const up = await t.raw('/api/media/media-r2fail-1?note=n-fail-r2&kind=image', {
      method: 'PUT',
      cookie: t.cookie,
      body: png(),
      headers: { 'Content-Type': 'image/png' },
    });
    assert.equal(up.status, 200);
    assert.equal(up.headers.get('X-Content-Type-Options'), 'nosniff');

    failDelete = true;
    const delMedia = await t.raw('/api/media/media-r2fail-1', { method: 'DELETE', cookie: t.cookie });
    assert.equal(delMedia.status, 200);
    assert.equal(delMedia.headers.get('X-Content-Type-Options'), 'nosniff');
  } finally {
    t.db.close();
  }
});

test('Medya GET ve çıkış yanıtları güvenlik başlıklarını taşır', async () => {
  const t = await setup();
  try {
    await t.putNote('n-sec-1');
    const up = await t.raw('/api/media/media-sec-01?note=n-sec-1&kind=image', {
      method: 'PUT',
      cookie: t.cookie,
      body: png(),
      headers: { 'Content-Type': 'image/png' },
    });
    assert.equal(up.status, 200);
    const got = await t.raw('/api/media/media-sec-01', { cookie: t.cookie });
    assert.equal(got.status, 200);
    assert.equal(got.headers.get('Referrer-Policy'), 'no-referrer');
    assert.equal(got.headers.get('X-Frame-Options'), 'DENY');

    const logout = await t.raw('/api/logout', { method: 'POST', cookie: t.cookie });
    assert.equal(logout.status, 200);
    assert.equal(logout.headers.get('Clear-Site-Data'), '"cache"');
  } finally {
    t.db.close();
  }
});

test('transcribe: R2 okuma hatasında ayrılan günlük AI nöron payı iade edilir', async () => {
  const t = await setup({
    ai: { async run() { throw Error('AI çağrılmamalı'); } },
    wrapBucket(base) {
      return {
        ...base,
        async get() {
          throw Error('R2 temporary outage');
        },
      };
    },
  });
  try {
    await t.putNote('n-tr-1');
    const up = await t.raw('/api/media/audio-tr-01?note=n-tr-1&kind=audio', {
      method: 'PUT',
      cookie: t.cookie,
      body: webm(4096),
      headers: { 'Content-Type': 'audio/webm' },
    });
    assert.equal(up.status, 200);

    const res = await t.raw('/api/media/audio-tr-01/transcribe', {
      method: 'POST',
      cookie: t.cookie,
    });
    assert.equal(res.status, 503);
    const row = await t.env.DB.prepare('SELECT amount FROM usage_counters WHERE key=?')
      .bind(aiKey())
      .first();
    assert.equal(row?.amount ?? 0, 0, 'R2 hatasında ayrılan AI nöronları iade edilmeli');
  } finally {
    t.db.close();
  }
});

test('POST /api/quick-notes: ardışık başarısız Bearer denemeleri 429 hız sınırına takılır', async () => {
  const t = await setup();
  try {
    const fakeToken = 'f'.repeat(64);
    for (let i = 0; i < 20; i++) {
      const res = await t.raw('/api/quick-notes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${fakeToken}`,
        },
        body: JSON.stringify({ id: `qn-${i}`, text: 'x' }),
      });
      assert.equal(res.status, 401, `Deneme ${i + 1} 401 olmalı`);
    }
    const blocked = await t.raw('/api/quick-notes', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fakeToken}`,
      },
      body: JSON.stringify({ id: 'qn-blocked', text: 'x' }),
    });
    assert.equal(blocked.status, 429);
    assert.equal((await blocked.json()).code, 'too_many_attempts');
    assert.equal(blocked.headers.get('Retry-After'), '900');
  } finally {
    t.db.close();
  }
});

test('/mcp ve /api/mail-ingest beklenmeyen DB hatasında 503 + requestId döner ve hassas veri loglamaz', async () => {
  const originalError = console.error;
  const logged = [];
  console.error = (...args) => logged.push(args);
  const secretMsg = 'user=secret@agu.edu.tr token=supersecret123';
  const throwingEnv = {
    DB: {
      prepare() {
        throw new TypeError(secretMsg);
      },
      async batch() {
        throw new TypeError(secretMsg);
      },
    },
    LOGIN_KEY_HASH: KEY_HASH,
    ASSETS: { fetch: async () => new Response('ok') },
  };
  try {
    const mcpRes = await worker.fetch(
      new Request(`${ORIGIN}/mcp?leak=querytoken999`, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + 'a'.repeat(64), 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', secretBody: 'gizli-icerik' }),
      }),
      throwingEnv,
    );
    assert.equal(mcpRes.status, 503);
    const mcpBody = await mcpRes.json();
    assert.equal(mcpBody.code, 'server_unavailable');
    assert.ok(typeof mcpBody.requestId === 'string' && mcpBody.requestId.length > 0);

    const mailRes = await worker.fetch(
      new Request(`${ORIGIN}/api/mail-ingest?token=leakquery888`, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + 'b'.repeat(64), 'Content-Type': 'application/json' },
        body: JSON.stringify({ emails: [{ subject: 'gizli-mail-konusu' }] }),
      }),
      throwingEnv,
    );
    assert.equal(mailRes.status, 503);
    const mailBody = await mailRes.json();
    assert.equal(mailBody.code, 'server_unavailable');
    assert.ok(typeof mailBody.requestId === 'string' && mailBody.requestId.length > 0);
    assert.notEqual(mcpBody.requestId, mailBody.requestId);

    assert.equal(logged.length, 2);
    const serialized = JSON.stringify(logged);
    assert.match(serialized, /\/mcp/);
    assert.match(serialized, /\/api\/mail-ingest/);
    assert.match(serialized, /TypeError/);
    assert.ok(serialized.includes(mcpBody.requestId));
    assert.ok(serialized.includes(mailBody.requestId));
    assert.doesNotMatch(serialized, /querytoken999|leakquery888|supersecret123|secret@agu|gizli-icerik|gizli-mail-konusu|aaaa|bbbb/);
  } finally {
    console.error = originalError;
  }
});
