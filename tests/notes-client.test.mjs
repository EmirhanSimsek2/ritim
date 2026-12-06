import test from 'node:test';
import assert from 'node:assert/strict';
import { demoNotes, demoProjectSpaces, DEMO_PROJECT_SPACE_ID } from '../src/lib/demo.ts';
import {
  createApiNotesClient,
  createEmptyNote,
  createMemoryNotesClient,
} from '../src/lib/notes-api.ts';
import {
  collectTags,
  countBySection,
  countBySpace,
  defaultNotesFilter,
  filterNotes,
  resolveSpace,
} from '../src/notes/filter.ts';

test('createMemoryNotesClient CRUD, sürüm kilidi (409), sahne ve reset davranışını sağlar', async () => {
  const client = createMemoryNotesClient();
  const initial = await client.list();
  assert.equal(initial.length, 4);

  // Dış mutasyon iç depoyu değiştirmemeli.
  initial[0].title = 'değiştirilmiş';
  const fresh = await client.list();
  assert.notEqual(fresh[0].title, 'değiştirilmiş');

  // Yeni not ekleme (baseVersion = 0) ve aynı id ile çakışma.
  const draft = createEmptyNote({ id: 'mem-note-1', kind: 'idea' });
  draft.title = 'Güç katı şeması';
  const created = await client.save(draft, 0, { elements: [{ id: 'e1' }] });
  assert.equal(created.ok, true);
  if (!created.ok) return;
  assert.equal(created.note.version, 1);

  const dup = await client.save(draft, 0);
  assert.equal(dup.ok, false);
  assert.equal(dup.conflict, true);
  assert.equal(dup.serverNote?.id, 'mem-note-1');

  // Sahne okunur ve güncellenebilir.
  assert.deepEqual(await client.getScene('mem-note-1'), { elements: [{ id: 'e1' }] });

  // Sürüm artışı ve eski sürümle 409 çakışma.
  const updated = await client.save({ ...created.note, pinned: true }, 1, null);
  assert.equal(updated.ok, true);
  if (!updated.ok) return;
  assert.equal(updated.note.version, 2);
  assert.equal(await client.getScene('mem-note-1'), null);

  const stale = await client.save({ ...created.note, title: 'Eski' }, 1);
  assert.equal(stale.ok, false);
  assert.equal(stale.conflict, true);
  assert.equal(stale.serverNote?.version, 2);

  // Geçersiz şema reddedilir (kind='note' iken stage dolu olamaz).
  const invalid = await client.save({ ...updated.note, kind: 'note', stage: 'idea' }, 2);
  assert.equal(invalid.ok, false);
  assert.equal(invalid.conflict, false);

  // Silmede sürüm kontrolü.
  const staleDelete = await client.remove('mem-note-1', 1);
  assert.equal(staleDelete.ok, false);
  assert.equal(staleDelete.conflict, true);

  const removed = await client.remove('mem-note-1', 2);
  assert.deepEqual(removed, { ok: true });
  assert.equal((await client.list()).length, 4);

  // Reset önizleme verisini başa alır.
  await client.save(createEmptyNote({ id: 'temp-note' }), 0);
  assert.equal((await client.list()).length, 5);
  client.reset?.();
  assert.equal((await client.list()).length, 4);
});

test('createApiNotesClient sayfalama imlecini (since + afterId) ve 409/404 yanıtlarını işler', async () => {
  const sample = demoNotes(1_700_000_000_000);
  const calls = [];
  const fakeFetch = async (input, init = {}) => {
    const url = String(input);
    calls.push({ url, method: init.method ?? 'GET' });
    if (url === '/api/notes?since=0') {
      return new Response(
        JSON.stringify({
          notes: sample.slice(0, 2),
          more: true,
          cursor: sample[1].updatedAt,
          cursorId: sample[1].id,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.startsWith(`/api/notes?since=${sample[1].updatedAt}&afterId=`)) {
      return new Response(
        JSON.stringify({
          notes: sample.slice(2),
          more: false,
          cursor: sample[3].updatedAt,
          cursorId: sample[3].id,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url === `/api/notes/${encodeURIComponent(sample[0].id)}/scene`) {
      return new Response(JSON.stringify({ scene: { version: 2 } }), { status: 200 });
    }
    if (url === '/api/notes/missing/scene') {
      return new Response(JSON.stringify({ error: 'Not bulunamadı.' }), { status: 404 });
    }
    if (url === `/api/notes/${encodeURIComponent(sample[0].id)}` && init.method === 'PUT') {
      const body = JSON.parse(String(init.body));
      if (body.baseVersion === 1) {
        return new Response(JSON.stringify({ version: 2, updatedAt: 1_700_000_100_000 }), {
          status: 200,
        });
      }
      return new Response(
        JSON.stringify({
          error: 'Not başka bir cihazda değişti.',
          code: 'version_conflict',
          note: { ...sample[0], version: 3 },
        }),
        { status: 409 },
      );
    }
    if (url.startsWith(`/api/notes/${encodeURIComponent(sample[0].id)}?baseVersion=`)) {
      if (url.endsWith('baseVersion=2')) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response(
        JSON.stringify({ error: 'Çakışma', note: { ...sample[0], version: 3 } }),
        { status: 409 },
      );
    }
    return new Response(JSON.stringify({ error: 'Beklenmeyen yol' }), { status: 500 });
  };

  const client = createApiNotesClient({ fetch: fakeFetch, timeoutMs: 5000 });
  const list = await client.list();
  assert.equal(list.length, 4);
  assert.equal(calls.length, 2);

  assert.deepEqual(await client.getScene(sample[0].id), { version: 2 });
  assert.equal(await client.getScene('missing'), null);

  const saved = await client.save(sample[0], 1);
  assert.equal(saved.ok, true);
  if (saved.ok) assert.equal(saved.note.version, 2);

  const conflict = await client.save(sample[0], 99);
  assert.equal(conflict.ok, false);
  assert.equal(conflict.conflict, true);
  assert.equal(conflict.serverNote?.version, 3);

  const delConflict = await client.remove(sample[0].id, 1);
  assert.equal(delConflict.ok, false);
  assert.equal(delConflict.conflict, true);

  const delOk = await client.remove(sample[0].id, 2);
  assert.deepEqual(delOk, { ok: true });
});

test('filterNotes görünümleri, alanları, sıralamayı ve §1.3 Türkçe aramayı doğru uygular', () => {
  const base = demoNotes(1_700_000_000_000);
  const archivedNote = {
    ...createEmptyNote({ id: 'archived-1', now: 1_700_000_050_000 }),
    title: 'Eski şema notu',
    text: 'İlk güç devresi taslağı',
    archived: true,
    inbox: false,
  };
  const notes = [...base, archivedNote];

  assert.deepEqual(countBySection(notes), { inbox: 1, all: 4, spaces: 2, board: 2, archive: 1, trash: 0 });
  assert.deepEqual(countBySpace(notes), {
    [`project:${DEMO_PROJECT_SPACE_ID}`]: 1,
    'course:ss': 1,
  });

  // Gelen kutusu yalnızca arşivlenmemiş ve inbox=true notları gösterir.
  const inbox = filterNotes(notes, defaultNotesFilter('inbox'));
  assert.deepEqual(
    inbox.map((n) => n.id),
    ['demo-note-inbox'],
  );

  // Tümü sabitlenmiş notu en üste alır.
  const all = filterNotes(notes, defaultNotesFilter('all'));
  assert.equal(all[0].id, 'demo-note-sera-esp32');
  assert.equal(all.length, 4);

  // Alanlar görünümü seçili alana göre daraltır.
  const courseNotes = filterNotes(notes, {
    ...defaultNotesFilter('spaces'),
    spaceKey: 'course:ss',
  });
  assert.deepEqual(
    courseNotes.map((n) => n.id),
    ['demo-note-ss-lab'],
  );

  // Arşiv görünümü + §1.3 Türkçe / tek harf toleranslı arama ("seme" → "şema").
  const archiveSearch = filterNotes(notes, {
    ...defaultNotesFilter('archive'),
    query: 'seme guc',
  });
  assert.deepEqual(
    archiveSearch.map((n) => n.id),
    ['archived-1'],
  );

  // Aktif aramada "guc" → "Güç kaynağı dalgalanma ölçümü" ve "Güç" içeren sera notunu bulur.
  const powerSearch = filterNotes(notes, {
    ...defaultNotesFilter('all'),
    query: 'guc',
  });
  assert.ok(powerSearch.some((n) => n.id === 'demo-note-inbox'));
  assert.ok(powerSearch.some((n) => n.id === 'demo-note-sera-esp32'));

  // Etiket ve tür filtresi.
  const tags = collectTags(notes, 'all');
  assert.ok(tags.includes('esp32'));
  const filteredLab = filterNotes(notes, {
    ...defaultNotesFilter('all'),
    kind: 'lab',
    tag: 'matlab',
  });
  assert.deepEqual(
    filteredLab.map((n) => n.id),
    ['demo-note-ss-lab'],
  );

  // Fikir Panosu yalnızca arşivlenmemiş fikir notlarını ve fikir etiketlerini filtreler.
  const boardAll = filterNotes(notes, { ...defaultNotesFilter('board'), kind: 'lab' });
  assert.deepEqual(
    boardAll.map((n) => n.id),
    ['demo-note-sera-esp32', 'demo-note-stm32-scope'],
  );
  const boardHigh = filterNotes(notes, {
    ...defaultNotesFilter('board'),
    priority: 'high',
    tag: 'esp32',
  });
  assert.deepEqual(
    boardHigh.map((n) => n.id),
    ['demo-note-sera-esp32'],
  );
  const boardTags = collectTags(notes, 'board');
  assert.ok(boardTags.includes('esp32'));
  assert.ok(boardTags.includes('stm32'));
  assert.equal(boardTags.includes('matlab'), false);

  // Alan çözümleyici ders ve proje alanlarını renkleriyle döndürür.
  const proj = resolveSpace({ type: 'project', id: DEMO_PROJECT_SPACE_ID }, demoProjectSpaces());
  assert.equal(proj?.code, 'SERA');
  assert.equal(proj?.color, '#3c8c6c');
});
