import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountPreview } from './harness.mjs';

function setInputValue(win, input, value) {
  const setter = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value')?.set;
  assert.ok(setter, 'HTMLInputElement.value setter bulunamadı');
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
    assert.equal(existingInput.value, 'Güç kaynağı dalgalanma ölçümü');

    // Yeni not oluştur → odak otomatik olarak başlık input'unda olmalı.
    const createBtn = [...session.root.querySelectorAll('.notes-create-actions button')].find(
      (btn) => btn.textContent?.includes('Yeni not'),
    );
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
    const pinBtn = [...session.root.querySelectorAll('.notes-detail-actions button')].find(
      (btn) => btn.textContent?.includes('Sabitle'),
    );
    assert.ok(pinBtn, 'Sabitle düğmesi bulunamadı');
    pinBtn.click();

    const pinnedAndRenamed = await waitFor(() => {
      const hasTitle = [...session.root.querySelectorAll('.note-card-title')].some(
        (el) => el.textContent === 'Deney 7 Sabit Başlık',
      );
      const unpinShown = [...session.root.querySelectorAll('.notes-detail-actions button')].some(
        (btn) => btn.textContent?.includes('Sabitlemeyi kaldır'),
      );
      return hasTitle && unpinShown;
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

    assert.deepEqual(session.fetchCalls, [], 'önizlemede ağ çağrısı yapılmamalı');
    assert.deepEqual(session.errors, [], `konsola hata yazıldı:\n${session.errors.join('\n')}`);
  } finally {
    await session.cleanup();
  }
});
