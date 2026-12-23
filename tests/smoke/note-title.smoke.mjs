import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountPreview } from './harness.mjs';

function setInputValue(win, input, value) {
  // Phones have an input, wider screens a textarea that wraps long titles.
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')?.set;
  assert.ok(setter, 'başlık alanının value setter\'ı bulunamadı');
  setter.call(input, value);
  input.dispatchEvent(new win.Event('input', { bubbles: true }));
}

async function waitFor(predicate, timeoutMs = 2500) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise((r) => setTimeout(r, 25));
  }
  return predicate();
}

// Bu dosya tek durum mount eder (harness.mjs kuralı): §9.1 düzenlenebilir başlık ve yeni not odak akışı.
test('/onizleme?bolum=notlar yeni notta başlığa odaklanır, başlığı tek kaydediciyle 409 olmadan yazar', async () => {
  const session = await mountPreview(
    'http://localhost/onizleme?bolum=notlar',
    '[data-testid="note-title-input"]',
  );
  try {
    assert.equal(
      session.root.querySelector('[data-testid="error-boundary"]'),
      null,
      'ErrorBoundary yedek ekranı göründü',
    );

    const existingInput = session.root.querySelector('[data-testid="note-title-input"]');
    assert.ok(existingInput, 'düzenlenebilir başlık alanı bulunamadı');
    assert.equal(existingInput.value, 'ESP32 Sera Sulama Prototipi');
    assert.equal(existingInput.tagName, 'TEXTAREA', 'geniş ekranda uzun başlık satır atlamalı');

    // Yeni not oluştur → odak otomatik olarak başlık input'unda olmalı.
    const createBtn = session.root.querySelector('[data-testid="new-note-btn"]');
    assert.ok(createBtn, 'Yeni not düğmesi bulunamadı');
    createBtn.click();

    const createdAndFocused = await waitFor(() => {
      const input = session.root.querySelector('[data-testid="note-title-input"]');
      return input && input.value === '' && session.win.document.activeElement === input;
    });
    assert.equal(createdAndFocused, true, 'yeni not oluşturulduğunda odak başlık alanında olmalı');

    // Başlık düzenle → 800 ms debounce sonrasında liste kartına yansımalı ve 409 üretmemeli.
    const titleInput = session.root.querySelector('[data-testid="note-title-input"]');
    setInputValue(session.win, titleInput, 'Deney 7 Başlığı');
    await new Promise((r) => setTimeout(r, 950));

    const savedInList = await waitFor(() =>
      [...session.root.querySelectorAll('.note-card-title')].some(
        (el) => el.textContent === 'Deney 7 Başlığı',
      ),
    );
    assert.equal(savedInList, true, 'debounce sonrası yeni başlık liste kartında görünmeli');
    assert.equal(
      session.root.querySelector('[data-testid="note-editor-conflict"]'),
      null,
      'başlık kaydında sahte 409 çakışması oluşmamalı',
    );

    // Başlığı değiştirip 800 ms dolmadan Sabitle'ye bas: tek kaydedici önce flush eder, sahte 409 oluşmaz.
    setInputValue(session.win, titleInput, 'Deney 7 Sabit Başlık');
    // §9.1: Sabitle artık sağ üstteki "⋯" menüsünde; menü klavye/odak davranışıyla açılır.
    assert.equal(
      session.root.querySelector('.notes-detail-actions [role="menu"]'),
      null,
      'menü kapalıyken menü öğeleri DOM\'da olmamalı',
    );
    const moreTrigger = session.root.querySelector('.notes-detail-actions button[aria-haspopup="menu"]');
    assert.ok(moreTrigger, '"⋯" menü düğmesi bulunamadı');
    moreTrigger.click();
    const menuOpened = await waitFor(
      () => session.root.querySelector('.notes-detail-actions [role="menu"]') !== null,
    );
    assert.equal(menuOpened, true, '"⋯" menüsü açılmadı');
    const menuLabels = [...session.root.querySelectorAll('.notes-detail-actions [role="menuitem"]')].map(
      (item) => item.textContent?.trim(),
    );
    assert.deepEqual(menuLabels, ['.md indir', 'Yazdır', 'Sabitle', 'Arşivle', 'Sil']);
    const firstItem = session.root.querySelector('.notes-detail-actions [role="menuitem"]');
    assert.equal(session.win.document.activeElement, firstItem, 'menü açılınca odak ilk öğede olmalı');

    // Esc menüyü kapatır ve odak düğmeye döner.
    session.win.document.activeElement.dispatchEvent(
      new session.win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    const menuClosed = await waitFor(
      () => session.root.querySelector('.notes-detail-actions [role="menu"]') === null,
    );
    assert.equal(menuClosed, true, 'Esc menüyü kapatmalı');
    assert.equal(session.win.document.activeElement, moreTrigger, 'Esc sonrası odak düğmeye dönmeli');

    moreTrigger.click();
    await waitFor(() => session.root.querySelector('[data-menu-action="pin"]') !== null);
    const pinItem = session.root.querySelector('[data-menu-action="pin"]');
    assert.ok(pinItem, 'Sabitle menü öğesi bulunamadı');
    pinItem.click();

    const pinnedAndRenamed = await waitFor(() => {
      const hasTitle = [...session.root.querySelectorAll('.note-card-title')].some(
        (el) => el.textContent === 'Deney 7 Sabit Başlık',
      );
      const pinnedFlag = session.root.querySelector('.note-card.active .note-flag') !== null;
      return hasTitle && pinnedFlag;
    });
    assert.equal(
      pinnedAndRenamed,
      true,
      'başlık yazarken Sabitle basıldığında hem başlık hem sabitleme 409 olmadan kaydedilmeli',
    );
    assert.equal(
      session.root.querySelector('[data-testid="note-editor-conflict"]'),
      null,
      'eşzamanlı başlık + sabitlemede sahte 409 oluşmamalı',
    );

    // Sabitlendikten sonra menü öğesi "Sabitlemeyi kaldır" olur.
    moreTrigger.click();
    await waitFor(() => session.root.querySelector('[data-menu-action="pin"]') !== null);
    assert.match(
      session.root.querySelector('[data-menu-action="pin"]')?.textContent ?? '',
      /Sabitlemeyi kaldır/,
    );

    assert.deepEqual(session.fetchCalls, [], 'önizlemede ağ çağrısı yapılmamalı');
    assert.deepEqual(session.errors, [], `konsola hata yazıldı:\n${session.errors.join('\n')}`);
  } finally {
    await session.cleanup();
  }
});
