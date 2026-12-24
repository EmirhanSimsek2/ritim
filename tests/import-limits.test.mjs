// A record the app accepts must survive backup → restore, and a restore must not overwrite edits made meanwhile.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import worker from '../worker/index.ts';
import { prepareImport, parseBackupNotes } from '../src/lib/import-backup.ts';
import { CONFIG_MAX_BYTES, IMPORT_BODY_MAX_BYTES, IMPORT_CHUNK_BYTES, NOTE_BODY_MAX_BYTES, STATE_BODY_MAX_BYTES, jsonBytes } from '../src/lib/limits.ts';
import { createEmptyNote } from '../src/lib/notes.ts';
import { initialState } from '../src/lib/model.ts';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';

const TOKEN = 'b'.repeat(64);
function setup() {
  const db = sqliteD1();
  const { entries: _e, days: _d, habitDays: _h, ...config } = initialState();
  db.sqlite.prepare("INSERT INTO tracker_meta(id,revision,config) VALUES('owner',7,?)").run(JSON.stringify(config));
  db.sqlite.prepare('INSERT INTO sessions(token_hash,expires_at) VALUES(?,?)').run(createHash('sha256').update(TOKEN).digest('hex'), Date.now() + 60000);
  const call = async (path, payload, method) => {
    const response = await worker.fetch(new Request('https://ritim.test' + path, {
      method: method ?? (payload === undefined ? 'GET' : 'POST'),
      headers: { Origin: 'https://ritim.test', Cookie: 'ritim_session=' + TOKEN, 'Content-Type': 'application/json' },
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    }), { DB: db.DB });
    return { status: response.status, data: await response.json() };
  };
  return { ...db, call };
}
const note = (id, patch = {}) => ({ ...createEmptyNote({ kind: 'note', space: null, inbox: false }), id, ...patch });

test('limits: restore accepts whatever a save accepts', () => {
  assert.ok(IMPORT_BODY_MAX_BYTES >= STATE_BODY_MAX_BYTES);
  assert.ok(CONFIG_MAX_BYTES < STATE_BODY_MAX_BYTES);
  assert.ok(NOTE_BODY_MAX_BYTES > IMPORT_CHUNK_BYTES);
});

test('a note above the batch size is saved, exported and restored without loss', async () => {
  const db = setup();
  try {
    const text = 'Laplace dönüşümü ve uygulamaları. '.repeat(3500);
    const doc = { type: 'doc', content: text.match(/.{1,300}/gs).map((value) => ({ type: 'paragraph', content: [{ type: 'text', text: value }] })) };
    const big = note('big', { doc, text, drawing: { updatedAt: 1, svg: `<svg>${'x'.repeat(230000)}</svg>` } });
    assert.ok(jsonBytes(big) > IMPORT_CHUNK_BYTES);
    assert.equal((await db.call('/api/notes/big', { baseVersion: 0, note: big }, 'PUT')).status, 200);
    const stored = (await db.call('/api/notes')).data.notes;

    const prepared = prepareImport(initialState(), 7, parseBackupNotes([...stored, note('small')]));
    const begin = await db.call('/api/import/begin', prepared.begin);
    for (const batch of prepared.notes)
      assert.equal((await db.call(`/api/import/${begin.data.id}/notes`, batch)).status, 200);
    assert.equal((await db.call(`/api/import/${begin.data.id}/commit`, { guard: begin.data.guard })).status, 200);
    const after = (await db.call('/api/notes')).data.notes;
    assert.deepEqual(after.map((item) => item.id).sort(), ['big', 'small']);
    const restored = after.find((item) => item.id === 'big');
    assert.equal(restored.text, big.text);
    assert.deepEqual(restored.drawing, big.drawing);
  } finally { db.close(); }
});

test('commit is refused when a note or part changed after the restore began', async () => {
  for (const change of ['notes', 'inventory']) {
    const db = setup();
    try {
      await db.call('/api/notes/live', { baseVersion: 0, note: note('live') }, 'PUT');
      const prepared = prepareImport(initialState(), 7, [{ note: note('fromBackup'), scene: null }], [], true);
      const begin = await db.call('/api/import/begin', prepared.begin);
      for (const batch of prepared.notes) await db.call(`/api/import/${begin.data.id}/notes`, batch);
      if (change === 'notes')
        assert.equal((await db.call('/api/notes/live', { baseVersion: 1, note: note('live', { title: 'Yeni' }) }, 'PUT')).status, 200);
      else db.sqlite.prepare("INSERT INTO inventory(id,version,updated_at,payload) VALUES('p1',1,5,'{}')").run();
      const commit = await db.call(`/api/import/${begin.data.id}/commit`, { guard: begin.data.guard });
      assert.equal(commit.status, 409, change);
      assert.deepEqual(db.sqlite.prepare('SELECT id FROM notes').all().map((row) => row.id), ['live']);
    } finally { db.close(); }
  }
});
