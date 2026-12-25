import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import worker from '../worker/index.ts';
import { createEmptyNote } from '../src/lib/notes.ts';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';
import { memoryR2 } from './helpers/memory-r2.mjs';
import { runBackup } from '../scripts/backup-media.mjs';
import { runRestore, uploadUrl } from '../scripts/restore-media.mjs';

const BASE = 'https://ritim.test', TOKEN = 'e'.repeat(64), COOKIE = 'ritim_session=' + TOKEN;
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

function server() {
  const db = sqliteD1();
  db.sqlite.prepare('INSERT INTO sessions(token_hash,expires_at) VALUES(?,?)').run(createHash('sha256').update(TOKEN).digest('hex'), Date.now() + 60000);
  const env = { DB: db.DB, MEDIA: memoryR2().bucket };
  const fetchImpl = (url, { redirect: _redirect, ...init } = {}) => worker.fetch(new Request(url, init), env);
  return { db, fetchImpl, send: (path, init) => fetchImpl(BASE + path, { ...init, headers: { Cookie: COOKIE, Origin: BASE, ...init.headers } }) };
}

test('backed-up files return to an empty server; existing files are left alone', async (t) => {
  const outDir = await mkdtemp(join(tmpdir(), 'ritim-restore-media-'));
  t.after(() => rm(outDir, { recursive: true, force: true }));
  const note = { ...createEmptyNote({ kind: 'note', space: null, inbox: false }), id: 'note-1' };
  const addNote = (s) => s.send('/api/notes/note-1', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ baseVersion: 0, note }) });
  const base = { fetchImpl: null, baseUrl: BASE, cookie: COOKIE, outDir, log: () => {} };

  const first = server();
  assert.equal((await addNote(first)).status, 200);
  assert.equal((await first.send('/api/media/media-0001?note=note-1&kind=image', { method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: PNG })).status, 200);
  assert.equal((await first.send('/api/course-photos?id=photo-0001&courseId=de&termId=fall-2026&week=3&takenDate=2026-10-14&caption=Tahta', { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: PNG })).status, 200);
  assert.equal((await runBackup({ ...base, fetchImpl: first.fetchImpl })).downloaded, 2);
  assert.equal((await runRestore({ ...base, fetchImpl: first.fetchImpl })).missing, 0);

  const second = server();
  // Without its note the attachment is reported, the photo still goes through.
  const early = await runRestore({ ...base, fetchImpl: second.fetchImpl });
  assert.deepEqual([early.uploaded, early.failed.map((f) => f.error)], [1, ['not_found']]);
  assert.equal((await addNote(second)).status, 200);
  assert.equal((await runRestore({ ...base, fetchImpl: second.fetchImpl, dryRun: true })).uploaded, 0);
  assert.equal((await runRestore({ ...base, fetchImpl: second.fetchImpl })).uploaded, 1);
  const file = await second.send('/api/media/media-0001', { method: 'GET' });
  assert.deepEqual(new Uint8Array(await file.arrayBuffer()), PNG);
  const photo = second.db.sqlite.prepare('SELECT * FROM course_photos').get();
  assert.deepEqual([photo.id, photo.week, photo.caption], ['photo-0001', 3, 'Tahta']);
  first.db.close();
  second.db.close();
});

test('broken manifest entries never become a request', () => {
  assert.equal(uploadUrl({ type: 'media', id: '../x', noteId: 'n', kind: 'image' }), null);
  assert.equal(uploadUrl({ type: 'media', id: 'media-0001' }), null);
  assert.equal(uploadUrl({ type: 'other', id: 'media-0001' }), null);
});
