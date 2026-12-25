// Notes offline: nothing typed may be lost, whatever happens to the connection, the tab or a second tab.
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import * as localDb from '../src/lib/local-db.ts';
import * as outbox from '../src/lib/outbox.ts';
import { createEmptyNote } from '../src/lib/notes.ts';
import { createOfflineNotesClient } from '../src/lib/notes-offline.ts';
import { createSyncEngine } from '../src/lib/sync.ts';
import { createNoteSaver } from '../src/notes/note-saver.ts';

beforeEach(async () => {
  localDb.resetLocalDbForTests();
  globalThis.indexedDB = new IDBFactory();
  await outbox.clearLocalSyncedData();
});

const make = (id, patch = {}) => ({ ...createEmptyNote({ kind: 'note', space: null, inbox: false }), id, ...patch });

/** Minimal notes API with the version lock. */
function fakeServer(seed = []) {
  const notes = new Map(seed.map((note) => [note.id, note]));
  const s = { notes, online: true, puts: 0, afterPut: null };
  let clock = 10;
  s.fetch = async (input, init = {}) => {
    if (!s.online) throw new TypeError('network');
    const url = new URL(String(input), 'https://ritim.test');
    const method = init.method ?? 'GET';
    if (url.pathname === '/api/notes')
      return Response.json({ notes: [...notes.values()], more: false, cursor: clock, cursorId: null });
    const id = url.pathname.split('/')[3];
    const current = notes.get(id);
    if (method === 'PUT') {
      const { note, baseVersion } = JSON.parse(init.body);
      s.puts++;
      if ((current?.version ?? 0) !== baseVersion) return Response.json({ error: 'conflict', note: current ?? null }, { status: 409 });
      const saved = { ...note, version: baseVersion + 1, updatedAt: ++clock };
      notes.set(id, saved);
      if (s.afterPut) await s.afterPut();
      return Response.json({ version: saved.version, updatedAt: saved.updatedAt });
    }
    if (method === 'DELETE') {
      notes.delete(id);
      return Response.json({ ok: true });
    }
    throw Error(`Unexpected ${method} ${url}`);
  };
  return s;
}
function setup(seed) {
  const server = fakeServer(seed);
  const engine = createSyncEngine({ fetch: server.fetch, isOnline: () => server.online });
  const client = createOfflineNotesClient({ fetch: server.fetch, sync: engine, isOnline: () => server.online });
  return { server, engine, client };
}

test('offline list shows the copy on the device with unsent edits on top', async () => {
  const { server, client } = setup([make('a', { title: 'Bir' }), make('b', { title: 'İki' })]);
  assert.equal((await client.list()).length, 2);
  assert.equal(client.isFromCache(), false);
  server.online = false;
  const saved = await client.save(make('a', { title: 'Çevrimdışı' }), 1);
  assert.equal(saved.ok && saved.queued, true);
  const cached = await client.list();
  assert.equal(client.isFromCache(), true);
  assert.equal(cached.find((note) => note.id === 'a').title, 'Çevrimdışı');
  // Back online but not sent yet: the server list must not hide the edit.
  server.online = true;
  assert.equal((await client.list()).find((note) => note.id === 'a').title, 'Çevrimdışı');
});

test('without a cached copy the offline list still reports the error', async () => {
  const { server, client } = setup();
  server.online = false;
  await assert.rejects(client.list());
});

test('several offline edits become one request; editing goes on without a false conflict', async () => {
  const { server, engine, client } = setup([make('a')]);
  await client.list();
  server.online = false;
  const first = await client.save(make('a', { title: '1' }), 1);
  await client.save({ ...first.note, title: '2' }, first.note.version);
  assert.equal((await outbox.listOutbox()).length, 1);
  const sent = [];
  const off = client.onQueuedSent((note) => sent.push(note.version));
  server.online = true;
  await engine.flush({ force: true });
  off();
  assert.equal(server.puts, 1);
  assert.deepEqual(sent, [2]);
  assert.equal(server.notes.get('a').title, '2');
  // The editor may still hold the version from before the queue was sent.
  const next = await client.save({ ...first.note, title: '3' }, 1);
  assert.equal(next.ok, true);
  assert.equal(next.queued, undefined);
  assert.equal(server.notes.get('a').version, 3);
});

test('a save whose answer was lost is not reported as a conflict, even after more typing', async () => {
  const { server, engine, client } = setup([make('a')]);
  await client.list();
  server.afterPut = () => { throw new TypeError('connection dropped'); };
  const first = await client.save(make('a', { title: 'ilk' }), 1);
  assert.equal(first.queued, true);
  server.afterPut = null;
  server.online = false;
  await client.save({ ...first.note, title: 'ikinci' }, 1);
  server.online = true;
  await engine.flush({ force: true });
  assert.equal((await engine.noteConflicts()).length, 0);
  assert.equal(server.notes.get('a').title, 'ikinci');
  assert.equal((await outbox.listOutbox()).length, 0);
});

test('a change made on another device is still a conflict', async () => {
  const { server, engine, client } = setup([make('a')]);
  await client.list();
  server.online = false;
  await client.save(make('a', { title: 'benim' }), 1);
  server.notes.set('a', make('a', { title: 'öteki cihaz', version: 2 }));
  server.online = true;
  await engine.flush({ force: true });
  assert.equal((await engine.noteConflicts()).length, 1);
  assert.equal(server.notes.get('a').title, 'öteki cihaz');
});

test('a note created offline is sent later; if it is dropped unsent the server never sees it', async () => {
  const { server, engine, client } = setup();
  server.online = false;
  const kept = await client.save(make('kept'), 0);
  await client.save({ ...kept.note, title: 'Yeni' }, kept.note.version);
  await client.save(make('dropped'), 0);
  assert.equal((await client.remove('dropped', 1)).ok, true);
  server.online = true;
  await engine.flush({ force: true });
  assert.deepEqual([...server.notes.keys()], ['kept']);
  assert.equal(server.notes.get('kept').title, 'Yeni');
});

test('text typed just before the app is closed is recovered on the next start', async () => {
  const { server, client } = setup([make('a')]);
  const [base] = await client.list();
  const never = { save: () => new Promise(() => {}) }; // the request never finishes: the app is closed first
  const saver = createNoteSaver({
    client: never, base, onSaved() {}, onState() {},
    drafts: { write: outbox.writeNoteDraft, clear: outbox.clearNoteDraft },
  });
  saver.edit({ type: 'doc', content: [] }, 'son cümle');
  saver.saveDraft();
  void saver.flush();
  await new Promise((resolve) => setTimeout(resolve, 20));

  // Our own live tab is never "recovered" …
  assert.equal(await outbox.recoverNoteDrafts(), 0);
  // … but a new session finds the draft of the tab that is gone.
  const rows = (await localDb.localGetAll('state-cache')).filter((row) => row.key.startsWith('note-draft:'));
  assert.equal(rows.length, 1);
  await localDb.localDelete('state-cache', rows[0].key);
  await localDb.localPut('state-cache', { ...rows[0], key: 'note-draft:a:gone', tab: 'gone' });
  const engine = createSyncEngine({ fetch: server.fetch, isOnline: () => true });
  engine.start();
  for (let i = 0; i < 100 && server.puts === 0; i++) await new Promise((resolve) => setTimeout(resolve, 10));
  await engine.flush();
  engine.stop();
  assert.equal(server.notes.get('a').text, 'son cümle');
  assert.equal((await localDb.localGetAll('state-cache')).filter((row) => row.key.startsWith('note-draft:')).length, 0);
});

test('the draft is removed once the text is saved', async () => {
  const { client } = setup([make('a')]);
  const [base] = await client.list();
  const calls = [];
  const saver = createNoteSaver({
    client, base, onSaved() {}, onState() {},
    drafts: { write: (note) => calls.push(note.text), clear: () => calls.push('clear') },
  });
  saver.edit({ type: 'doc', content: [] }, 'metin');
  assert.equal((await saver.flush()).ok, true);
  assert.deepEqual(calls, ['metin', 'clear']);
});

test('two tabs share the queue: each job is sent once and an edit made meanwhile survives', async () => {
  const server = fakeServer([make('a')]);
  const tabA = createSyncEngine({ fetch: server.fetch, isOnline: () => true });
  const tabB = createSyncEngine({ fetch: server.fetch, isOnline: () => true });
  await outbox.enqueueNotePut(make('a', { title: '1' }), 1);
  await outbox.enqueueNotePut(make('b', { title: 'b' }), 0);
  let edited = false;
  server.afterPut = async () => {
    if (edited) return;
    edited = true;
    // Another tab only sees the stored mark, not this tab's memory.
    const job = (await outbox.listOutbox())[0];
    assert.ok(job.sendingAt > 0);
    outbox.unmarkOutboxInFlight(job.seq);
    await outbox.queueNoteEdit(make('a', { title: '2' }), 1);
  };
  await Promise.all([tabA.flush({ force: true }), tabB.flush({ force: true })]);
  await tabA.flush({ force: true });
  assert.equal(server.puts, 3);
  assert.equal(server.notes.get('a').title, '2');
  assert.equal((await tabA.status()).conflicts, 0);
  assert.equal((await outbox.listOutbox()).length, 0);
});

test('uploaded media copies are capped, unsent files are never removed', async () => {
  const blob = (size) => new Blob(['x'.repeat(size)]);
  for (const [id, uploaded, createdAt] of [['old', true, 1], ['new', true, 3], ['waiting', false, 0]])
    await localDb.localPut('media-blobs', { id, uploaded, createdAt, blob: blob(100) });
  assert.equal(await outbox.pruneUploadedMedia(150), 1);
  assert.deepEqual((await localDb.localGetAll('media-blobs')).map((rec) => rec.id).sort(), ['new', 'waiting']);
});
