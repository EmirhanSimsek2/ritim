import test from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { Window } from 'happy-dom';
import { demoNotes, demoProjectSpaces } from '../src/lib/demo.ts';
import { createEmptyNote, isBlankNote } from '../src/lib/notes.ts';
import { createMemoryNotesClient } from '../src/lib/notes-api.ts';
import { loadComponent } from './helpers/load-tsx.mjs';

const { default: NotesView } = loadComponent('../src/notes/NotesView.tsx', import.meta.url, {
  './NoteEditor': { default: () => null },
});

test('isBlankNote: yalnızca hiçbir içerik ve işaret taşımayan not boştur', () => {
  const blank = createEmptyNote({ id: 'n1', now: 1_700_000_000_000 });
  assert.equal(isBlankNote(blank), true);
  assert.equal(isBlankNote({ ...blank, doc: { type: 'doc', content: [{ type: 'paragraph' }, { type: 'heading', attrs: { level: 1 } }] } }), true);
  assert.equal(isBlankNote({ ...blank, title: '   ' }), true, 'yalnızca boşluk içerik değildir');
  assert.equal(isBlankNote({ ...blank, title: 'Alışveriş' }), false);
  const withText = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'süt' }] }] };
  assert.equal(isBlankNote({ ...blank, doc: withText, text: 'süt' }), false);
  assert.equal(isBlankNote({ ...blank, doc: withText }), false, 'metin alanı eşitlenmemiş olsa da belge içeriği sayılır');
  const emptyTask = { type: 'doc', content: [{ type: 'taskList', content: [{ type: 'taskItem', content: [{ type: 'paragraph' }] }] }] };
  assert.equal(isBlankNote({ ...blank, doc: emptyTask }), false, 'boş görev listesi bile biçimlendirmedir; emin değilsek silmeyiz');
  assert.equal(isBlankNote({ ...blank, tags: ['iş'] }), false);
  assert.equal(isBlankNote({ ...blank, pinned: true }), false);
  assert.equal(isBlankNote({ ...blank, archived: true }), false);
  assert.equal(isBlankNote({ ...blank, priority: 'high' }), false);
  assert.equal(isBlankNote({ ...blank, trashedAt: 1_700_000_000_000 }), false);
  assert.equal(isBlankNote({ ...blank, drawing: { updatedAt: 1, svg: '<svg></svg>' } }), false);
  assert.equal(
    isBlankNote({ ...blank, media: [{ id: 'm1', kind: 'image', mime: 'image/png', bytes: 1, name: 'a.png', createdAt: 1 }] }),
    false,
  );
});

async function withNotesView(run, { phone = false } = {}) {
  const win = new Window({ url: 'http://localhost/', width: phone ? 390 : 1280, height: 900 });
  // happy-dom virgüllü medya sorgu listesini eşleştiremiyor; telefon sorgusunun ilk parçası (max-width) yeterli.
  const matchMedia = win.matchMedia.bind(win);
  win.matchMedia = (query) => matchMedia(query.split(',')[0].trim());
  const saved = new Map();
  const setGlobal = (key, value) => {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  };
  for (const key of ['HTMLElement', 'HTMLInputElement', 'Element', 'Node', 'Event', 'KeyboardEvent', 'MouseEvent', 'PointerEvent'])
    setGlobal(key, win[key]);
  setGlobal('window', win);
  setGlobal('document', win.document);
  setGlobal('navigator', win.navigator);
  setGlobal('requestAnimationFrame', win.requestAnimationFrame.bind(win));
  setGlobal('cancelAnimationFrame', win.cancelAnimationFrame.bind(win));
  setGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  // react-dom, window varken yüklenmeli; yoksa olayları dinlemez.
  const { createRoot } = await import('react-dom/client');

  const seed = demoNotes(1_700_000_000_000);
  const memory = createMemoryNotesClient(() => seed);
  const removed = [];
  const client = {
    ...memory,
    remove: async (id, version) => {
      removed.push(id);
      return memory.remove(id, version);
    },
  };
  const host = win.document.createElement('div');
  win.document.body.appendChild(host);
  const root = createRoot(host);
  const settle = async () => {
    for (let i = 0; i < 5; i++) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  };
  const click = async (element) => {
    await act(async () => element.dispatchEvent(new win.MouseEvent('click', { bubbles: true })));
    await settle();
  };
  let mounted = true;
  const unmount = async () => {
    mounted = false;
    await act(async () => root.unmount());
    await settle();
  };
  try {
    await act(async () => {
      root.render(createElement(NotesView, { projectSpaces: demoProjectSpaces(), client, initialNotes: seed }));
    });
    await settle();
    await run({ host, win, client, memory, removed, click, settle, unmount });
  } finally {
    if (mounted) await act(async () => root.unmount());
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
    win.close();
  }
}

const cards = (host) => [...host.querySelectorAll('.note-card-main')];
const listIds = async (client) => (await client.list()).map((note) => note.id);

test('NotesView: Yeni not hiçbir şey yazılmadan bırakılınca listeden ve sunucudan silinir', async () => {
  await withNotesView(async ({ host, client, removed, click }) => {
    const before = await listIds(client);
    await click(host.querySelector('[data-testid="new-note-btn"]'));
    const afterCreate = await listIds(client);
    assert.equal(afterCreate.length, before.length + 1, 'Yeni not oluşturuldu');
    const newId = afterCreate.find((id) => !before.includes(id));
    const active = host.querySelector('.note-card-main[aria-current="true"]');
    assert.ok(active, 'yeni not seçili');

    const other = cards(host).find((card) => card !== active);
    await click(other);
    assert.deepEqual(removed, [newId]);
    assert.deepEqual(await listIds(client), before, 'boş not sunucudan silindi');
    assert.equal(cards(host).length, before.length, 'boş not listeden kalktı');
  });
});

test('NotesView: Yeni nota başlık yazılınca not başka nota geçince korunur', async () => {
  await withNotesView(async ({ host, win, client, removed, click, settle }) => {
    const before = await listIds(client);
    await click(host.querySelector('[data-testid="new-note-btn"]'));
    const input = host.querySelector('[data-testid="note-title-input"]');
    const valueSetter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set; // input or textarea
    await act(async () => {
      valueSetter.call(input, 'Alışveriş');
      input.dispatchEvent(new win.Event('input', { bubbles: true }));
    });
    await settle();
    const active = host.querySelector('.note-card-main[aria-current="true"]');
    await click(cards(host).find((card) => card !== active));
    assert.deepEqual(removed, []);
    const notes = await client.list();
    assert.equal(notes.length, before.length + 1);
    assert.ok(notes.some((note) => note.title === 'Alışveriş'), 'başlık kaydedildi');
  });
});

test('NotesView: telefonda boş yeni nottan Geri ile listeye dönünce not silinir', async () => {
  await withNotesView(
    async ({ host, client, removed, click }) => {
      const before = await listIds(client);
      await click(host.querySelector('[data-testid="new-note-btn"]'));
      const newId = (await listIds(client)).find((id) => !before.includes(id));
      assert.ok(newId);
      await click(host.querySelector('[data-testid="notes-back-btn"]'));
      assert.deepEqual(removed, [newId]);
      assert.deepEqual(await listIds(client), before);
    },
    { phone: true },
  );
});

test('NotesView: boş yeni not açıkken Notlar ekranından çıkılınca not silinir', async () => {
  await withNotesView(async ({ host, client, removed, click, unmount }) => {
    const before = await listIds(client);
    await click(host.querySelector('[data-testid="new-note-btn"]'));
    const newId = (await listIds(client)).find((id) => !before.includes(id));
    await unmount();
    assert.deepEqual(removed, [newId]);
    assert.deepEqual(await listIds(client), before);
  });
});
