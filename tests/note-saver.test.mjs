import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNoteSaver } from '../src/notes/note-saver.ts';
import { createEmptyNote, createMemoryNotesClient } from '../src/lib/notes-api.ts';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const docOf = (text) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

async function setup(options = {}) {
  const client = createMemoryNotesClient(() => []);
  const first = await client.save(createEmptyNote({ id: 'n1' }), 0);
  assert.ok(first.ok);
  const states = [];
  const saved = [];
  const saver = createNoteSaver({
    client,
    base: first.note,
    delayMs: 30,
    retryMs: 30,
    onSaved: (note) => saved.push(note),
    onState: (state) => states.push(state.status),
    ...options,
  });
  return { client, saver, states, saved, base: first.note };
}

test('kaydedici düzenlemeleri debounce ile tek istekte birleştirir', async () => {
  const { client, saver, saved } = await setup();
  let calls = 0;
  const original = client.save.bind(client);
  client.save = (...args) => {
    calls += 1;
    return original(...args);
  };
  saver.edit(docOf('a'), 'a');
  saver.edit(docOf('ab'), 'ab');
  await sleep(10);
  assert.equal(calls, 0, 'debounce süresi dolmadan kaydedilmemeli');
  await sleep(80);
  assert.equal(calls, 1);
  assert.equal(saved.at(-1).text, 'ab');
  assert.equal(saved.at(-1).version, 2);
});

test('flush bekleyen düzenlemeyi anında gönderir', async () => {
  const { saver, saved } = await setup({ delayMs: 10_000 });
  saver.edit(docOf('x'), 'x');
  await saver.flush();
  assert.equal(saved.length, 1);
  assert.equal(saved[0].text, 'x');
});

test('409 çakışmasında yerel taslak korunur ve otomatik kayıt durur', async () => {
  const { client, saver, states, base } = await setup();
  // Başka cihaz sürümü ilerletir.
  const other = await client.save({ ...base, text: 'sunucu', doc: docOf('sunucu') }, base.version);
  assert.ok(other.ok);

  saver.edit(docOf('benim'), 'benim');
  await saver.flush();
  assert.equal(saver.getState().status, 'conflict');
  assert.equal(saver.getState().serverNote.text, 'sunucu');
  assert.equal(saver.getDraft().text, 'benim', 'yerel taslak düşmemeli');
  assert.ok(states.includes('conflict'));

  // Çakışmadayken yeni düzenleme istek göndermez, taslağı günceller.
  saver.edit(docOf('benim 2'), 'benim 2');
  await sleep(80);
  assert.equal(saver.getState().status, 'conflict');
  assert.equal(saver.getDraft().text, 'benim 2');

  saver.resolveConflict();
  assert.equal(saver.getDraft(), null);
  assert.equal(saver.getState().status, 'idle');
});

test('ağ hatasında taslak korunur ve yeniden denenir', async () => {
  const { client, saver, saved } = await setup();
  const original = client.save.bind(client);
  let fail = true;
  client.save = async (...args) =>
    fail ? { ok: false, conflict: false, error: 'Bağlantı yok.' } : original(...args);
  saver.edit(docOf('z'), 'z');
  await saver.flush();
  assert.equal(saver.getState().status, 'error');
  assert.equal(saved.length, 0);
  fail = false;
  await sleep(120);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].text, 'z');
});

test('syncBase üst bileşenin yükselttiği sürümü benimser; bekleyen düzenlemeyi korur', async () => {
  const { saver, base } = await setup();
  assert.equal(saver.syncBase(base), false, 'aynı sürüm → değişiklik yok');
  assert.equal(saver.syncBase({ ...base, version: base.version + 1 }), true);
  saver.edit(docOf('k'), 'k');
  assert.equal(saver.syncBase({ ...base, version: base.version + 2 }), false);
  assert.equal(saver.getDraft().text, 'k');
});
