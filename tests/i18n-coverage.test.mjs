import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { localizeText } from '../src/i18n/index.ts';
import { LIB_TEXT_EN } from '../src/i18n/lib-text.ts';
import { drawingNoteFields } from '../src/notes/drawing.ts';

// Ekranda gösterilen hata/doğrulama metinleri bu dosyalardan gelir; her Türkçe cümlenin İngilizcesi olmalı.
const LIB_FILES = [
  'lib/model.ts', 'lib/goals.ts', 'lib/timeline.ts', 'lib/learnings.ts', 'lib/plan-actions.ts', 'lib/media.ts',
  'notes/detail.ts', 'lib/inventory.ts', 'lib/project-spaces.ts', 'lib/notes-api.ts', 'lib/inventory-api.ts',
  'lib/import-backup.ts', 'lib/notes.ts', 'lib/projects.ts', 'lib/inventory-offline.ts', 'lib/sync.ts',
  'lib/export-backup.ts', 'lib/legacy-progress.ts', 'lib/import-chunks.ts', 'lib/patch.ts', 'lib/link-page.ts',
];
// Kullanıcı verisi / içerik (ders notları, varsayılan faaliyet adları, gün kısaltmaları) — çeviri sözlüğünün işi değil.
const CONTENT = /^(Syllabus|Vize ·|Sosyalleşme$|Kişisel proje$|Diğer$|Çrş$|Sensör$|Transistör|Direnç$|Kondansatör$|Modül$|Kablo|Adaçayı$|Gök$|Çivit$|Gül$|Tarçın$)/;

function turkishMessages(file) {
  const text = readFileSync(new URL('../src/' + file, import.meta.url), 'utf8');
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const out = [];
  const visit = (node) => {
    let value = null;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) value = node.text;
    else if (ts.isTemplateExpression(node)) value = node.head.text + node.templateSpans.map((s, i) => `{${i}}` + s.literal.text).join('');
    if (value && /[çğıöşüÇĞİÖŞÜ]/.test(value) && /[.!?]$/.test(value.trim())) out.push(value);
    if (!ts.isTemplateExpression(node)) ts.forEachChild(node, visit);
  };
  visit(sf);
  return out.filter((v) => !CONTENT.test(v));
}

test('src/lib hata metinlerinin hepsi İngilizce sözlükte (lib-text.ts) karşılığa sahip', () => {
  const missing = [];
  for (const file of LIB_FILES) {
    for (const message of turkishMessages(file)) {
      // "{0} Dosya boyutu…" gibi bileşiklerde baştaki parça bir yedek cümledir (ör. "Dosya yüklenemedi.").
      const sample = message.replace(/^\{\d\} /, 'Dosya yüklenemedi. ').replace(/\{\d\}/g, '7');
      if (localizeText('en', sample) === sample) missing.push(`${file}: ${message}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('localizeText: tam eşleşme, sayı yer tutucusu, bileşik cümle; Türkçede ve bilinmeyende dokunmaz', () => {
  assert.equal(localizeText('en', 'Parça adı boş olamaz.'), 'The part name cannot be empty.');
  assert.equal(localizeText('en', 'Görsel en fazla 10 MB olabilir.'), 'An image can be at most 10 MB.');
  assert.equal(
    localizeText('en', 'Dosya yüklenemedi. Dosya boyutu sınırı aşıyor.'),
    'The file could not be uploaded. The file exceeds the size limit.',
  );
  assert.equal(localizeText('tr', 'Parça adı boş olamaz.'), 'Parça adı boş olamaz.');
  assert.equal(localizeText('en', 'Already English.'), 'Already English.');
  assert.ok(Object.values(LIB_TEXT_EN).every((v) => !/[çğıöşüÇĞİÖŞÜ]/.test(v)), 'İngilizce karşılıkta Türkçe harf olmamalı');
});

test('Bileşenlere taşınan formlarda sabit Türkçe metin kalmadı', () => {
  const files = ['components/EntryForm.tsx', 'SleepFields.tsx', 'components/LearningsCard.tsx', 'components/GoalsForm.tsx', 'components/PlanBacklog.tsx', 'components/PlanResults.tsx'];
  const found = [];
  for (const file of files) {
    const text = readFileSync(new URL('../src/' + file, import.meta.url), 'utf8');
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const visit = (node) => {
      let value = null;
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) value = node.text;
      else if (ts.isJsxText(node)) value = node.text.trim();
      else if (ts.isTemplateExpression(node)) value = node.head.text + node.templateSpans.map((s) => s.literal.text).join('');
      if (value && /[çğıöşüÇĞİÖŞÜ]/.test(value)) found.push(`${file}: ${value.slice(0, 60)}`);
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  assert.deepEqual(found, []);
});

test('ASCII Türkçe hata mesajları da lib-text.ts sözlüğünde yer alır ve bileşenler yerelleştirme kullanır', () => {
  const asciiErrors = [
    'Not kaydedilemedi.',
    'Not silinemedi.',
    'Notu kontrol et.',
    'Ek silinemedi.',
    'Bu etiket zaten ekli.',
    'Bir etiket en fazla 40 karakter olabilir.',
    'Bir notta en fazla 30 etiket olabilir.',
    'Malzeme notu en fazla 200 karakter olabilir.',
    'Malzeme bilgisini kontrol et.',
    'Yedekte tekrar eden oturum kimlikleri var.',
    'Eski oturum kimlikleri tekrarlanamaz.',
    'Ara tarihlerini kontrol et.',
    'Bilinmeyen ders.',
    'Etiketler tekrar edemez.',
    'Proje kimlikleri tekrarlanamaz.',
  ];
  for (const msg of asciiErrors) {
    assert.notEqual(localizeText('en', msg), msg, `İngilizce çeviri eksik: ${msg}`);
  }

  // drawingNoteFields yerel ayar ve ön ek alabilmeli (EN arayüzde "Çizim · ..." kalmamalı).
  const enDraw = drawingNoteFields('<svg></svg>', Date.UTC(2026, 11, 6, 12, 0), 'en-US', 'Drawing');
  assert.match(enDraw.title, /^Drawing · /);
  assert.ok(!/[çğıöşüÇĞİÖŞÜ]/.test(enDraw.title), `EN çizim başlığı Türkçe harf içermemeli: ${enDraw.title}`);

  // Ekranda lib hatalarını basan bileşenler LocalText / useLocalizeText kullanmalı.
  const audioSrc = readFileSync(new URL('../src/notes/NoteAudioSection.tsx', import.meta.url), 'utf8');
  assert.match(audioSrc, /<LocalText\s+text=\{itemFeedback\.message\}/, 'NoteAudioSection hata mesajını LocalText ile sarmalı');
  assert.ok(!audioSrc.includes("lang: 'tr'"), 'NoteAudioSection sabit lang: tr geçirmemeli');

  const editorSrc = readFileSync(new URL('../src/notes/NoteEditor.tsx', import.meta.url), 'utf8');
  assert.match(editorSrc, /useLocalizeText/, 'NoteEditor hata metnini yerelleştirmeli');

  const attSrc = readFileSync(new URL('../src/notes/NoteAttachments.tsx', import.meta.url), 'utf8');
  assert.match(attSrc, /useLocalizeText/, 'NoteAttachments dosya adı ön ekinden önce hatayı yerelleştirmeli');

  const impSrc = readFileSync(new URL('../src/ImportControl.tsx', import.meta.url), 'utf8');
  assert.match(impSrc, /useLocalizeText/, 'ImportControl hata mesajını yerelleştirmeli');

  const setSrc = readFileSync(new URL('../src/components/SettingsView.tsx', import.meta.url), 'utf8');
  assert.match(setSrc, /<LocalText\s+text=\{syncError\}/, 'SettingsView syncError metnini LocalText ile sarmalı');

  const mainSrc = readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8');
  assert.ok(!mainSrc.includes('QUICK_CAPTURE_LABELS['), 'main.tsx sabit Türkçe QUICK_CAPTURE_LABELS yerine t() kullanmalı');
});
