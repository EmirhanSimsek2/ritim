import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { demoNotes } from '../src/lib/demo.ts';
import * as notesLib from '../src/lib/notes.ts';
import * as quickLib from '../src/lib/quick-capture.ts';
import { loadComponent } from './helpers/load-tsx.mjs';

const useDialogTrapMod = loadComponent('../src/components/useDialogTrap.ts', import.meta.url, {
  '../lib/quick-capture': quickLib,
});
const voiceLib = await import('../src/lib/voice.ts');
const audioPlayerMod = loadComponent('../src/components/AudioPlayer.tsx', import.meta.url, {
  '../lib/voice': voiceLib,
});
const voiceCaptureMod = loadComponent('../src/components/VoiceCapture.tsx', import.meta.url, {
  '../lib/voice': voiceLib,
  './AudioPlayer': audioPlayerMod,
});
const { default: QuickCapture } = loadComponent('../src/components/QuickCapture.tsx', import.meta.url, {
  '../lib/notes': notesLib,
  '../lib/quick-capture': quickLib,
  './useDialogTrap': useDialogTrapMod,
  './VoiceCapture': voiceCaptureMod,
});
const { default: CommandPalette } = loadComponent('../src/components/CommandPalette.tsx', import.meta.url, {
  '../lib/notes': notesLib,
  '../lib/quick-capture': quickLib,
  './useDialogTrap': useDialogTrapMod,
});

test('?hizli= URL parametresi ayrıştırılır ve diğer parametreler korunarak silinir', () => {
  assert.equal(quickLib.parseQuickCaptureParam('?hizli=not'), 'note');
  assert.equal(quickLib.parseQuickCaptureParam('?hizli=ses'), 'voice');
  assert.equal(quickLib.parseQuickCaptureParam('?hizli=cizim'), 'note');
  assert.equal(quickLib.parseQuickCaptureParam('?hizli=ÇİZİM'), 'note');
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

test('QuickCapture sabit "+ Kıvılcım" düğmesini, menüyü ve erişilebilir diyalogları render eder', () => {
  const closedWithMenu = renderToStaticMarkup(
    createElement(QuickCapture, {
      mode: null,
      initialMenuOpen: true,
      onOpenMode: () => {},
      onClose: () => {},
      onSaveTextNote: async () => ({ ok: false, error: '' }),
    }),
  );
  assert.match(closedWithMenu, /aria-label="\+ Kıvılcım"/);
  assert.match(closedWithMenu, /Kıvılcım/);
  assert.match(closedWithMenu, /role="menu"/);
  assert.match(closedWithMenu, /Metin/);
  assert.match(closedWithMenu, /Ses/);
  assert.doesNotMatch(closedWithMenu, /Çizim/);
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
  assert.match(html, /Yeni kıvılcım \(metin notu\)/);
  assert.match(html, /Yeni sesli not/);
  assert.doesNotMatch(html, /Yeni çizim/);
  assert.match(html, /Günüm/);
  assert.match(html, /Notlar &amp; Fikirler/);
  assert.match(html, /ESP32 Sera Sulama Prototipi/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>/);
});

const SPARK_SPACES = [
  { id: 'space-sera', name: 'Akıllı Sera', code: 'SERA', color: '#3c8c6c', archived: false },
  { id: 'space-calc', name: 'Hesap Makinesi', code: 'CALC', color: '#6c7be4', archived: false },
  { id: 'space-old', name: 'Eski Alan', code: 'ESKI', color: '#94a3b8', archived: true },
];
const SPARK_COURSES = [
  { id: 'ss', code: 'EE204', name: 'Sinyaller', color: '#3b82f6', archived: false },
  { id: 'old', code: 'EE100', name: 'Arşiv Ders', color: '#94a3b8', archived: true },
];

test('buildQuickTextNote: alan seçiliyken inbox=false + space, Gelen Kutusu seçiliyken inbox=true + null', () => {
  const inSpace = quickLib.buildQuickTextNote('Sera sensörü #fikir', {
    now: 1_700_000_000_000,
    space: { type: 'project', id: 'space-sera' },
  });
  assert.equal(inSpace.inbox, false);
  assert.deepEqual(inSpace.space, { type: 'project', id: 'space-sera' });
  const inbox = quickLib.buildQuickTextNote('Gelen kutusuna', { now: 1_700_000_000_000, space: null });
  assert.equal(inbox.inbox, true);
  assert.equal(inbox.space, null);
});

test('QuickCapture alan seçici: hap (varsayılan Gelen Kutusu), aktif proje çipleri, iki kipte de görünür', () => {
  for (const mode of ['note', 'voice']) {
    const html = renderToStaticMarkup(
      createElement(QuickCapture, {
        mode,
        onOpenMode: () => {},
        onClose: () => {},
        onSaveTextNote: async () => ({ ok: false, error: '' }),
        projectSpaces: SPARK_SPACES,
        courses: SPARK_COURSES,
      }),
    );
    assert.match(html, /data-testid="quick-space-bar"/);
    assert.match(html, /data-testid="quick-space-pill"[^>]*aria-haspopup="menu"|aria-haspopup="menu"[^>]*data-testid="quick-space-pill"/);
    assert.match(html, /aria-label="Kayıt yeri: Gelen Kutusu"/);
    assert.match(html, /data-space-key="project:space-sera"/);
    assert.match(html, /data-space-key="project:space-calc"/);
    assert.doesNotMatch(html, /project:space-old/, 'arşivli alan çip olarak görünmemeli');
    assert.match(html, />SERA</);
    assert.match(html, /aria-pressed="false"/);
    assert.doesNotMatch(html, /aria-pressed="true"/);
    // Menü kapalı başlar; dersler grubu menü açılınca (varsayılan kapalı) gelir.
    assert.doesNotMatch(html, /role="menu"/);
    assert.match(html, /--space-color:#3c8c6c/);
  }
  const noteHtml = renderToStaticMarkup(
    createElement(QuickCapture, {
      mode: 'note',
      onOpenMode: () => {},
      onClose: () => {},
      onSaveTextNote: async () => ({ ok: false, error: '' }),
      projectSpaces: SPARK_SPACES,
      courses: SPARK_COURSES,
    }),
  );
  assert.match(noteHtml, /data-testid="quick-space-hint"[^>]*>Enter kaydeder · Shift\+Enter yeni satır · Gelen kutusuna düşer</);
});

test('QuickCapture etkileşim: menü, dersler grubu, çip toggle, Ctrl+Tab döngüsü, Esc yalnız menüyü kapatır, alanlı kayıt', async () => {
  const { Window } = await import('happy-dom');
  const { act } = await import('react');
  const win = new Window({ url: 'http://localhost/', width: 1280, height: 900 });
  const saved = new Map();
  const setGlobal = (key, value) => {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  };
  for (const key of ['HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'Element', 'Node', 'Event', 'KeyboardEvent', 'MouseEvent'])
    setGlobal(key, win[key]);
  setGlobal('window', win);
  setGlobal('document', win.document);
  setGlobal('navigator', win.navigator);
  setGlobal('getComputedStyle', win.getComputedStyle.bind(win));
  setGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  try {
    const { createRoot } = await import('react-dom/client');
    const host = win.document.createElement('div');
    win.document.body.appendChild(host);
    const root = createRoot(host);
    let mode = 'note';
    let closed = 0;
    const savedNotes = [];
    const render = () =>
      act(async () => {
        root.render(
          createElement(QuickCapture, {
            mode,
            onOpenMode: () => {},
            onClose: () => {
              closed += 1;
            },
            onSaveTextNote: async (note) => {
              savedNotes.push(note);
              return { ok: true, note };
            },
            projectSpaces: SPARK_SPACES,
            courses: SPARK_COURSES,
          }),
        );
      });
    const click = (el) =>
      act(async () => {
        el.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
      });
    const key = (el, init) =>
      act(async () => {
        el.dispatchEvent(new win.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
      });
    const pill = () => host.querySelector('[data-testid="quick-space-pill"]');
    const chip = (id) => host.querySelector(`.quick-space-chip[data-space-key="project:${id}"]`);

    await render();
    assert.equal(pill().getAttribute('aria-label'), 'Kayıt yeri: Gelen Kutusu');

    // Menü: Gelen Kutusu + aktif proje alanları; dersler varsayılan kapalı.
    await click(pill());
    const menu = host.querySelector('[role="menu"]');
    assert.ok(menu);
    assert.ok(menu.querySelector('[data-space-key="inbox"][aria-checked="true"]'));
    assert.ok(menu.querySelector('[data-space-key="project:space-sera"]'));
    assert.equal(menu.querySelector('[data-space-key="course:ss"]'), null);
    const toggle = host.querySelector('[data-testid="quick-space-courses-toggle"]');
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    await click(toggle);
    assert.ok(host.querySelector('[role="menu"] [data-space-key="course:ss"]'));
    assert.equal(host.querySelector('[role="menu"] [data-space-key="course:old"]'), null, 'arşivli ders listelenmez');

    // Esc menüyü kapatır, diyaloğu kapatmaz.
    await key(host.querySelector('[role="menu"] [role^="menuitem"]'), { key: 'Escape' });
    assert.equal(host.querySelector('[role="menu"]'), null);
    assert.equal(closed, 0);

    // Menüden ders seç → hap dersi gösterir.
    await click(pill());
    await click(host.querySelector('[role="menu"] [data-space-key="course:ss"]'));
    assert.equal(host.querySelector('[role="menu"]'), null);
    assert.equal(pill().getAttribute('aria-label'), 'Kayıt yeri: Sinyaller');

    // Çip: seçince basılı, tekrar basınca Gelen Kutusu'na döner.
    await click(chip('space-sera'));
    assert.equal(chip('space-sera').getAttribute('aria-pressed'), 'true');
    assert.match(host.querySelector('[data-testid="quick-space-hint"]').textContent, /«Akıllı Sera» alanına kaydedilir/);
    await click(chip('space-sera'));
    assert.equal(chip('space-sera').getAttribute('aria-pressed'), 'false');
    assert.equal(pill().getAttribute('aria-label'), 'Kayıt yeri: Gelen Kutusu');

    // Ctrl+Tab: Gelen Kutusu → SERA → CALC → (dersler grubu açıldığı için) Sinyaller → Gelen Kutusu; Ctrl+Shift+Tab geri.
    const textarea = host.querySelector('textarea');
    const expectCycle = async (shiftKey, label) => {
      await key(textarea, { key: 'Tab', ctrlKey: true, shiftKey });
      assert.equal(pill().getAttribute('aria-label'), `Kayıt yeri: ${label}`);
    };
    await expectCycle(false, 'Akıllı Sera');
    await expectCycle(false, 'Hesap Makinesi');
    await expectCycle(false, 'Sinyaller');
    await expectCycle(false, 'Gelen Kutusu');
    await expectCycle(true, 'Sinyaller');
    await expectCycle(true, 'Hesap Makinesi');

    // Enter ile kayıt: not seçili alanı taşır.
    await act(async () => {
      Object.getOwnPropertyDescriptor(win.HTMLTextAreaElement.prototype, 'value').set.call(textarea, 'Pil ömrü notu');
      textarea.dispatchEvent(new win.Event('input', { bubbles: true }));
    });
    await key(textarea, { key: 'Enter' });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 5));
    });
    assert.equal(savedNotes.length, 1);
    assert.deepEqual(savedNotes[0].space, { type: 'project', id: 'space-calc' });
    assert.equal(savedNotes[0].inbox, false);

    // Yeniden açılınca Gelen Kutusu'na sıfırlanır.
    mode = null;
    await render();
    mode = 'voice';
    await render();
    assert.equal(pill().getAttribute('aria-label'), 'Kayıt yeri: Gelen Kutusu');
    // Yeni açılışta dersler grubu da kapalı: Ctrl+Tab yalnız Gelen Kutusu ↔ proje alanları arasında döner.
    const voiceDialog = host.querySelector('[data-testid="quick-capture-dialog"]');
    await key(voiceDialog, { key: 'Tab', ctrlKey: true, shiftKey: true });
    assert.equal(pill().getAttribute('aria-label'), 'Kayıt yeri: Hesap Makinesi');
    await act(async () => root.unmount());
  } finally {
    for (const [k, desc] of saved.entries()) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else delete globalThis[k];
    }
    win.close();
  }
});

test('QuickCapture: ders seçiliyken Dersler grubu menüden daraltılabilir; Ctrl+Tab derse geçince grubu açar; arşivlenen alan Gelen Kutusu’na düşer', async () => {
  const { Window } = await import('happy-dom');
  const { act } = await import('react');
  const win = new Window({ url: 'http://localhost/', width: 1280, height: 900 });
  const saved = new Map();
  const setGlobal = (key, value) => {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  };
  for (const key of ['HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'Element', 'Node', 'Event', 'KeyboardEvent', 'MouseEvent'])
    setGlobal(key, win[key]);
  setGlobal('window', win);
  setGlobal('document', win.document);
  setGlobal('navigator', win.navigator);
  setGlobal('getComputedStyle', win.getComputedStyle.bind(win));
  setGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  try {
    const { createRoot } = await import('react-dom/client');
    const host = win.document.createElement('div');
    win.document.body.appendChild(host);
    const root = createRoot(host);
    let spaces = SPARK_SPACES;
    const render = () =>
      act(async () => {
        root.render(
          createElement(QuickCapture, {
            mode: 'note',
            onOpenMode: () => {},
            onClose: () => {},
            onSaveTextNote: async (note) => ({ ok: true, note }),
            projectSpaces: spaces,
            courses: SPARK_COURSES,
          }),
        );
      });
    const click = (el) => act(async () => el.dispatchEvent(new win.MouseEvent('click', { bubbles: true })));
    const key = (el, init) =>
      act(async () => el.dispatchEvent(new win.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })));
    const pill = () => host.querySelector('[data-testid="quick-space-pill"]');
    const toggle = () => host.querySelector('[data-testid="quick-space-courses-toggle"]');
    const courseOption = () => host.querySelector('[role="menu"] [data-space-key="course:ss"]');

    await render();
    // Menüden ders seç.
    await click(pill());
    await click(toggle());
    await click(courseOption());
    assert.equal(pill().getAttribute('aria-label'), 'Kayıt yeri: Sinyaller');

    // Menü yeniden açılınca grup açık; başlığa basınca ders seçili kalsa da daralır.
    await click(pill());
    assert.equal(toggle().getAttribute('aria-expanded'), 'true');
    assert.ok(courseOption());
    await click(toggle());
    assert.equal(toggle().getAttribute('aria-expanded'), 'false');
    assert.equal(courseOption(), null);
    assert.equal(pill().getAttribute('aria-label'), 'Kayıt yeri: Sinyaller');
    await click(toggle());
    assert.equal(toggle().getAttribute('aria-expanded'), 'true');
    await click(toggle());
    await key(host.querySelector('[role="menu"] [role^="menuitem"]'), { key: 'Escape' });

    // Gelen Kutusu'na dön (grup daraltılmış): Ctrl+Shift+Tab derslere girmez.
    await click(host.querySelector('.quick-space-chip[data-space-key="project:space-sera"]'));
    await click(host.querySelector('.quick-space-chip[data-space-key="project:space-sera"]'));
    const textarea = host.querySelector('textarea');
    await key(textarea, { key: 'Tab', ctrlKey: true, shiftKey: true });
    assert.equal(pill().getAttribute('aria-label'), 'Kayıt yeri: Hesap Makinesi', 'grup kapalıyken döngüye dersler girmez');
    // Grubu menüden aç; Ctrl+Tab derse geçer. Grup sonra daraltılsa da seçili ders döngüde kalır.
    await click(pill());
    await click(toggle());
    await key(host.querySelector('[role="menu"] [role^="menuitem"]'), { key: 'Escape' });
    await key(textarea, { key: 'Tab', ctrlKey: true });
    assert.equal(pill().getAttribute('aria-label'), 'Kayıt yeri: Sinyaller');
    await click(pill());
    await click(toggle());
    assert.equal(toggle().getAttribute('aria-expanded'), 'false', 'açık grup kullanıcı isteğiyle daralır');
    await key(host.querySelector('[role="menu"] [role^="menuitem"]'), { key: 'Escape' });
    await key(textarea, { key: 'Tab', ctrlKey: true, shiftKey: true });
    assert.equal(pill().getAttribute('aria-label'), 'Kayıt yeri: Hesap Makinesi');
    await key(textarea, { key: 'Tab', ctrlKey: true });
    assert.equal(pill().getAttribute('aria-label'), 'Kayıt yeri: Gelen Kutusu', 'daraltılmış grupta dersler döngü dışında');

    // Seçili alan arşivlenirse Gelen Kutusu'na düşer.
    await click(host.querySelector('.quick-space-chip[data-space-key="project:space-calc"]'));
    assert.equal(pill().getAttribute('aria-label'), 'Kayıt yeri: Hesap Makinesi');
    spaces = SPARK_SPACES.map((s) => (s.id === 'space-calc' ? { ...s, archived: true } : s));
    await render();
    assert.equal(pill().getAttribute('aria-label'), 'Kayıt yeri: Gelen Kutusu');
    assert.equal(host.querySelector('.quick-space-chip[data-space-key="project:space-calc"]'), null);

    await act(async () => root.unmount());
  } finally {
    for (const [k, desc] of saved.entries()) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else delete globalThis[k];
    }
    win.close();
  }
});

// (faz2-review.test.mjs'ten taşındı) Kıvılcım ↔ Ctrl+K kaplama geçişleri.
test('Ctrl+K: modal açıkken palet açılmaz, mevcut durum korunur', () => {
  assert.equal(quickLib.nextOverlayOnPaletteShortcut(null, true), null);
  const capture = { type: 'capture', mode: 'note' };
  assert.equal(quickLib.nextOverlayOnPaletteShortcut(capture, true), capture);
  assert.deepEqual(quickLib.nextOverlayOnPaletteShortcut(null, false), { type: 'palette' });
  assert.equal(quickLib.nextOverlayOnPaletteShortcut({ type: 'palette' }, false), null);
});

test('QuickCapture kapanışı sonradan açılan paleti kapatmaz', () => {
  assert.equal(quickLib.closeCaptureOverlay({ type: 'capture', mode: 'note' }), null);
  const palette = { type: 'palette' };
  assert.equal(quickLib.closeCaptureOverlay(palette), palette);
  assert.equal(quickLib.closeCaptureOverlay(null), null);
});
