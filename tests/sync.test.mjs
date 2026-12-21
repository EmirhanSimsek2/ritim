import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import * as localDb from '../src/lib/local-db.ts';
import * as outbox from '../src/lib/outbox.ts';
import { createEmptyNote } from '../src/lib/notes-api.ts';
import { deleteMedia, uploadMedia } from '../src/lib/media.ts';
import { BACKOFF_BASE_MS, backoffDelay, createSyncEngine, getPullCursor, pullNotes } from '../src/lib/sync.ts';

beforeEach(() => {
  localDb.resetLocalDbForTests();
  globalThis.indexedDB = new IDBFactory();
});

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

// Sahte Worker: not sürüm kilidi (409), medya, bileşik imleçli sayfalama. `mode` ile hata enjekte edilir.
function fakeServer(pageSize = 2) {
  const s = {
    notes: new Map(),
    media: new Map(),
    calls: [],
    mode: 'ok', // ok | offline | 401 | 503 | lose-response (uygular ama ağ hatası verir, bir kez)
    clock: 5000,
  };
  s.fetch = async (input, init = {}) => {
    const url = new URL(input, 'http://x');
    const method = init.method ?? 'GET';
    s.calls.push(`${method} ${url.pathname}${url.search}`);
    if (s.mode === 'offline') throw new TypeError('network');
    if (s.mode === '401') return json({ error: 'Oturum yok' }, 401);
    if (s.mode === '503') return json({ error: 'Kapalı' }, 503);

    if (url.pathname === '/api/notes' && method === 'GET') {
      const since = Number(url.searchParams.get('since') ?? 0);
      const afterId = url.searchParams.get('afterId');
      const rows = [...s.notes.values()]
        .sort((a, b) => a.updatedAt - b.updatedAt || (a.id < b.id ? -1 : 1))
        .filter((n) =>
          afterId === null ? n.updatedAt > since : n.updatedAt > since || (n.updatedAt === since && n.id > afterId),
        );
      const page = rows.slice(0, pageSize);
      const tail = page[page.length - 1];
      return json({
        notes: page,
        more: rows.length > pageSize,
        cursor: tail ? tail.updatedAt : since,
        cursorId: tail ? tail.id : afterId,
      });
    }
    const noteMatch = url.pathname.match(/^\/api\/notes\/([^/]+)$/);
    if (noteMatch && method === 'PUT') {
      const { baseVersion, note } = JSON.parse(init.body);
      const existing = s.notes.get(note.id);
      const current = existing ? existing.version : 0;
      if (current !== baseVersion) return json({ error: 'çakışma', note: existing ?? null }, 409);
      const saved = { ...note, version: current + 1, updatedAt: ++s.clock };
      s.notes.set(note.id, saved);
      if (s.mode === 'lose-response') {
        s.mode = 'ok';
        throw new TypeError('yanıt kayboldu');
      }
      return json({ version: saved.version, updatedAt: saved.updatedAt });
    }
    if (noteMatch && method === 'DELETE') {
      const existing = s.notes.get(noteMatch[1]);
      if (!existing) return json({ error: 'yok' }, 404);
      if (existing.version !== Number(url.searchParams.get('baseVersion'))) return json({ error: 'çakışma', note: existing }, 409);
      s.notes.delete(noteMatch[1]);
      return json({ ok: true });
    }
    const mediaMatch = url.pathname.match(/^\/api\/media\/([^/]+)$/);
    if (mediaMatch && method === 'PUT') {
      if (s.mediaMode === '413') return json({ error: 'Dosya çok büyük', code: 'too_large' }, 413);
      s.media.set(mediaMatch[1], url.searchParams.get('note'));
      return json({ bytes: init.body.size });
    }
    if (mediaMatch && method === 'DELETE') {
      s.media.delete(mediaMatch[1]);
      return json({ ok: true });
    }
    return json({ error: 'bilinmiyor' }, 404);
  };
  return s;
}

function setup(server = fakeServer()) {
  const clock = { t: 1_000 };
  const engine = createSyncEngine({
    fetch: server.fetch,
    now: () => clock.t,
    isOnline: () => true,
    newId: () => 'kopya-0001',
  });
  return { server, clock, engine };
}

const audio = () => new Blob([new Uint8Array(32)], { type: 'audio/webm' });
const mkNote = (id, extra = {}) => ({ ...createEmptyNote({ id, now: 100 }), ...extra });

test('backoffDelay üstel artar ve üst sınırda kalır', () => {
  assert.equal(backoffDelay(1), BACKOFF_BASE_MS);
  assert.equal(backoffDelay(2), BACKOFF_BASE_MS * 2);
  assert.equal(backoffDelay(3), BACKOFF_BASE_MS * 4);
  assert.equal(backoffDelay(50), 5 * 60_000);
});

test('outbox sırayla gönderilir: medya not kaydından önce, ardışık not işlemleri yeni sürüme çekilir', async () => {
  const { server, engine } = setup();
  const note = mkNote('note-aaaa');
  await outbox.enqueueMediaPut({
    id: 'media-0001', noteId: note.id, kind: 'audio', blob: audio(), mime: 'audio/webm', name: 'ses.webm', createdAt: 1,
  });
  await outbox.enqueueNotePut(note, 0);
  // Çevrimdışıyken sunucu sürümü bilinmez: ikinci işlem eski/yanlış baseVersion ile kuyruğa girer, ilk başarıdan sonra düzelmeli.
  await outbox.enqueueNotePut({ ...note, title: 'ikinci' }, 99);

  const res = await engine.flush({ force: true });
  assert.equal(res.sent, 3);
  assert.equal(res.remaining, 0);
  assert.equal(res.stoppedBy, null);
  assert.equal(server.media.get('media-0001'), note.id);
  assert.equal(server.notes.get(note.id).version, 2);
  assert.equal(server.notes.get(note.id).title, 'ikinci');
  const puts = server.calls.filter((c) => c.startsWith('PUT'));
  assert.match(puts[0], /\/api\/media\/media-0001/);
  const local = await localDb.localGet('notes', note.id);
  assert.equal(local.dirty, false);
  assert.equal(local.note.version, 2);
  const blob = await localDb.localGet('media-blobs', 'media-0001');
  assert.equal(blob.uploaded, true);
});

test('ağ hatasında üstel geri çekilme: süre dolmadan denenmez, force atlar, başarıda kuyruk boşalır', async () => {
  const { server, clock, engine } = setup();
  await outbox.enqueueNotePut(mkNote('note-bbbb'), 0);
  await outbox.enqueueNoteDelete('note-zzzz', 1);
  server.mode = 'offline';

  let res = await engine.flush();
  assert.equal(res.stoppedBy, 'retry');
  let [first] = await outbox.listOutbox();
  assert.equal(first.attempts, 1);
  assert.equal(first.nextAt, clock.t + BACKOFF_BASE_MS);
  assert.equal(server.calls.length, 1, 'sıra korunur: ikinci iş denenmez');

  res = await engine.flush(); // süre dolmadı
  assert.equal(res.stoppedBy, 'retry');
  assert.equal(server.calls.length, 1);

  clock.t += BACKOFF_BASE_MS;
  await engine.flush();
  [first] = await outbox.listOutbox();
  assert.equal(first.attempts, 2);
  assert.equal(first.nextAt, clock.t + BACKOFF_BASE_MS * 2);

  server.mode = 'ok';
  res = await engine.flush({ force: true }); // online olayı geri çekilmeyi sıfırlar
  assert.equal(res.stoppedBy, null);
  assert.equal(res.remaining, 0, 'not kaydı gitti, silme işi 404 ile tamamlandı sayıldı');
  assert.ok(server.notes.has('note-bbbb'));
});

test('5xx de yeniden denenir ve iş kaybolmaz', async () => {
  const { server, engine } = setup();
  await outbox.enqueueNotePut(mkNote('note-cccc'), 0);
  server.mode = '503';
  const res = await engine.flush({ force: true });
  assert.equal(res.stoppedBy, 'retry');
  assert.equal((await outbox.listOutbox()).length, 1);
});

test('409: iş çakışma olarak park edilir, aynı notun sonrakileri bekler, diğer notlar gider; "kopya" seçeneği veri kaybetmez', async () => {
  const { server, engine } = setup();
  server.notes.set('note-dddd', { ...mkNote('note-dddd', { title: 'sunucu' }), version: 3, updatedAt: 4000 });
  await outbox.enqueueNotePut(mkNote('note-dddd', { title: 'benim', version: 1 }), 1);
  await outbox.enqueueNotePut(mkNote('note-dddd', { title: 'benim-2', version: 2 }), 2);
  await outbox.enqueueNotePut(mkNote('note-eeee'), 0);

  const res = await engine.flush({ force: true });
  assert.equal(res.sent, 1, 'yalnızca diğer not gitti');
  assert.ok(server.notes.has('note-eeee'));
  const left = await outbox.listOutbox();
  assert.equal(left.length, 2);
  assert.equal(left[0].status, 'conflict');
  assert.equal(left[0].serverNote.title, 'sunucu');
  assert.equal(server.calls.filter((c) => c === 'PUT /api/notes/note-dddd').length, 1, 'ikinci iş denenmedi');

  assert.equal(await engine.resolveConflict(left[1].seq, 'copy'), false, 'çakışmada olmayan iş çözülemez');
  assert.equal(await engine.resolveConflict(left[0].seq, 'copy'), true);
  const queued = await outbox.listOutbox();
  assert.equal(queued.length, 1);
  assert.equal(queued[0].payload.baseVersion, 0);
  assert.equal(queued[0].payload.note.id, 'kopya-0001');
  assert.equal(queued[0].payload.note.title, 'benim-2 (kopya)', 'en son yerel içerik saklanır');
  assert.equal((await localDb.localGet('notes', 'note-dddd')).note.title, 'sunucu');

  await engine.flush({ force: true });
  assert.equal(server.notes.get('kopya-0001').title, 'benim-2 (kopya)');
  assert.equal(server.notes.get('note-dddd').title, 'sunucu');
});

test('409 "sunucudakini al": yerel değişiklikler ve bekleyen ekler bırakılır', async () => {
  const { server, engine } = setup();
  server.notes.set('note-ffff', { ...mkNote('note-ffff', { title: 'sunucu' }), version: 2, updatedAt: 4000 });
  await outbox.enqueueNotePut(mkNote('note-ffff', { title: 'benim' }), 1);
  await outbox.enqueueMediaPut({
    id: 'media-0002', noteId: 'note-ffff', kind: 'audio', blob: audio(), mime: 'audio/webm', name: 's.webm', createdAt: 1,
  });
  await engine.flush({ force: true }); // not 409 olur, ek aynı nota bağlı olduğu için bekler
  const [conflict, pendingMedia] = await outbox.listOutbox();
  assert.equal(conflict.status, 'conflict');
  assert.equal(pendingMedia.kind, 'media-put');
  assert.equal(server.media.size, 0);
  assert.equal(await engine.resolveConflict(conflict.seq, 'server'), true);
  assert.equal((await outbox.listOutbox()).length, 0);
  assert.equal(await localDb.localGet('media-blobs', 'media-0002'), undefined, 'bırakılan sürümün eki yetim kalmaz');
  assert.equal((await localDb.localGet('notes', 'note-ffff')).dirty, false);
});

test('yanıtı kaybolan PUT yeniden denenince 409 gelir; içerik aynıysa başarı sayılır (çift kayıt/çakışma yok)', async () => {
  const { server, clock, engine } = setup();
  await outbox.enqueueNotePut(mkNote('note-gggg', { title: 'x' }), 0);
  server.mode = 'lose-response';
  let res = await engine.flush({ force: true });
  assert.equal(res.stoppedBy, 'retry');
  clock.t += BACKOFF_BASE_MS;
  res = await engine.flush();
  assert.equal(res.remaining, 0);
  assert.equal(server.notes.get('note-gggg').version, 1);
  assert.equal((await localDb.localGet('notes', 'note-gggg')).dirty, false);
});

test('401: kuyruk bekler (iş silinmez, deneme sayılmaz), resume() ile devam eder', async () => {
  const { server, engine } = setup();
  await outbox.enqueueNotePut(mkNote('note-hhhh'), 0);
  await outbox.enqueueNotePut(mkNote('note-iiii'), 0);
  server.mode = '401';
  let res = await engine.flush({ force: true });
  assert.equal(res.stoppedBy, 'auth');
  assert.equal(engine.isPaused(), true);
  const calls = server.calls.length;
  const left = await outbox.listOutbox();
  assert.equal(left.length, 2);
  assert.equal(left[0].attempts, 0);

  res = await engine.flush({ force: true }); // oturum yenilenmeden ağa çıkılmaz
  assert.equal(res.stoppedBy, 'auth');
  assert.equal(server.calls.length, calls);

  server.mode = 'ok';
  res = await engine.resume();
  assert.equal(res.remaining, 0);
  assert.equal(engine.isPaused(), false);
  assert.ok(server.notes.has('note-hhhh') && server.notes.has('note-iiii'));
});

test('uploadMedia({queueOffline}) ağ yokken outbox\'a düşer; çevrimiçi olunca yüklenir; kalıcı hata kuyruğa alınmaz', async () => {
  const { server, engine } = setup();
  server.mode = 'offline';
  const up = await uploadMedia({
    id: 'media-0003', noteId: 'note-jjjj', kind: 'audio', blob: audio(), name: 'ses.webm', fetch: server.fetch, queueOffline: true,
  });
  assert.equal(up.ok, true);
  assert.equal(up.queued, true);
  assert.equal(up.item.id, 'media-0003');
  assert.equal((await outbox.listOutbox())[0].kind, 'media-put');

  // Varsayılan davranış değişmez: kuyruk istenmezse hata döner.
  const plain = await uploadMedia({
    id: 'media-0004', noteId: 'note-jjjj', kind: 'audio', blob: audio(), name: 'a.webm', fetch: server.fetch,
  });
  assert.equal(plain.ok, false);
  assert.equal((await outbox.listOutbox()).length, 1);

  // Doğrulama hatası (desteklenmeyen tür) kalıcıdır: kuyruğa alınmaz.
  const bad = await uploadMedia({
    id: 'media-0005', noteId: 'note-jjjj', kind: 'audio', blob: new Blob([new Uint8Array(4)], { type: 'text/plain' }),
    name: 'a.txt', fetch: server.fetch, queueOffline: true,
  });
  assert.equal(bad.ok, false);
  assert.equal((await outbox.listOutbox()).length, 1);

  server.mode = 'ok';
  const res = await engine.flush({ force: true });
  assert.equal(res.remaining, 0);
  assert.equal(server.media.get('media-0003'), 'note-jjjj');
});

test('uploadMedia 401\'de de ses kaybolmaz: kuyruğa alınır', async () => {
  const server = fakeServer();
  server.mode = '401';
  const up = await uploadMedia({
    id: 'media-0006', noteId: 'note-kkkk', kind: 'audio', blob: audio(), name: 'ses.webm', fetch: server.fetch, queueOffline: true,
  });
  assert.equal(up.ok, true);
  assert.equal(up.queued, true);
});

test('deleteMedia henüz yüklenmemiş kuyruk kaydını sunucuya gitmeden iptal eder (yetim kalmaz)', async () => {
  const server = fakeServer();
  server.mode = 'offline';
  await uploadMedia({
    id: 'media-0007', noteId: 'note-llll', kind: 'audio', blob: audio(), name: 'ses.webm', fetch: server.fetch, queueOffline: true,
  });
  const before = server.calls.length;
  const del = await deleteMedia('media-0007', { fetch: server.fetch });
  assert.equal(del.ok, true);
  assert.equal(server.calls.length, before, 'ağ çağrısı yok');
  assert.equal((await outbox.listOutbox()).length, 0);
  assert.equal(await localDb.localGet('media-blobs', 'media-0007'), undefined);
});

test('pullNotes: aynı updated_at\'li notlar since + afterId imleciyle atlanmadan çekilir ve imleç kalıcıdır', async () => {
  const server = fakeServer(2);
  for (const id of ['n-1', 'n-2', 'n-3', 'n-4', 'n-5']) {
    server.notes.set(id, { ...mkNote(id), version: 1, updatedAt: 7000 }); // hepsi aynı updated_at
  }
  const res = await pullNotes(server.fetch);
  assert.deepEqual(res, { ok: true, pulled: 5 });
  assert.equal((await localDb.localGetAll('notes')).length, 5);
  assert.ok(server.calls.some((c) => c.includes('since=7000&afterId=n-2')), 'ikinci sayfa bileşik imleçle istendi');
  assert.deepEqual(await getPullCursor(), { since: 7000, afterId: 'n-5' });

  server.calls.length = 0;
  server.notes.set('n-6', { ...mkNote('n-6'), version: 1, updatedAt: 7000 });
  server.notes.set('n-7', { ...mkNote('n-7'), version: 1, updatedAt: 7100 });
  const again = await pullNotes(server.fetch);
  assert.deepEqual(again, { ok: true, pulled: 2 });
  assert.equal((await localDb.localGetAll('notes')).length, 7);
});

test('pullNotes gönderilmemiş (dirty) yerel notun üzerine yazmaz; 401 durumu bildirir', async () => {
  const server = fakeServer(5);
  server.notes.set('n-dirty', { ...mkNote('n-dirty', { title: 'sunucu' }), version: 2, updatedAt: 8000 });
  await outbox.putLocalNote(mkNote('n-dirty', { title: 'yerel' }), true);
  await pullNotes(server.fetch);
  assert.equal((await localDb.localGet('notes', 'n-dirty')).note.title, 'yerel');

  server.mode = '401';
  const res = await pullNotes(server.fetch);
  assert.equal(res.ok, false);
  assert.equal(res.status, 401);
});

test('start() açılışta kuyruğu boşaltır, online olayı ve aralık zamanlayıcısı tetikler; stop() temizler', async () => {
  const server = fakeServer();
  let tick = null;
  let cleared = false;
  const listeners = {};
  const savedAdd = globalThis.addEventListener;
  const savedRemove = globalThis.removeEventListener;
  globalThis.addEventListener = (type, fn) => (listeners[type] = fn);
  globalThis.removeEventListener = (type) => delete listeners[type];
  try {
    const engine = createSyncEngine({
      fetch: server.fetch,
      isOnline: () => true,
      intervalMs: 30_000,
      setInterval: (fn, ms) => {
        assert.equal(ms, 30_000);
        tick = fn;
        return 1;
      },
      clearInterval: () => {
        cleared = true;
      },
    });
    await outbox.enqueueNotePut(mkNote('note-start'), 0);
    engine.start();
    await engine.flush(); // açılıştaki uçuştaki flush'a katılır
    assert.ok(server.notes.has('note-start'));
    assert.ok(listeners.online && listeners['ritim-session-expired']);

    await outbox.enqueueNotePut(mkNote('note-online'), 0);
    listeners.online();
    await engine.flush();
    assert.ok(server.notes.has('note-online'));

    await outbox.enqueueNotePut(mkNote('note-tick'), 0);
    tick();
    await engine.flush();
    assert.ok(server.notes.has('note-tick'));

    listeners['ritim-session-expired']();
    assert.equal(engine.isPaused(), true);
    engine.stop();
    assert.equal(cleared, true);
    assert.equal(listeners.online, undefined);
  } finally {
    globalThis.addEventListener = savedAdd;
    globalThis.removeEventListener = savedRemove;
  }
});

test('kalıcı hata alan ek aynı notun kaydını bekletmez; Ayarlar için listelenir, yeniden denenir veya atılır', async () => {
  const { server, engine } = setup();
  server.mediaMode = '413';
  const note = mkNote('note-mmmm');
  await outbox.enqueueMediaPut({
    id: 'media-0101', noteId: note.id, kind: 'audio', blob: audio(), mime: 'audio/webm', name: 'uzun.webm', createdAt: 1,
  });
  await outbox.enqueueNotePut(note, 0);

  const first = await engine.flush({ force: true });
  assert.equal(server.notes.get(note.id).version, 1, 'not ekten bağımsız gitti');
  assert.equal(first.remaining, 1);
  assert.equal((await engine.status()).failed, 1);

  // Sonraki bir akışta da (iş artık "failed" olarak park edilmişken) not düzenlemeleri gider.
  await outbox.enqueueNotePut({ ...note, title: 'güncel', version: 1 }, 1);
  await engine.flush({ force: true });
  assert.equal(server.notes.get(note.id).title, 'güncel');

  const failures = await engine.failures();
  assert.equal(failures.length, 1);
  assert.equal(failures[0].kind, 'media-put');
  assert.equal(failures[0].label, 'uzun.webm');
  assert.equal(failures[0].error, 'Dosya çok büyük');
  assert.equal(failures[0].discardable, true);

  // Sunucu artık kabul ediyorsa yeniden deneme yükler.
  server.mediaMode = 'ok';
  const retried = await engine.retryFailed();
  assert.equal(retried.remaining, 0);
  assert.equal(server.media.get('media-0101'), note.id);
  assert.equal((await localDb.localGet('media-blobs', 'media-0101')).uploaded, true);

  // Atma: kuyruk girdisi ve yerel dosya kalkar.
  server.mediaMode = '413';
  await outbox.enqueueMediaPut({
    id: 'media-0102', noteId: note.id, kind: 'audio', blob: audio(), mime: 'audio/webm', name: 'b.webm', createdAt: 2,
  });
  await engine.flush({ force: true });
  const [failed] = await engine.failures();
  assert.equal(await engine.discardFailed(failed.seq), true);
  assert.equal((await outbox.listOutbox()).length, 0);
  assert.equal(await localDb.localGet('media-blobs', 'media-0102'), undefined);
});

test('kalıcı hata alan not kaydı atılamaz (yerel değişiklik kaybolmasın), yalnızca yeniden denenir', async () => {
  const { engine } = setup();
  const note = mkNote('note-nnnn');
  await outbox.enqueueNotePut(note, 0);
  const [entry] = await outbox.listOutbox();
  await outbox.saveOutboxEntry({ ...entry, status: 'failed', error: 'Geçersiz not' });
  const [failure] = await engine.failures();
  assert.equal(failure.discardable, false);
  assert.equal(await engine.discardFailed(failure.seq), false);
  assert.equal((await outbox.listOutbox()).length, 1);
});

test('yükleme sürerken silinen medya sunucuda yetim kalmaz ve yerel kaydı geri yazılmaz', async () => {
  const server = fakeServer();
  // Yükleme isteği sürerken kullanıcı medyayı siler (deleteMedia → cancelQueuedMedia).
  let cancelled = null;
  const baseFetch = server.fetch;
  server.fetch = async (input, init = {}) => {
    const url = new URL(input, 'http://x');
    if (url.pathname === '/api/media/media-race' && (init.method ?? 'GET') === 'PUT' && cancelled === null) {
      cancelled = await deleteMedia('media-race', { fetch: baseFetch });
    }
    return baseFetch(input, init);
  };
  const { engine } = setup(server);
  await outbox.enqueueMediaPut({
    id: 'media-race', noteId: 'note-race', kind: 'audio', blob: audio(), mime: 'audio/webm', name: 'ses.webm', createdAt: 1,
  });

  await engine.flush({ force: true });
  assert.deepEqual(cancelled, { ok: true }, 'kuyruktaki medya yerelde iptal edilmeli');
  assert.equal(server.media.has('media-race'), false, 'uçuştaki yükleme bitince sunucudan da silinmeli');
  assert.equal(await localDb.localGet('media-blobs', 'media-race'), undefined, 'silinen yerel kayıt geri yazılmamalı');
  assert.equal((await outbox.listOutbox()).length, 0);
});

test('noteConflicts yalnızca çakışan not işlerini döner (envanter/failed hariç); iki çözüm de çalışır', async () => {
  const server = fakeServer();
  const { engine } = setup(server);
  server.notes.set('note-c1', mkNote('note-c1', { title: 'Sunucu 1', version: 2 }));
  server.notes.set('note-c2', mkNote('note-c2', { title: 'Sunucu 2', version: 2 }));
  await outbox.enqueueNotePut(mkNote('note-c1', { title: 'Yerel 1' }), 1);
  await outbox.enqueueNotePut(mkNote('note-c2', { title: 'Yerel 2' }), 1);
  await outbox.enqueueNoteDelete('note-c3', 1);
  await outbox.enqueueInventoryPut(
    { id: 'inv-c1', name: 'Direnç', category: 'Direnç', spec: '', quantity: 1, createdAt: 1, updatedAt: 1, version: 1 },
    1,
  );
  await engine.flush({ force: true });

  // note-c3 404 olduğu için done olur; inv-c1'i elle conflict olarak işaretleyelim (envanter çakışması hariç tutulmalı).
  const entries = await outbox.listOutbox();
  const invEntry = entries.find((e) => e.kind === 'inventory-put');
  assert.ok(invEntry);
  await outbox.saveOutboxEntry({ ...invEntry, status: 'conflict', error: 'Envanter çakışması' });

  const conflicts = await engine.noteConflicts();
  assert.equal(conflicts.length, 2);
  assert.deepEqual(
    conflicts.map((c) => [c.kind, c.localTitle, c.serverTitle]),
    [
      ['note-put', 'Yerel 1', 'Sunucu 1'],
      ['note-put', 'Yerel 2', 'Sunucu 2'],
    ],
  );

  // 'server': sunucu sürümünü alır
  assert.equal(await engine.resolveConflict(conflicts[0].seq, 'server'), true);
  assert.equal((await localDb.localGet('notes', 'note-c1')).note.title, 'Sunucu 1');

  // 'copy' + flush: yerel sürümü yeni kopya olarak gönderir
  assert.equal(await engine.resolveConflict(conflicts[1].seq, 'copy'), true);
  await engine.flush({ force: true });
  assert.equal(server.notes.get('kopya-0001').title, 'Yerel 2 (kopya)');
  assert.deepEqual(await engine.noteConflicts(), []);
});
