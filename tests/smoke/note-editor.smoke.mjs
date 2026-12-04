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

    // §4.5 + §4.4: şablon uygulamasında pause/resume eski belgeyi yeni şablonun üstüne yazmamalı.
    const templateBtn = session.root.querySelector('button[data-template-apply="project-idea"]');
    assert.ok(templateBtn, 'Proje Fikri şablon düğmesi bulunamadı');
    templateBtn.click();

    const deadline = Date.now() + 3000;
    while (
      Date.now() < deadline &&
      !(editor.querySelector('.ProseMirror')?.textContent ?? '').includes('Datasheet/GitHub linkleri')
    ) {
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.ok(
      (editor.querySelector('.ProseMirror')?.textContent ?? '').includes('Datasheet/GitHub linkleri'),
      'şablon uygulandıktan sonra yeni içerik editöre yüklenmedi',
    );

    // 800 ms otomatik kayıt debounce süresini aş: pause/resume onUpdate tetikleseydi eski belge geri yazılırdı.
    await new Promise((r) => setTimeout(r, 950));
    const afterText = editor.querySelector('.ProseMirror')?.textContent ?? '';
    assert.ok(
      afterText.includes('Datasheet/GitHub linkleri') && afterText.includes('Riskler'),
      'debounce sonrası eski belge şablon içeriğinin üstüne yazıldı',
    );
    assert.notEqual(
      statusEl?.getAttribute('data-status'),
      'dirty',
      'şablon sonrası editör gereksiz yere dirty kalmamalı',
    );
    assert.equal(
      editor.querySelector('button[data-editor-action="bold"]')?.disabled,
      false,
      'şablon tamamlandığında araç çubuğu kilidi açılmalı',
    );

    assert.deepEqual(session.fetchCalls, [], 'önizleme editöründe ağ çağrısı yapılmamalı');
    assert.deepEqual(session.errors, [], `konsola hata yazıldı:\n${session.errors.join('\n')}`);
  } finally {
    await session.cleanup();
  }
});
