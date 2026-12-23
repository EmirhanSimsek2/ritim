import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountPreview } from './harness.mjs';

test('/onizleme?bolum=notlar sade Notlar listesini, açılır filtreleri ve dar ekran geçişini ağ çağrısız mount eder', async () => {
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

    // Tek segment: Tümü · Gelen Kutusu · Arşiv · Çöp; Alanlar ve Fikir Panosu yok.
    const sections = [...session.root.querySelectorAll('[data-section]')].map((el) =>
      el.getAttribute('data-section'),
    );
    assert.deepEqual(sections, ['all', 'inbox', 'archive', 'trash']);
    assert.equal(session.root.querySelector('[data-testid="idea-board"]'), null);
    assert.equal(session.root.querySelector('[data-template-create]'), null);
    assert.equal(session.root.querySelector('.notes-tag-bar'), null);

    // Alan şeridi (kısaltmalı) yok: alanlar yalnızca adlarıyla menüden seçilir.
    assert.equal(session.root.querySelector('.notes-space-rail, [data-testid="space-rail"]'), null);

    // Arama + küçük alan ve öncelik açılır menüleri mevcut; tür filtresi yok.
    assert.ok(session.root.querySelector('input[type="search"]'), 'arama kutusu görünmüyor');
    assert.ok(
      session.root.querySelector('[data-testid="space-filter-trigger"]'),
      'alan filtresi menüsü görünmüyor',
    );
    assert.ok(
      session.root.querySelector('[data-testid="priority-filter"]'),
      'öncelik filtresi görünmüyor',
    );
    assert.equal(session.root.querySelector('select[aria-label="Tür filtresi"]'), null);

    // Liste kartlarında tür rozeti yok; yüksek/orta öncelik gösterilir, düşük öncelik gösterilmez.
    assert.equal(
      session.root.querySelector('.notes-list .note-kind-badge'),
      null,
      'liste kartında tür rozeti görünmemeli',
    );
    assert.equal(session.root.querySelectorAll('.note-card').length, 4);
    assert.ok(
      session.root.querySelector('.notes-list .note-card-priority[data-priority="high"]'),
      'yüksek öncelik rozeti görünmüyor',
    );
    assert.equal(
      session.root.querySelector('.notes-list .note-card-priority[data-priority="low"]'),
      null,
      'düşük öncelik liste kartında gösterilmemeli',
    );

    // Karttaki etikete tıklamak listeyi filtreler; aktif etiket rozetine tıklamak filtreyi kaldırır.
    const matlabTag = session.root.querySelector('button[data-card-tag="matlab"]');
    assert.ok(matlabTag, '#matlab etiket düğmesi bulunamadı');
    matlabTag.click();
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(session.root.querySelectorAll('.note-card').length, 1);
    const activeTag = session.root.querySelector('[data-testid="active-tag-filter"]');
    assert.ok(activeTag, 'aktif etiket filtresi görünmüyor');
    activeTag.click();
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(session.root.querySelectorAll('.note-card').length, 4);

    // Alan menüsü açılır, ders filtresi çalışır ve içindeki "Alanları düzenle" diyalogu açar.
    session.root.querySelector('[data-testid="space-filter-trigger"]').click();
    await new Promise((r) => setTimeout(r, 40));
    assert.ok(
      session.root.querySelector('[data-testid="space-filter-menu"]'),
      'alan filtresi menüsü açılmadı',
    );
    session.root.querySelector('[data-space-option="course:ss"]').click();
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(session.root.querySelectorAll('.note-card').length, 1);

    session.root.querySelector('[data-testid="space-filter-trigger"]').click();
    await new Promise((r) => setTimeout(r, 40));
    const manageBtn = session.root.querySelector('[data-testid="manage-spaces-btn"]');
    assert.ok(manageBtn, 'Alanları düzenle seçeneği alan menüsünde yok');
    manageBtn.click();
    await new Promise((r) => setTimeout(r, 60));
    assert.ok(
      session.root.querySelector('[data-testid="project-spaces-dialog"]'),
      'Alanları düzenle penceresi açılmadı',
    );
    session.root
      .querySelector('[data-testid="project-spaces-dialog"] button[aria-label="Pencereyi kapat"]')
      .click();
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(session.root.querySelector('[data-testid="project-spaces-dialog"]'), null);

    // Alan filtresi hâlâ ders notunu gösterirken kartı açmak ayrıntıda aynı başlığı gösterir.
    session.root.querySelector('.note-card-main').click();
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(
      session.root.querySelector('[data-testid="note-title-input"]')?.value,
      'Lab 4: FFT ve Pencereleme Etkileri',
      'listeden açılan not ayrıntıda görünmüyor',
    );

    // Gelen Kutusu segmentine geçince yalnızca gelen kutusu notu görünür.
    session.root.querySelector('[data-section="inbox"]').click();
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(session.root.querySelectorAll('.note-card').length, 1);
    assert.match(
      session.root.querySelector('.notes-list')?.textContent ?? '',
      /Güç kaynağı dalgalanma ölçümü/,
    );

    // Dar ekran akışı: nota tıklayınca detail, Listeye dön basınca list.
    const workspace = session.root.querySelector('.notes-workspace');
    assert.equal(workspace?.getAttribute('data-mobile-pane'), 'list');
    session.root.querySelector('.note-card-main').click();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(workspace?.getAttribute('data-mobile-pane'), 'detail');
    const backBtn = session.root.querySelector('[data-testid="notes-back-btn"]');
    assert.ok(backBtn, 'Listeye dön geri düğmesi bulunamadı');
    backBtn.click();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(workspace?.getAttribute('data-mobile-pane'), 'list');

    // Tek "Yeni not" düğmesi yeni not oluşturur.
    const createBtn = session.root.querySelector('[data-testid="new-note-btn"]');
    assert.ok(createBtn, 'Yeni not düğmesi bulunamadı');
    assert.match(createBtn.textContent ?? '', /Yeni not/);
    createBtn.click();
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(workspace?.getAttribute('data-mobile-pane'), 'detail');
    assert.equal(session.root.querySelectorAll('.note-card').length, 2);

    assert.deepEqual(session.fetchCalls, [], 'önizleme notlarında ağ çağrısı yapılmamalı');
    assert.deepEqual(session.errors, [], `konsola hata yazıldı:\n${session.errors.join('\n')}`);
  } finally {
    await session.cleanup();
  }
});
