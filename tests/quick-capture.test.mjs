import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';
import { demoNotes } from '../src/lib/demo.ts';
import * as notesLib from '../src/lib/notes.ts';
import * as quickLib from '../src/lib/quick-capture.ts';

const require = createRequire(import.meta.url);

function loadComponent(relPath, mocks = {}) {
  const compiled = ts.transpileModule(readFileSync(new URL(relPath, import.meta.url), 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };
  const customRequire = (name) => {
    if (Object.hasOwn(mocks, name)) return mocks[name];
    if (name.endsWith('.css')) return {};
    return require(name);
  };
  new Function('require', 'module', 'exports', compiled.outputText)(
    customRequire,
    mod,
    mod.exports,
  );
  return mod.exports;
}

const useDialogTrapMod = loadComponent('../src/components/useDialogTrap.ts', {
  '../lib/quick-capture': quickLib,
});
const voiceLib = await import('../src/lib/voice.ts');
const audioPlayerMod = loadComponent('../src/components/AudioPlayer.tsx', {
  '../lib/voice': voiceLib,
});
const voiceCaptureMod = loadComponent('../src/components/VoiceCapture.tsx', {
  '../lib/voice': voiceLib,
  './AudioPlayer': audioPlayerMod,
});
const { default: QuickCapture } = loadComponent('../src/components/QuickCapture.tsx', {
  '../lib/notes': notesLib,
  '../lib/quick-capture': quickLib,
  './useDialogTrap': useDialogTrapMod,
  './VoiceCapture': voiceCaptureMod,
});
const { default: CommandPalette } = loadComponent('../src/components/CommandPalette.tsx', {
  '../lib/notes': notesLib,
  '../lib/quick-capture': quickLib,
  './useDialogTrap': useDialogTrapMod,
});

test('?hizli= URL parametresi ayrıştırılır ve diğer parametreler korunarak silinir', () => {
  assert.equal(quickLib.parseQuickCaptureParam('?hizli=not'), 'note');
  assert.equal(quickLib.parseQuickCaptureParam('?hizli=ses'), 'voice');
  assert.equal(quickLib.parseQuickCaptureParam('?hizli=cizim'), 'drawing');
  assert.equal(quickLib.parseQuickCaptureParam('?hizli=ÇİZİM'), 'drawing');
  assert.equal(quickLib.parseQuickCaptureParam('?bolum=notlar&hizli=not'), 'note');
  assert.equal(quickLib.parseQuickCaptureParam('?hizli=bilinmeyen'), null);
  assert.equal(quickLib.parseQuickCaptureParam(''), null);

  assert.equal(quickLib.hasQuickCaptureParam('?hizli=not'), true);
  assert.equal(quickLib.hasQuickCaptureParam('?bolum=notlar'), false);

  assert.equal(quickLib.stripQuickCaptureParam('/onizleme', '?hizli=not'), '/onizleme');
  assert.equal(
    quickLib.stripQuickCaptureParam('/onizleme', '?bolum=notlar&hizli=ses', '#ust'),
    '/onizleme?bolum=notlar#ust',
  );
  assert.equal(
    quickLib.stripQuickCaptureParam('/', '?hizli=cizim&duzenle=1'),
    '/?duzenle=1',
  );
});

test('Global kısayollar: Alt+N metin alanında tetiklenmez, Ctrl+K/⌘K her yerde tetiklenir', () => {
  const inputTarget = { tagName: 'INPUT' };
  const textareaTarget = { tagName: 'TEXTAREA' };
  const selectTarget = { tagName: 'SELECT' };
  const editableTarget = { tagName: 'DIV', isContentEditable: true };
  const nestedEditable = {
    tagName: 'SPAN',
    closest: (sel) => (sel.includes('contenteditable') ? {} : null),
  };
  const buttonTarget = { tagName: 'BUTTON' };

  assert.equal(quickLib.isEditableTarget(inputTarget), true);
  assert.equal(quickLib.isEditableTarget(textareaTarget), true);
  assert.equal(quickLib.isEditableTarget(selectTarget), true);
  assert.equal(quickLib.isEditableTarget(editableTarget), true);
  assert.equal(quickLib.isEditableTarget(nestedEditable), true);
  assert.equal(quickLib.isEditableTarget(buttonTarget), false);

  // Alt+N normal alanda açar
  assert.equal(
    quickLib.matchGlobalShortcut({ key: 'n', code: 'KeyN', altKey: true, target: buttonTarget }),
    'quick-note',
  );
  // macOS'ta Alt+N ölü tuş üretse bile code='KeyN' yakalar
  assert.equal(
    quickLib.matchGlobalShortcut({ key: 'Dead', code: 'KeyN', altKey: true, target: buttonTarget }),
    'quick-note',
  );
  // Metin alanlarında Alt+N tetiklenmez
  for (const target of [inputTarget, textareaTarget, selectTarget, editableTarget, nestedEditable]) {
    assert.equal(
      quickLib.matchGlobalShortcut({ key: 'n', code: 'KeyN', altKey: true, target }),
      null,
    );
  }

  // Ctrl+K ve ⌘K normal ve metin alanlarında tetiklenir
  assert.equal(
    quickLib.matchGlobalShortcut({ key: 'k', code: 'KeyK', ctrlKey: true, target: buttonTarget }),
    'command-palette',
  );
  assert.equal(
    quickLib.matchGlobalShortcut({ key: 'k', code: 'KeyK', metaKey: true, target: textareaTarget }),
    'command-palette',
  );
  assert.equal(
    quickLib.matchGlobalShortcut({ key: 'K', code: 'KeyK', ctrlKey: true, target: inputTarget }),
    'command-palette',
  );
  // Shift veya Alt ile çakışmaz; IME birleştirme sırasında tetiklenmez
  assert.equal(
    quickLib.matchGlobalShortcut({
      key: 'k',
      code: 'KeyK',
      ctrlKey: true,
      shiftKey: true,
      target: buttonTarget,
    }),
    null,
  );
  assert.equal(
    quickLib.matchGlobalShortcut({
      key: 'k',
      code: 'KeyK',
      ctrlKey: true,
      isComposing: true,
      target: buttonTarget,
    }),
    null,
  );
});

test('buildQuickTextNote tek alanlı metinden #etiket ayrıştırır, inbox=true ve geçerli şema üretir', () => {
  assert.equal(quickLib.buildQuickTextNote('   \n\t '), null);

  const note = quickLib.buildQuickTextNote(
    '5V regülatör ısı testi #Güç #Ölçüm\n`#include <stdio.h>` satır içi kod sayılmaz\nDetay #güç',
    { id: 'quick-1', now: 1_700_000_000_000 },
  );
  assert.ok(note);
  assert.equal(note.id, 'quick-1');
  assert.equal(note.kind, 'note');
  assert.equal(note.inbox, true);
  assert.equal(note.space, null);
  assert.equal(note.title, '5V regülatör ısı testi #Güç #Ölçüm');
  assert.deepEqual(note.tags, ['güç', 'ölçüm']);
  assert.match(note.text, /5V regülatör ısı testi/);
  assert.match(note.text, /Detay #güç/);
  assert.equal(notesLib.noteSchema.safeParse(note).success, true);
});

test('Komut paleti arama ve odak tuzağı yardımcıları doğru çalışır', () => {
  const notes = demoNotes(1_700_000_000_000);
  // Türkçe normalizasyon, 1 harf yazım hatası ve sabitlenen/güncel sıralaması
  assert.deepEqual(
    quickLib.searchPaletteNotes(notes, 'guc').map((n) => n.id),
    ['demo-note-sera-esp32', 'demo-note-inbox'],
  );
  assert.deepEqual(
    quickLib.searchPaletteNotes(notes, 'osiloskop').map((n) => n.id),
    ['demo-note-inbox', 'demo-note-stm32-scope'],
  );
  assert.equal(quickLib.matchesCommandText('Gün planı', ['planner'], 'gun plani'), true);
  assert.equal(quickLib.matchesCommandText('Hedeflerim', ['goals'], 'notlar'), false);

  const a = { id: 'a' };
  const b = { id: 'b' };
  const c = { id: 'c' };
  const list = [a, b, c];
  assert.equal(quickLib.nextFocusTrapTarget(list, c, false), a);
  assert.equal(quickLib.nextFocusTrapTarget(list, a, true), c);
  assert.equal(quickLib.nextFocusTrapTarget(list, b, false), null);
  assert.equal(quickLib.nextFocusTrapTarget(list, b, true), null);
  assert.equal(quickLib.nextFocusTrapTarget(list, null, false), a);
  assert.equal(quickLib.nextFocusTrapTarget(list, null, true), c);
});

test('QuickCapture sabit "+ Hızlı Not" düğmesini, menüyü ve erişilebilir diyalogları render eder', () => {
  const closedWithMenu = renderToStaticMarkup(
    createElement(QuickCapture, {
      mode: null,
      initialMenuOpen: true,
      onOpenMode: () => {},
      onClose: () => {},
      onSaveTextNote: async () => ({ ok: false, error: '' }),
    }),
  );
  assert.match(closedWithMenu, /aria-label="\+ Hızlı Not"/);
  assert.match(closedWithMenu, /Hızlı Not/);
  assert.match(closedWithMenu, /role="menu"/);
  assert.match(closedWithMenu, /Metin/);
  assert.match(closedWithMenu, /Ses/);
  assert.match(closedWithMenu, /Çizim/);
  assert.match(closedWithMenu, /Alt\+N/);

  const noteDialog = renderToStaticMarkup(
    createElement(QuickCapture, {
      mode: 'note',
      onOpenMode: () => {},
      onClose: () => {},
      onSaveTextNote: async () => ({ ok: false, error: '' }),
    }),
  );
  assert.match(noteDialog, /role="dialog"/);
  assert.match(noteDialog, /aria-modal="true"/);
  assert.match(noteDialog, /data-mode="note"/);
  assert.match(noteDialog, /<textarea\b/);
  assert.match(noteDialog, /Enter kaydeder/);

  const voiceDialog = renderToStaticMarkup(
    createElement(QuickCapture, {
      mode: 'voice',
      onOpenMode: () => {},
      onClose: () => {},
      onSaveTextNote: async () => ({ ok: false, error: '' }),
    }),
  );
  assert.match(voiceDialog, /data-mode="voice"/);
  assert.match(voiceDialog, /Sesli not/);
  assert.match(voiceDialog, /aria-label="Kaydı başlat"/);
  assert.match(voiceDialog, /00:00 \/ 15:00/);
  assert.doesNotMatch(voiceDialog, /Faz 3/);
});

test('CommandPalette sekmeleri, hızlı işlemleri, not aramasını ve XSS kaçışını render eder', () => {
  const notes = [
    ...demoNotes(1_700_000_000_000),
    {
      ...demoNotes(1_700_000_000_000)[0],
      id: 'xss-note',
      title: '<script>alert(1)</script>',
      text: 'Güvenli kontrol',
      tags: ['test'],
    },
  ];
  const html = renderToStaticMarkup(
    createElement(CommandPalette, {
      open: true,
      navItems: [
        { id: 'today', label: 'Günüm' },
        { id: 'notes', label: 'Notlar & Fikirler' },
      ],
      notes,
      onClose: () => {},
      onNavigate: () => {},
      onQuickCapture: () => {},
      onSelectNote: () => {},
    }),
  );
  assert.match(html, /role="dialog"/);
  assert.match(html, /aria-modal="true"/);
  assert.match(html, /Yeni hızlı metin notu/);
  assert.match(html, /Yeni sesli not/);
  assert.match(html, /Yeni çizim/);
  assert.match(html, /Günüm/);
  assert.match(html, /Notlar &amp; Fikirler/);
  assert.match(html, /ESP32 Sera Sulama Prototipi/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>/);
});

test('quick-capture.css yalnızca palet değişkenleri kullanır, sabit hex renk içermez', () => {
  const css = readFileSync(new URL('../src/quick-capture.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/, 'quick-capture.css içinde sabit hex renk olmamalı');
});
