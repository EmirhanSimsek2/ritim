import test from 'node:test';
import assert from 'node:assert/strict';
import { memoryR2 } from './helpers/memory-r2.mjs';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';

test('put/get/head/delete round-trip with metadata', async () => {
  const r2 = memoryR2();
  await r2.bucket.put('a', new Uint8Array([1, 2, 3]), { httpMetadata: { contentType: 'audio/webm' } });
  const head = await r2.bucket.head('a');
  assert.equal(head.size, 3);
  assert.equal(head.httpMetadata.contentType, 'audio/webm');
  const object = await r2.bucket.get('a');
  assert.deepEqual([...new Uint8Array(await new Response(object.body).arrayBuffer())], [1, 2, 3]);
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  assert.equal(headers.get('content-type'), 'audio/webm');
  await r2.bucket.delete('a');
  assert.equal(await r2.bucket.get('a'), null);
  assert.equal(await r2.bucket.head('a'), null);
});

test('range reads: offset/length and suffix', async () => {
  const r2 = memoryR2();
  await r2.bucket.put('k', new Uint8Array([0, 1, 2, 3, 4, 5]));
  const mid = await r2.bucket.get('k', { range: { offset: 2, length: 3 } });
  assert.deepEqual([...new Uint8Array(await mid.arrayBuffer())], [2, 3, 4]);
  assert.deepEqual(mid.range, { offset: 2, length: 3 });
  const tail = await r2.bucket.get('k', { range: { suffix: 2 } });
  assert.deepEqual([...new Uint8Array(await tail.arrayBuffer())], [4, 5]);
  const open = await r2.bucket.get('k', { range: { offset: 4 } });
  assert.deepEqual([...new Uint8Array(await open.arrayBuffer())], [4, 5]);
  await assert.rejects(r2.bucket.get('k', { range: { offset: 99 } }));
});

test('byte limits reject oversize objects and total overflow', async () => {
  const r2 = memoryR2({ maxObjectBytes: 4, maxTotalBytes: 6 });
  await assert.rejects(r2.bucket.put('big', new Uint8Array(5)), /too large/);
  await r2.bucket.put('a', new Uint8Array(4));
  await assert.rejects(r2.bucket.put('b', new Uint8Array(3)), /byte limit/);
  await r2.bucket.put('a', new Uint8Array(2)); // overwrite frees the old size
  await r2.bucket.put('b', new Uint8Array(4));
  assert.equal(r2.totalBytes(), 6);
});

test('call counters and string/stream bodies', async () => {
  const r2 = memoryR2();
  await r2.bucket.put('s', 'merhaba');
  await r2.bucket.put('t', new Response('akış').body);
  await r2.bucket.get('s'); await r2.bucket.head('s'); await r2.bucket.delete(['s', 't']);
  assert.deepEqual(r2.calls, { put: 2, get: 1, head: 1, delete: 1 });
  assert.deepEqual(r2.keys(), []);
  r2.resetCalls();
  assert.equal(r2.calls.put, 0);
});

test('0003_notes migration creates notes/media/import_notes tables', async () => {
  const { sqlite, close } = sqliteD1();
  try {
    const tables = sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row => row.name);
    for (const name of ['notes', 'media', 'import_notes']) assert.ok(tables.includes(name), name);
    const columns = sqlite.prepare('PRAGMA table_info(import_jobs)').all().map(row => row.name);
    assert.ok(columns.includes('notes_count'));
  } finally { close(); }
});
