import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createEmptyNote } from '../src/lib/notes-api.ts';
import { createNoteFromTemplate } from '../src/lib/note-templates.ts';
import { noteText } from '../src/lib/notes.ts';
import { noteDisplayTitle, notePreview } from '../src/notes/preview.ts';
import { loadComponent } from './helpers/load-tsx.mjs';

const heading = (level, text) => ({
  type: 'heading',
  attrs: { level },
  content: [{ type: 'text', text }],
});

const paragraph = (text) => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
});

const buildDoc = (...content) => ({ type: 'doc', content });

function makeNote(overrides = {}) {
  const base = createEmptyNote({ id: 'n-preview', now: 1_700_000_000_000 });
  const doc = overrides.doc ?? base.doc;
  const text = overrides.text !== undefined ? overrides.text : noteText(doc);
  return { ...base, ...overrides, doc, text };
}

test('§9.1 noteDisplayTitle açık başlığı kullanır, yoksa metnin ilk satırına düşer', () => {
  assert.equal(
    noteDisplayTitle(
      makeNote({ title: '  ESP32 Sera Sulama  ', doc: buildDoc(paragraph('Gövde satırı')) }),
    ),
    'ESP32 Sera Sulama',
  );

  assert.equal(
    noteDisplayTitle(
      makeNote({
        title: '',
        doc: buildDoc(paragraph('İlk satır başlık olur'), paragraph('İkinci satır önizleme')),
      }),
    ),
    'İlk satır başlık olur',
  );

  assert.equal(
    noteDisplayTitle(
      makeNote({
        title: '   ',
        doc: null,
        text: '## Markdown İlk Satır\nGövde metni',
      }),
    ),
    'Markdown İlk Satır',
  );

  assert.equal(noteDisplayTitle(makeNote({ title: '', text: '' })), 'Başlıksız not');
});

test('§9.1 noteDisplayTitle ve notePreview boş şablon başlıklarını atlar', () => {
  const blankIdea = createNoteFromTemplate('project-idea', {
    id: 'idea-blank',
    now: 1_700_000_000_000,
    createId: () => '1',
  });
  assert.equal(noteDisplayTitle(blankIdea), 'Başlıksız not');
  assert.equal(notePreview(blankIdea), '');

  const filledIdea = makeNote({
    title: '',
    doc: buildDoc(
      heading(2, 'Amaç'),
      paragraph('Sera sulama zamanlayıcısı'),
      heading(2, 'MCU/Platform'),
      paragraph('ESP32-C3 kartı'),
      heading(2, 'Riskler'),
      { type: 'paragraph' },
    ),
  });
  assert.equal(noteDisplayTitle(filledIdea), 'Sera sulama zamanlayıcısı');
  assert.equal(notePreview(filledIdea), 'ESP32-C3 kartı');
});

test('§9.1 notePreview başlık düğümlerini ve Markdown başlık satırlarını atlar, gövdeyi tek satır verir', () => {
  const withHeadings = makeNote({
    title: 'Lab 4 Notları',
    doc: buildDoc(
      heading(1, 'Giriş'),
      heading(2, 'Hafta/Konu'),
      paragraph('Hann penceresi yan lobları bastırır.'),
      heading(2, 'Özet'),
      paragraph('Ana lob hafifçe genişler.'),
    ),
  });
  assert.equal(notePreview(withHeadings), 'Hann penceresi yan lobları bastırır. Ana lob hafifçe genişler.');

  const markdownPlain = makeNote({
    title: 'Düz metin not',
    doc: { type: 'doc', content: [{ type: 'paragraph' }] },
    text: '# Başlık\n## Amaç\nMCU/Platform:\nGerçek içerik satırı\nAmaç: nemi sabit tutmak',
  });
  assert.equal(notePreview(markdownPlain), 'Gerçek içerik satırı Amaç: nemi sabit tutmak');
});

test('§9.1 başlığı olmayan notta kart başlığı olarak kullanılan ilk satır önizlemede tekrar edilmez', () => {
  const untitled = makeNote({
    title: '',
    doc: buildDoc(
      paragraph('Hızlı fikir ilk satır'),
      paragraph('Ayrıntı ikinci satır'),
    ),
  });
  assert.equal(noteDisplayTitle(untitled), 'Hızlı fikir ilk satır');
  assert.equal(notePreview(untitled), 'Ayrıntı ikinci satır');

  const singleLine = makeNote({
    title: '',
    doc: buildDoc(paragraph('Tek satırlık not')),
  });
  assert.equal(noteDisplayTitle(singleLine), 'Tek satırlık not');
  assert.equal(notePreview(singleLine), '');
});

// --- NotesView bileşen işaretlemesi ---
const { default: NotesView } = loadComponent('../src/notes/NotesView.tsx', import.meta.url, {
  './NoteEditor': { default: () => null },
});

test('§9.1 NotesView ayrıntıda çerçevesiz başlık alanını ve listede türetilmiş başlık/önizlemeyi render eder', () => {
  const untitledNote = makeNote({
    id: 'n-untitled',
    title: '',
    inbox: true,
    doc: buildDoc(
      heading(2, 'Amaç'),
      paragraph('İlk gövde satırı kart başlığı'),
      heading(2, 'Riskler'),
      paragraph('İkinci gövde satırı önizleme'),
    ),
  });

  const html = renderToStaticMarkup(
    createElement(NotesView, {
      demo: true,
      projectSpaces: [],
      initialNotes: [untitledNote],
      initialSection: 'inbox',
    }),
  );

  assert.match(html, /data-testid="note-title-input"/);
  assert.match(html, /class="notes-detail-title notes-detail-title-input"/);
  assert.match(html, /aria-label="Not başlığı"/);
  assert.match(html, /maxLength="200"|maxlength="200"/);
  assert.match(html, /<strong class="note-card-title">İlk gövde satırı kart başlığı<\/strong>/);
  assert.match(html, /<p class="note-card-excerpt">İkinci gövde satırı önizleme<\/p>/);
  assert.doesNotMatch(html, /<p class="note-card-excerpt">[^<]*Amaç/);
  assert.doesNotMatch(html, /<p class="note-card-excerpt">[^<]*Riskler/);
});
