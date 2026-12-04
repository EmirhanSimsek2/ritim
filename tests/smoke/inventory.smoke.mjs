import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountPreview } from './harness.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(check, message, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (check()) return;
    await sleep(25);
  }
  assert.fail(message);
}

test('/onizleme?bolum=envanter Envanter sekmesini mount eder: liste, arama, filtre, − / +, ekle/düzenle/sil ve komut paleti', async () => {
  const session = await mountPreview('http://localhost/onizleme?bolum=envanter', '.inventory-row');
  try {
    const { win, root } = session;
    const rows = () => root.querySelectorAll('.inventory-row').length;
    const setInput = (input, value) => {
      const proto = input.tagName === 'SELECT' ? win.HTMLSelectElement : win.HTMLInputElement;
      Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(input, value);
      input.dispatchEvent(new win.Event(input.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
    };

    assert.ok(root.querySelector('[data-testid="inventory-view"]'), 'Envanter görünümü açılmadı');
    assert.equal(root.querySelector('[data-testid="error-boundary"]'), null, 'ErrorBoundary yedek ekranı göründü');
    const navItem = root.querySelector('.nav-item[aria-label="Envanter"]');
    assert.ok(navItem, 'Envanter gezinme öğesi yok');
    assert.ok(navItem.classList.contains('secondary-nav'), 'Envanter mobilde "Diğer" altında olmalı');
    assert.equal(navItem.getAttribute('aria-current'), 'page');
    assert.equal(rows(), 10);

    // Kategoriye gruplu liste: ad, değer ve adet görünür.
    const groupTitles = [...root.querySelectorAll('.inventory-group-title')].map((el) => el.textContent);
    assert.match(groupTitles[0], /^Mikrodenetleyici/);
    const firstRow = root.querySelector('[data-item-id="demo-inv-1"]');
    assert.match(firstRow.textContent, /Arduino Uno R3/);
    assert.match(firstRow.textContent, /ATmega328P/);
    assert.equal(firstRow.querySelector('[data-testid="inventory-qty"]').textContent, '3');

    // − / + yerel adedi hemen günceller (gönderim birleştirilir); 0'da − pasifleşir.
    const inc = firstRow.querySelector('[data-inventory-inc]');
    inc.click();
    inc.click();
    inc.click();
    await waitFor(
      () => root.querySelector('[data-item-id="demo-inv-1"] [data-testid="inventory-qty"]')?.textContent === '6',
      '+ düğmesi adedi artırmadı',
    );
    const dec = () => root.querySelector('[data-item-id="demo-inv-1"] [data-inventory-dec]');
    for (let i = 0; i < 7; i++) dec().click();
    await waitFor(
      () => root.querySelector('[data-item-id="demo-inv-1"] [data-testid="inventory-qty"]')?.textContent === '0',
      '− düğmesi adedi sıfıra indirmedi',
    );
    assert.equal(dec().disabled, true, 'adet 0 iken − pasif olmalı');
    await sleep(900); // birleştirilmiş gönderim bellek-içi uyarlayıcıya gider; hata çıkmamalı
    assert.equal(root.querySelector('.inventory-shell .error-banner'), null, 'birleştirilmiş gönderim hata verdi');

    // Arama (Türkçe duyarsız) ve kategori filtresi.
    const search = root.querySelector('input[type="search"][aria-label="Envanterde ara"]');
    setInput(search, 'sensor');
    await waitFor(() => rows() === 2, 'arama listeyi daraltmadı');
    root.querySelector('button[aria-label="Aramayı temizle"]').click();
    await waitFor(() => rows() === 10, 'arama temizlenmedi');
    setInput(root.querySelector('[data-testid="inventory-category-filter"]'), 'LED');
    await waitFor(() => rows() === 1, 'kategori filtresi çalışmadı');
    setInput(root.querySelector('[data-testid="inventory-category-filter"]'), '');
    await waitFor(() => rows() === 10, 'kategori filtresi kaldırılmadı');

    // Satıra dokununca düzenleme formu açılır; Esc kapatır.
    root.querySelector('[data-item-id="demo-inv-6"] .inventory-row-main').click();
    await waitFor(() => root.querySelector('[data-testid="inventory-form"]'), 'düzenleme formu açılmadı');
    assert.equal(root.querySelector('[data-testid="inventory-form"] input[name="name"]').value, 'Direnç');
    assert.equal(root.querySelector('[data-testid="inventory-form"] input[name="spec"]').value, '10 kΩ ¼W');
    // Esc dinleyicisi form DOM'a girdikten bir an sonra (efektte) bağlanır; ilk odak ondan sonra verildiği
    // için odak ad alanına geçince Esc güvenle gönderilebilir (aksi halde test arada bir 'form kapanmadı' der).
    await waitFor(() => win.document.activeElement?.getAttribute('name') === 'name', 'form odağı almadı');
    win.document.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await waitFor(() => !root.querySelector('[data-testid="inventory-form"]'), 'Esc formu kapatmadı');

    // Parça ekle: özel kategoriyle yeni parça.
    root.querySelector('[data-testid="inventory-add-btn"]').click();
    await waitFor(() => root.querySelector('[data-testid="inventory-form"]'), 'ekleme formu açılmadı');
    const form = root.querySelector('[data-testid="inventory-form"] form');
    setInput(form.querySelector('input[name="name"]'), 'Servo SG90');
    setInput(form.querySelector('select[name="category"]'), '__custom__');
    await waitFor(() => form.querySelector('input[name="customCategory"]'), 'özel kategori alanı görünmedi');
    setInput(form.querySelector('input[name="customCategory"]'), 'Motor');
    setInput(form.querySelector('input[name="spec"]'), '9 g mikro servo');
    setInput(form.querySelector('input[name="quantity"]'), '4');
    form.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
    await waitFor(() => rows() === 11, 'yeni parça listeye eklenmedi');
    assert.equal(root.querySelector('[data-testid="inventory-form"]'), null, 'form kaydedilince kapanmalı');
    const motorGroup = root.querySelector('.inventory-group[data-category="Motor"]');
    assert.ok(motorGroup, 'özel kategori grubu görünmüyor');
    assert.match(motorGroup.textContent, /Servo SG90/);
    assert.equal(motorGroup.querySelector('[data-testid="inventory-qty"]').textContent, '4');

    // Silme onaylıdır: önce onay sorusu, "Vazgeç" parçayı korur, "Evet, sil" siler.
    motorGroup.querySelector('.inventory-row-main').click();
    await waitFor(() => root.querySelector('[data-testid="inventory-delete-btn"]'), 'Sil düğmesi yok');
    root.querySelector('[data-testid="inventory-delete-btn"]').click();
    await waitFor(() => root.querySelector('[data-testid="inventory-delete-confirm"]'), 'silme onayı görünmedi');
    assert.equal(rows(), 11, 'onaydan önce parça silinmemeli');
    root.querySelector('[data-testid="inventory-delete-yes"]').click();
    await waitFor(() => rows() === 10, 'onaylanan parça silinmedi');
    assert.equal(root.querySelector('.inventory-group[data-category="Motor"]'), null);

    // Komut paleti: "Parça ekle" formu açar, "Envanter'e git" başka sekmeden geri getirir.
    const openPalette = async () => {
      win.document.dispatchEvent(
        new win.KeyboardEvent('keydown', { key: 'k', code: 'KeyK', ctrlKey: true, bubbles: true }),
      );
      await waitFor(() => root.querySelector('[data-testid="command-palette"]'), 'komut paleti açılmadı');
    };
    await openPalette();
    root.querySelector('[data-command-id="action-inventory-add"]').click();
    await waitFor(() => root.querySelector('[data-testid="inventory-form"]'), 'palet "Parça ekle" formu açmadı');
    // Esc dinleyicisi form DOM'a girdikten bir an sonra (efektte) bağlanır; ilk odak ondan sonra verildiği
    // için odak ad alanına geçince Esc güvenle gönderilebilir (aksi halde test arada bir 'form kapanmadı' der).
    await waitFor(() => win.document.activeElement?.getAttribute('name') === 'name', 'form odağı almadı');
    win.document.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await waitFor(() => !root.querySelector('[data-testid="inventory-form"]'), 'form kapanmadı');

    root.querySelector('.nav-item[aria-label="Günüm"]').click();
    await waitFor(() => !root.querySelector('[data-testid="inventory-view"]'), 'Günüm sekmesine geçilmedi');
    await openPalette();
    root.querySelector('[data-command-id="action-inventory-go"]').click();
    await waitFor(() => root.querySelector('[data-testid="inventory-view"]'), "palet \"Envanter'e git\" çalışmadı");
    assert.equal(root.querySelector('[data-testid="inventory-form"]'), null, 'git komutu form açmamalı');

    assert.deepEqual(session.fetchCalls, [], 'önizleme envanterinde ağ çağrısı yapılmamalı');
    assert.deepEqual(session.errors, [], `konsola hata yazıldı:\n${session.errors.join('\n')}`);
  } finally {
    await session.cleanup();
  }
});
