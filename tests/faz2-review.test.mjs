import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createNoteSaver } from '../src/notes/note-saver.ts';
import { createEmptyNote, createMemoryNotesClient } from '../src/lib/notes-api.ts';
import {
  closeCaptureOverlay,
  nextOverlayOnPaletteShortcut,
} from '../src/lib/quick-capture.ts';
import { defaultNotesFilter, filterNotes, filterRevealingNote } from '../src/notes/filter.ts';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const docOf = (text) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

async function setupSaver() {
  const client = createMemoryNotesClient(() => []);
  const first = await client.save(createEmptyNote({ id: 'n1' }), 0);
  assert.ok(first.ok);
  let calls = 0;
  const original = client.save.bind(client);
  client.save = (...args) => {
    calls += 1;
    return original(...args);
  };
  const saver = createNoteSaver({
    client,
    base: first.note,
    delayMs: 20,
    retryMs: 20,
    onSaved: () => {},
    onState: () => {},
  });
  return { saver, calls: () => calls };
}

test('Ctrl+K: modal açıkken palet açılmaz, mevcut durum korunur', () => {
  assert.equal(nextOverlayOnPaletteShortcut(null, true), null);
  const capture = { type: 'capture', mode: 'note' };
  assert.equal(nextOverlayOnPaletteShortcut(capture, true), capture);
  assert.deepEqual(nextOverlayOnPaletteShortcut(null, false), { type: 'palette' });
  assert.equal(nextOverlayOnPaletteShortcut({ type: 'palette' }, false), null);
});

test('QuickCapture kapanışı sonradan açılan paleti kapatmaz', () => {
  assert.equal(closeCaptureOverlay({ type: 'capture', mode: 'note' }), null);
  const palette = { type: 'palette' };
  assert.equal(closeCaptureOverlay(palette), palette);
  assert.equal(closeCaptureOverlay(null), null);
});

test('Arşivde kopya saklanınca görünüm kopyanın listesine geçer', () => {
  const copy = createEmptyNote({ id: 'kopya', inbox: true });
  const archiveFilter = defaultNotesFilter('archive');
  assert.equal(filterNotes([copy], archiveFilter).length, 0);
  const next = filterRevealingNote(copy, archiveFilter);
  assert.equal(next.section, 'inbox');
  assert.equal(filterNotes([copy], next).length, 1);

  const spaced = createEmptyNote({ id: 'k2', space: { type: 'course', id: 'de' }, inbox: false });
  assert.equal(filterRevealingNote(spaced, archiveFilter).section, 'spaces');

  const visible = defaultNotesFilter('inbox');
  assert.equal(filterRevealingNote(copy, visible), visible, 'zaten görünürse filtre değişmez');
});

test('.note-editor-lang palet değişkenleriyle stillenir', () => {
  const css = readFileSync(new URL('../src/note-editor.css', import.meta.url), 'utf8');
  const block = css.match(/\.note-editor-lang\s*\{([^}]*)\}/)?.[1] ?? '';
  assert.match(block, /background:\s*var\(--field-bg\)/);
  assert.match(block, /border:\s*1px solid var\(--line\)/);
  assert.match(block, /color:\s*var\(--ink\)/);
});

test('pause() kalıcıdır: duraklatılmışken yazılan metin zamanlayıcı kurmaz', async () => {
  const { saver, calls } = await setupSaver();
  saver.pause();
  saver.edit(docOf('eski'), 'eski');
  await sleep(80);
  assert.equal(calls(), 0, 'duraklatılmışken otomatik kayıt olmamalı');
  assert.equal(saver.hasPending(), true, 'taslak korunur');
  saver.resume();
  await sleep(80);
  assert.equal(calls(), 1, 'resume sonrası bekleyen taslak kaydedilir');
});

test('pause() sonrası discard: silinen notta taslak asla gönderilmez', async () => {
  const { saver, calls } = await setupSaver();
  saver.pause();
  saver.edit(docOf('yazıldı'), 'yazıldı');
  saver.discard();
  saver.resume();
  await sleep(80);
  assert.equal(calls(), 0);
});
