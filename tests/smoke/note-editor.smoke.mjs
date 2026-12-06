import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountPreview } from './harness.mjs';

// Bu dosya tek durum mount eder (harness.mjs kuralı): tembel TipTap editörü /onizleme notunda açılır.
test('/onizleme?bolum=notlar tembel TipTap editörünü ağ çağrısız mount eder', async () => {
  const session = await mountPreview(
    'http://localhost/onizleme?bolum=notlar',
    '[data-testid="note-editor"]',
  );
  try {
    assert.equal(
      session.root.querySelector('[data-testid="error-boundary"]'),
      null,
      'ErrorBoundary yedek ekranı göründü',
    );
    const editor = session.root.querySelector('[data-testid="note-editor"]');
    assert.ok(editor, 'not editörü (tembel parça) mount edilmedi');
    assert.ok(
      editor.querySelector('.ProseMirror[contenteditable="true"]'),
      'ProseMirror düzenlenebilir alanı yok',
    );
    assert.ok(
      (editor.querySelector('.ProseMirror')?.textContent ?? '').trim().length > 0,
      'editör seçili notun içeriğini göstermiyor',
    );

    for (const action of [
      'h1',
      'h2',
      'h3',
      'bold',
      'italic',
      'bulletList',
      'orderedList',
      'taskList',
      'code',
      'codeBlock',
      'codeLanguage',
    ]) {
      assert.ok(
        editor.querySelector(`[data-editor-action="${action}"]`),
        `araç çubuğu öğesi eksik: ${action}`,
      );
    }

    const languages = [...editor.querySelectorAll('select[data-editor-action="codeLanguage"] option')].map(
      (option) => option.getAttribute('value'),
    );
    for (const id of ['c', 'cpp', 'python', 'arduino', 'matlab', 'bash']) {
      assert.ok(languages.includes(id), `kod dili seçeneği eksik: ${id}`);
    }

    const statusEl = editor.querySelector('[role="status"]');
    assert.equal(
      statusEl?.getAttribute('data-status'),
      'idle',
      'ilk açılışta setEditable onUpdate tetikleyip temiz notu dirty yapmamalı',
    );

    assert.equal(
      session.root.querySelector('[data-testid="note-editor-conflict"]'),
      null,
      'çakışma uyarısı kendiliğinden görünmemeli',
    );

    // §9.1: şablon çubuğu, tür/aşama seçicileri, BOM ve bağlantı düzenleyicisi arayüzde yok;
    // tek meta satırı + "⋯" ve "+ Ekle" menüleri var.
    const root = session.root;
    assert.equal(root.querySelector('[data-template-apply]'), null, 'şablon düğmeleri kalkmalı');
    assert.equal(root.querySelector('.notes-template-bar'), null, 'şablon çubuğu kalkmalı');
    assert.equal(root.querySelector('select[aria-label="Tür"]'), null, 'tür seçici kalkmalı');
    assert.equal(root.querySelector('select[aria-label="Aşama"]'), null, 'aşama seçici kalkmalı');
    assert.equal(root.querySelector('.notes-bom-form, .notes-link-form'), null, 'BOM/bağlantı formu kalkmalı');
    const meta = root.querySelector('[data-testid="note-detail-meta"]');
    assert.ok(meta?.querySelector('select[aria-label="Alan"]'), 'meta satırında alan seçici yok');
    assert.ok(meta?.querySelector('select[aria-label="Öncelik"]'), 'meta satırında öncelik seçici yok');
    assert.ok(meta?.querySelector('input[aria-label="Yeni etiket"]'), 'meta satırında "etiket ekle" yok');
    assert.ok(root.querySelector('[data-testid="note-more-menu"] [aria-haspopup="menu"]'), '"⋯" menüsü yok');
    assert.ok(root.querySelector('[data-testid="note-add-menu"] [aria-haspopup="menu"]'), '"+ Ekle" menüsü yok');

    // "+ Ekle ▾" menüsü açılınca üç ekleme seçeneği görünür.
    const addTrigger = root.querySelector('[data-testid="note-add-menu"] [aria-haspopup="menu"]');
    addTrigger.click();
    const addOpened = await (async () => {
      const deadline = Date.now() + 2000;
      while (Date.now() < deadline) {
        if (root.querySelector('[data-testid="note-add-menu"] [role="menu"]')) return true;
        await new Promise((r) => setTimeout(r, 25));
      }
      return false;
    })();
    assert.equal(addOpened, true, '"+ Ekle" menüsü açılmadı');
    assert.deepEqual(
      [...root.querySelectorAll('[data-testid="note-add-menu"] [role="menuitem"]')].map((i) =>
        i.textContent?.trim(),
      ),
      ['Fotoğraf / PDF', 'Panodan yapıştır', 'Çizim', 'Ses kaydı'],
    );
    session.win.document.activeElement?.dispatchEvent(
      new session.win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    await new Promise((r) => setTimeout(r, 60));

    // Boş notta/içeriksiz bölümler görünmez; demo notunda ek, çizim ve ses yok.
    assert.equal(root.querySelector('details.note-section'), null, 'içeriksiz bölüm görünmemeli');

    await new Promise((r) => setTimeout(r, 950));
    assert.notEqual(
      statusEl?.getAttribute('data-status'),
      'dirty',
      'hiçbir düzenleme yokken editör dirty olmamalı',
    );
    assert.equal(
      editor.querySelector('button[data-editor-action="bold"]')?.disabled,
      false,
      'araç çubuğu kilidi açık olmalı',
    );

    assert.deepEqual(session.fetchCalls, [], 'önizleme editöründe ağ çağrısı yapılmamalı');
    assert.deepEqual(session.errors, [], `konsola hata yazıldı:\n${session.errors.join('\n')}`);
  } finally {
    await session.cleanup();
  }
});
