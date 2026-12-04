import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';
import { demoNotes, demoProjectSpaces, DEMO_PROJECT_SPACE_ID } from '../src/lib/demo.ts';
import { noteSchema } from '../src/lib/notes.ts';
import { createEmptyNote } from '../src/lib/notes-api.ts';
import {
  NOTE_TEMPLATES,
  applyNoteTemplate,
  createNoteFromTemplate,
  isNoteContentEmpty,
} from '../src/lib/note-templates.ts';
import {
  docToMarkdown,
  noteMarkdownFilename,
  noteToMarkdown,
  slugifyTitle,
} from '../src/lib/note-export.ts';
import * as noteDetail from '../src/notes/detail.ts';

const require = createRequire(import.meta.url);

function loadComponent(relPath, mocks = {}) {
  const compiled = ts.transpileModule(readFileSync(new URL(relPath, import.meta.url), 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };
  const customRequire = (name) => {
    if (Object.hasOwn(mocks, name)) return mocks[name];
    if (name.endsWith('.css')) return {};
    return require(name);
  };
  new Function('require', 'module', 'exports', compiled.outputText)(
    customRequire,
    mod,
    mod.exports,
  );
  return mod.exports;
}

const { default: NoteDocView } = loadComponent('../src/notes/NoteDocView.tsx', {
  './detail': noteDetail,
});

const spaces = demoProjectSpaces();

test('§4.5 Normal not boş açılır; Proje Fikri şablonu başlıkları, stage=idea ve 5 BOM kalemi üretir', () => {
  const blank = createEmptyNote({ id: 'blank-1', now: 1_700_000_000_000 });
  assert.equal(blank.kind, 'note');
  assert.equal(blank.stage, null);
  assert.equal(blank.text, '');
  assert.deepEqual(blank.bom, []);
  assert.equal(isNoteContentEmpty(blank), true);

  assert.deepEqual(
    NOTE_TEMPLATES.map((t) => t.id),
    ['project-idea', 'course-lab'],
  );

  let seq = 0;
  const idea = createNoteFromTemplate('project-idea', {
    id: 'idea-tpl-1',
    now: 1_700_000_000_000,
    createId: () => `id-${++seq}`,
  });

  assert.equal(noteSchema.safeParse(idea).success, true);
  assert.equal(idea.kind, 'idea');
  assert.equal(idea.stage, 'idea');
  assert.equal(idea.bom.length, 5);
  assert.deepEqual(
    idea.bom.map((item) => [item.id, item.part, item.qty, item.done, item.note]),
    [
      ['bom-id-1', 'Malzeme 1', 1, false, ''],
      ['bom-id-2', 'Malzeme 2', 1, false, ''],
      ['bom-id-3', 'Malzeme 3', 1, false, ''],
      ['bom-id-4', 'Malzeme 4', 1, false, ''],
      ['bom-id-5', 'Malzeme 5', 1, false, ''],
    ],
  );

  const md = docToMarkdown(idea.doc);
  for (const heading of [
    '## Amaç',
    '## MCU/Platform',
    '## Güç',
    '## Malzeme',
    '## Datasheet/GitHub linkleri',
    '## Riskler',
  ]) {
    assert.ok(md.includes(heading), `Proje Fikri şablonunda başlık eksik: ${heading}`);
  }
});

test('§4.5 Ders / Lab Notu şablonu başlıkları, görev listesini ve aktif ders alanını otomatik atar', () => {
  const lab = createNoteFromTemplate('course-lab', {
    id: 'lab-tpl-1',
    activeCourseId: 'ss',
    now: 1_700_000_000_000,
  });

  assert.equal(noteSchema.safeParse(lab).success, true);
  assert.equal(lab.kind, 'lab');
  assert.equal(lab.stage, null);
  assert.deepEqual(lab.space, { type: 'course', id: 'ss' });
  assert.equal(lab.inbox, false);

  const md = docToMarkdown(lab.doc);
  for (const heading of ['## Hafta/Konu', '## Özet', '## Formüller', '## Ödevler']) {
    assert.ok(md.includes(heading), `Ders/Lab şablonunda başlık eksik: ${heading}`);
  }
  assert.match(md, /- \[ \] Ödev \/ lab görevi 1/);
  assert.match(md, /- \[ \] Ödev \/ lab görevi 2/);

  // Geçersiz ders kimliği şemayı bozmaz, gelen kutusu korunur.
  const noCourse = createNoteFromTemplate('course-lab', {
    id: 'lab-tpl-2',
    activeCourseId: 'bilinmeyen-ders',
    now: 1_700_000_000_000,
  });
  assert.equal(noteSchema.safeParse(noCourse).success, true);
  assert.equal(noCourse.space, null);
  assert.equal(noCourse.inbox, true);
});

test('§4.5 Şablon mevcut içeriğin üzerine yazmaz; boş değilse sona ekler ve BOM sınırını korur', () => {
  const existing = {
    ...createEmptyNote({ id: 'existing-1', now: 1_700_000_000_000 }),
    title: 'Mevcut not başlığı',
    tags: ['güç'],
    doc: {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Önceki kullanıcı notu.' }] },
      ],
    },
    text: 'Önceki kullanıcı notu.',
    bom: [{ id: 'bom-old', part: 'Mevcut direnç', qty: 4, done: true, note: '10k' }],
  };

  let seq = 0;
  const appendedIdea = applyNoteTemplate(existing, 'project-idea', {
    createId: () => `new-${++seq}`,
  });
  assert.equal(noteSchema.safeParse(appendedIdea).success, true);
  assert.equal(appendedIdea.title, 'Mevcut not başlığı');
  assert.deepEqual(appendedIdea.tags, ['güç']);
  assert.equal(appendedIdea.bom.length, 6);
  assert.equal(appendedIdea.bom[0].part, 'Mevcut direnç');
  assert.equal(appendedIdea.bom[1].part, 'Malzeme 2');

  const ideaMd = docToMarkdown(appendedIdea.doc);
  assert.ok(
    ideaMd.indexOf('Önceki kullanıcı notu.') < ideaMd.indexOf('## Amaç'),
    'Şablon mevcut içeriğin sonuna eklenmeli',
  );

  // doc boş olsa bile text doluysa metin korunur ve şablon sona eklenir.
  const textOnly = {
    ...createEmptyNote({ id: 'text-only', now: 1_700_000_000_000 }),
    doc: { type: 'doc', content: [{ type: 'paragraph' }] },
    text: 'Düz metin satırı',
  };
  const appendedLab = applyNoteTemplate(textOnly, 'course-lab', { activeCourseId: 'de' });
  assert.equal(noteSchema.safeParse(appendedLab).success, true);
  assert.deepEqual(appendedLab.space, { type: 'course', id: 'de' });
  assert.equal(appendedLab.inbox, false);
  const labMd = docToMarkdown(appendedLab.doc);
  assert.ok(labMd.startsWith('Düz metin satırı\n\n## Hafta/Konu'));

  // Mevcut 198 BOM satırında 200 sınırı aşılmaz (yalnızca 2 eklenir).
  const nearLimit = {
    ...createEmptyNote({ id: 'bom-limit', now: 1_700_000_000_000 }),
    bom: Array.from({ length: 198 }, (_, i) => ({
      id: `b-${i}`,
      part: `Parça ${i + 1}`,
      qty: 1,
      done: false,
      note: '',
    })),
  };
  const capped = applyNoteTemplate(nearLimit, 'project-idea', {
    createId: () => `cap-${++seq}`,
  });
  assert.equal(capped.bom.length, 200);
  assert.equal(noteSchema.safeParse(capped).success, true);
});

test('§4.6 noteToMarkdown başlık, ön bilgi, zengin gövde, BOM tablosu, linkler ve transkript üretir', () => {
  const richNote = {
    id: 'export-rich-1',
    version: 3,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_500_000,
    kind: 'idea',
    title: 'ESP32 Güç Ölçüm Ünitesi',
    doc: {
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Amaç' }] },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'INA219 ile ' },
            { type: 'text', text: 'gerilim', marks: [{ type: 'bold' }] },
            { type: 'text', text: ' ve ' },
            { type: 'text', text: 'akım', marks: [{ type: 'italic' }] },
            { type: 'text', text: ' okuması (' },
            { type: 'text', text: 'I2C `0x40`', marks: [{ type: 'code' }] },
            { type: 'text', text: ').' },
          ],
        },
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: '3.3V lojik' }] }],
            },
            {
              type: 'listItem',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Şönt direnç 0.1 ohm' }] }],
            },
          ],
        },
        {
          type: 'orderedList',
          attrs: { start: 2 },
          content: [
            {
              type: 'listItem',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'İkinci adım' }] }],
            },
            {
              type: 'listItem',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Üçüncü adım' }] }],
            },
          ],
        },
        {
          type: 'taskList',
          content: [
            {
              type: 'taskItem',
              attrs: { checked: true },
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'PCB taslağı bitti' }] }],
            },
            {
              type: 'taskItem',
              attrs: { checked: false },
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Kalibrasyon testi yap' }] }],
            },
          ],
        },
        {
          type: 'blockquote',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Maksimum 3.2A sınırını aşma.' }] }],
        },
        {
          type: 'codeBlock',
          attrs: { language: 'cpp' },
          content: [{ type: 'text', text: '#include <Wire.h>\nint readBus() { return 42; }' }],
        },
        {
          type: 'codeBlock',
          attrs: { language: 'markdown' },
          content: [{ type: 'text', text: '```c\nint x = 1;\n```' }],
        },
      ],
    },
    text: 'Yedek düz metin',
    space: { type: 'project', id: DEMO_PROJECT_SPACE_ID },
    inbox: false,
    tags: ['esp32', 'güç', 'ölçüm'],
    stage: 'prototype',
    priority: 'high',
    pinned: true,
    archived: false,
    bom: [
      { id: 'b1', part: 'INA219 | SOT23', qty: 2, done: true, note: 'I2C modül\nyedek' },
      { id: 'b2', part: 'ESP32-S3', qty: 1, done: false, note: '' },
    ],
    links: [
      {
        id: 'l1',
        label: 'INA219 [TI] Datasheet',
        url: 'https://www.ti.com/lit/ds/symlink/ina219.pdf',
        kind: 'datasheet',
      },
      {
        id: 'l2',
        label: '',
        url: 'https://github.com/adafruit/Adafruit_INA219',
        kind: 'github',
      },
    ],
    media: [
      {
        id: 'media-audio-1',
        kind: 'audio',
        mime: 'audio/webm',
        bytes: 12000,
        name: 'Lab ölçüm kaydı.webm',
        createdAt: 1_700_000_200_000,
        summary: ['Şönt ısınması 45C altında kaldı', 'Örnekleme süresi 10 ms yeterli'],
        transcript: 'Yük altında 1.8 amper çekildiğinde gerilim düşümü kararlı görünüyor.',
      },
      {
        id: 'media-img-1',
        kind: 'image',
        mime: 'image/jpeg',
        bytes: 4000,
        name: 'devre.jpg',
        createdAt: 1_700_000_300_000,
      },
    ],
    drawing: null,
  };

  assert.equal(noteSchema.safeParse(richNote).success, true);

  const md = noteToMarkdown(richNote, { projectSpaces: spaces });

  // Başlık ve ön bilgi
  assert.ok(md.startsWith('# ESP32 Güç Ölçüm Ünitesi\n\n'));
  assert.match(md, /- \*\*Tür:\*\* Proje Fikri/);
  assert.match(md, /- \*\*Alan:\*\* Akıllı Sera \(SERA\)/);
  assert.match(md, /- \*\*Aşama:\*\* Prototip/);
  assert.match(md, /- \*\*Öncelik:\*\* Yüksek/);
  assert.match(md, /- \*\*Etiketler:\*\* #esp32, #güç, #ölçüm/);

  // Gövde: başlık, vurgular, listeler, görev kutuları, alıntı, kod blokları
  assert.match(md, /## Amaç/);
  assert.match(md, /INA219 ile \*\*gerilim\*\* ve \*akım\* okuması \(`` I2C `0x40` ``\)\./);
  assert.match(md, /- 3\.3V lojik\n- Şönt direnç 0\.1 ohm/);
  assert.match(md, /2\. İkinci adım\n3\. Üçüncü adım/);
  assert.match(md, /- \[x\] PCB taslağı bitti\n- \[ \] Kalibrasyon testi yap/);
  assert.match(md, /> Maksimum 3\.2A sınırını aşma\./);
  assert.match(md, /```cpp\n#include <Wire\.h>\nint readBus\(\) \{ return 42; \}\n```/);
  assert.match(md, /````markdown\n```c\nint x = 1;\n```\n````/);

  // BOM tablosu (| kaçışlı, satır sonu tek satıra indirilmiş)
  assert.match(md, /## Malzeme Listesi \(BOM\)/);
  assert.match(md, /\| Durum \| Parça \| Adet \| Not \|/);
  assert.match(md, /\| \[x\] \| INA219 \\\| SOT23 \| 2 \| I2C modül yedek \|/);
  assert.match(md, /\| \[ \] \| ESP32-S3 \| 1 \| — \|/);

  // Linkler
  assert.match(md, /## Bağlantılar/);
  assert.match(md, /- \[INA219 \\\[TI\\\] Datasheet\]\(https:\/\/www\.ti\.com\/lit\/ds\/symlink\/ina219\.pdf\) \(Datasheet\)/);
  assert.match(md, /- \[https:\/\/github\.com\/adafruit\/Adafruit_INA219\]\(https:\/\/github\.com\/adafruit\/Adafruit_INA219\) \(GitHub\)/);

  // Transkript (yalnızca transkript/özet olan ses kaydı yer alır, görsel eklenmez)
  assert.match(md, /## Sesli Not Transkriptleri/);
  assert.match(md, /### Lab ölçüm kaydı\.webm/);
  assert.match(md, /\*\*Özet:\*\*\n- Şönt ısınması 45C altında kaldı\n- Örnekleme süresi 10 ms yeterli/);
  assert.match(md, /Yük altında 1\.8 amper çekildiğinde gerilim düşümü kararlı görünüyor\./);
  assert.doesNotMatch(md, /devre\.jpg/);
});

test('§4.6 noteToMarkdown tek argümanla, demo notlarıyla ve boş doc/text fallback ile çalışır', () => {
  const demo = demoNotes(1_700_000_000_000);
  const lab = demo.find((n) => n.id === 'demo-note-ss-lab');
  assert.ok(lab);
  const labMd = noteToMarkdown(lab);
  assert.match(labMd, /# Lab 4: FFT ve Pencereleme Etkileri/);
  assert.match(labMd, /- \*\*Alan:\*\* Signals and Systems \(EE 204\)/);
  assert.match(labMd, /```matlab\nfs = 1000;/);
  assert.match(labMd, /- \[x\] Dikdörtgen ve Hann spektrum grafiklerini karşılaştır/);
  assert.match(labMd, /- \[ \] Örnek sayısı N=256 ve N=1024 farkını özetle/);

  const fallbackNote = {
    ...createEmptyNote({ id: 'fallback-1', now: 1_700_000_000_000 }),
    title: '',
    doc: null,
    text: 'Yalnızca düz metin içeriği',
    archived: true,
  };
  const fallbackMd = noteToMarkdown(fallbackNote);
  assert.match(fallbackMd, /^# Başlıksız not\n/);
  assert.match(fallbackMd, /- \*\*Alan:\*\* Gelen Kutusu/);
  assert.match(fallbackMd, /- \*\*Durum:\*\* Arşivde/);
  assert.match(fallbackMd, /Yalnızca düz metin içeriği/);
});

test('§4.6 dosya adı ritim-not-<başlık-slug>.md biçiminde ve Türkçe uyumludur', () => {
  assert.equal(slugifyTitle('ESP32 Sera Sulama Prototipi'), 'esp32-sera-sulama-prototipi');
  assert.equal(
    noteMarkdownFilename('Güç Kaynağı: Ölçüm & Şema (5V)'),
    'ritim-not-guc-kaynagi-olcum-sema-5v.md',
  );
  assert.equal(
    noteMarkdownFilename({ title: 'İŞLEMCİ Çizim — Lab 4!' }),
    'ritim-not-islemci-cizim-lab-4.md',
  );
  assert.equal(noteMarkdownFilename(''), 'ritim-not-basliksiz.md');
  assert.equal(noteMarkdownFilename('*** ??? ***'), 'ritim-not-basliksiz.md');
  assert.ok(noteMarkdownFilename('a'.repeat(120)).length <= 'ritim-not-'.length + 60 + '.md'.length);
});

test('§4.6 @media print stili gezinme/düğme/hızlı notu gizler, açık zemin-siyah metin ve kırılabilir kod bloğu tanımlar', () => {
  const printCss = readFileSync(new URL('../src/print.css', import.meta.url), 'utf8');
  assert.match(printCss, /@media\s+print/);
  assert.match(printCss, /\.sidebar/);
  assert.match(printCss, /\.topbar/);
  assert.match(printCss, /\.quick-fab-wrap/);
  assert.match(printCss, /\.notes-detail-actions/);
  assert.match(printCss, /background:\s*white\s*!important/);
  assert.match(printCss, /color:\s*black\s*!important/);
  assert.match(printCss, /white-space:\s*pre-wrap\s*!important/);
  assert.match(printCss, /break-inside:\s*auto\s*!important/);
  assert.doesNotMatch(printCss, /#[0-9a-fA-F]{3,8}\b/, 'print.css sabit hex renk içermemeli');

  const notesCss = readFileSync(new URL('../src/notes.css', import.meta.url), 'utf8');
  assert.doesNotMatch(notesCss, /#[0-9a-fA-F]{3,8}\b/, 'notes.css sabit hex renk içermemeli');
});

test('NoteDocView başlık, görev kutusu, kod bloğu ve XSS kaçışını güvenli render eder', () => {
  const doc = {
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Test <script>alert(1)</script>' }] },
      {
        type: 'taskList',
        content: [
          {
            type: 'taskItem',
            attrs: { checked: true },
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Bitti' }] }],
          },
          {
            type: 'taskItem',
            attrs: { checked: false },
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Bekliyor' }] }],
          },
        ],
      },
      {
        type: 'codeBlock',
        attrs: { language: 'python' },
        content: [{ type: 'text', text: 'print("merhaba")' }],
      },
    ],
  };

  const html = renderToStaticMarkup(
    createElement(NoteDocView, { doc, text: '', emptyLabel: 'Boş' }),
  );
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /type="checkbox"/);
  assert.match(html, /checked=""/);
  assert.match(html, /<pre class="note-doc-code"><code>print\(&quot;merhaba&quot;\)<\/code><\/pre>/);
  assert.match(html, />python<\/span>/);
});
