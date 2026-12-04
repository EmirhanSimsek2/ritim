import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountPreview } from './harness.mjs';

test('/onizleme?bolum=notlar Notlar & Fikirler sekmesini ağ çağrısız mount eder', async () => {
  const session = await mountPreview(
    'http://localhost/onizleme?bolum=notlar',
    '.note-card',
  );
  try {
    assert.ok(
      session.root.querySelector('[data-testid="notes-view"]'),
      'Notlar & Fikirler görünümü açılmadı',
    );
    assert.equal(
      session.root.querySelector('[data-testid="error-boundary"]'),
      null,
      'ErrorBoundary yedek ekranı göründü',
    );
    for (const section of ['inbox', 'all', 'spaces', 'board', 'archive']) {
      assert.ok(
        session.root.querySelector(`[data-section="${section}"]`),
        `görünüm düğmesi eksik: ${section}`,
      );
    }
    assert.ok(
      session.root.querySelector('input[type="search"]'),
      'arama kutusu görünmüyor',
    );
    assert.ok(
      session.root.querySelector('[data-testid="note-detail-meta"]'),
      'not ayrıntı paneli görünmüyor',
    );
    assert.match(
      session.root.textContent ?? '',
      /Güç kaynağı dalgalanma ölçümü/,
      'önizleme gelen kutusu notu yüklenmedi',
    );

    // Fikir Panosu görünümüne geç ve klavye/butonla aşama değiştirmeyi doğrula.
    session.root.querySelector('[data-section="board"]').click();
    await new Promise((r) => setTimeout(r, 80));
    assert.ok(
      session.root.querySelector('[data-testid="idea-board"]'),
      'Fikir Panosu görünümü açılmadı',
    );
    const columns = [...session.root.querySelectorAll('.idea-board-column')].map((el) =>
      el.getAttribute('data-stage'),
    );
    assert.deepEqual(columns, ['idea', 'research', 'design', 'prototype', 'done']);

    const advanceBtn = session.root.querySelector(
      'button[aria-label="STM32 Cep Osiloskopu fikrini Tasarım aşamasına ilerlet"]',
    );
    assert.ok(advanceBtn, 'STM32 fikri için aşama ilerletme düğmesi bulunamadı');
    advanceBtn.click();
    await new Promise((r) => setTimeout(r, 100));
    assert.ok(
      session.root.querySelector(
        '.idea-board-column[data-stage="design"] [data-note-id="demo-note-stm32-scope"]',
      ),
      'STM32 fikri Tasarım sütununa taşınmadı',
    );

    // §4.5 + §4.6: Tek tık Proje Fikri şablonu ve dışa aktarım düğmeleri görünür ve çalışır.
    const createIdeaTemplateBtn = session.root.querySelector('[data-template-create="project-idea"]');
    assert.ok(createIdeaTemplateBtn, 'Proje Fikri şablon düğmesi bulunamadı');
    createIdeaTemplateBtn.click();
    await new Promise((r) => setTimeout(r, 100));
    assert.match(session.root.textContent ?? '', /MCU\/Platform/, 'Proje Fikri şablonu içeriği oluşmadı');
    assert.match(session.root.textContent ?? '', /Malzeme 1/, 'Proje Fikri BOM kalemleri oluşmadı');
    assert.match(session.root.textContent ?? '', /\.md indir/, 'Markdown indirme düğmesi görünmüyor');
    assert.match(session.root.textContent ?? '', /Yazdır/, 'Yazdır düğmesi görünmüyor');

    assert.deepEqual(session.fetchCalls, [], 'önizleme notlarında ağ çağrısı yapılmamalı');
    assert.deepEqual(session.errors, [], `konsola hata yazıldı:\n${session.errors.join('\n')}`);
  } finally {
    await session.cleanup();
  }
});
