import test from 'node:test';
import assert from 'node:assert/strict';
import { foldTr, matchesQuery } from '../src/lib/search.ts';

const note = (over = {}) => ({ title: '', text: '', tags: [], bom: [], links: [], media: [], ...over });

test('foldTr Türkçe harfleri ve büyük/küçük harfi sadeleştirir', () => {
  assert.equal(foldTr('İŞLEMCİ'), 'islemci');
  assert.equal(foldTr('Işık Çağrı Öğün Üzüm'), 'isik cagri ogun uzum');
  assert.equal(foldTr('i̇'), 'i'); // birleşik noktalı i
  assert.equal(foldTr('  Güç \n  Şema  '), 'guc sema');
});

test('Aksansız sorgular Türkçe başlıkları bulur', () => {
  assert.ok(matchesQuery(note({ title: 'İşlemci' }), 'islemci'));
  assert.ok(matchesQuery(note({ title: 'Güç' }), 'guc'));
  assert.ok(matchesQuery(note({ title: 'Çizim' }), 'cizim'));
  assert.ok(matchesQuery(note({ title: 'Şema' }), 'sema'));
  assert.ok(matchesQuery(note({ title: 'İşlemci' }), 'İŞLEMCİ'));
});

test('Uzunluğu ≥4 olan kelimede tek harf hatasına izin verilir', () => {
  assert.ok(matchesQuery(note({ title: 'Şema' }), 'seme')); // yerine koyma
  assert.ok(matchesQuery(note({ title: 'Şema çizimi' }), 'semaa')); // fazladan harf
  assert.ok(matchesQuery(note({ title: 'Çizim' }), 'cizm')); // eksik harf
});

test('Levenshtein kuralı sınırlarını korur', () => {
  assert.equal(matchesQuery(note({ title: 'Şema' }), 'smea'), false); // 2 düzenleme
  assert.equal(matchesQuery(note({ title: 'Şema' }), 'sxxa'), false);
  assert.equal(matchesQuery(note({ title: 'Güç' }), 'gus'), false); // <4 harf: tam eşleşme gerekir
  assert.ok(matchesQuery(note({ title: 'Şemalar' }), 'seme')); // aynı uzunlukta önek
});

test('Tüm kelimeler tüm alanların birleşiminde geçmeli', () => {
  const n = note({
    title: 'Motor sürücü',
    text: 'PWM ile hız kontrolü',
    tags: ['güç'],
    bom: [{ part: 'L298N', note: 'köprü' }],
    links: [{ label: 'Datasheet' }],
    media: [{ transcript: 'ses kaydı', summary: ['Özet maddesi'] }],
  });
  assert.ok(matchesQuery(n, 'motor guc'));
  assert.ok(matchesQuery(n, 'l298n kopru'));
  assert.ok(matchesQuery(n, 'datasheet ozet'));
  assert.ok(matchesQuery(n, 'ses kaydi'));
  assert.equal(matchesQuery(n, 'motor lehim'), false);
});

test('Boş sorgu her notla eşleşir', () => {
  assert.ok(matchesQuery(note(), ''));
  assert.ok(matchesQuery(note({ title: 'x' }), '   '));
});
