import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { extractRecentBooks } from '../src/lib/reading.ts';
import { blankDay } from '../src/lib/model.ts';
import { loadComponent } from './helpers/load-tsx.mjs';

const { default: ReadingForm } = loadComponent('../src/components/ReadingForm.tsx', import.meta.url);

test('extractRecentBooks: son okunan kitabı tarihe göre bulur, tekrarsız ve en yenisi başta sıralar', () => {
  assert.deepEqual(extractRecentBooks({}), { lastBook: '', books: [] });

  const days = {
    '2026-12-01': { ...blankDay(), pages: 12, book: '  Dune  ' },
    '2026-12-05': { ...blankDay(), pages: 20, book: 'Sefiller' },
    '2026-12-10': { ...blankDay(), pages: 15, book: 'dune' },
    '2026-12-12': { ...blankDay(), pages: 8, book: '   ' },
    '2026-12-18': { ...blankDay(), pages: 30, book: 'Atomik Alışkanlıklar' },
  };
  const snapshot = structuredClone(days);

  const upToMid = extractRecentBooks(days, '2026-12-12');
  assert.equal(upToMid.lastBook, 'dune');
  assert.deepEqual(upToMid.books, ['Atomik Alışkanlıklar', 'dune', 'Sefiller']);

  const upToFuture = extractRecentBooks(days, '2026-12-20');
  assert.equal(upToFuture.lastBook, 'Atomik Alışkanlıklar');

  // If referenceDate precedes every entry, still falls back to most recent book overall.
  const beforeAll = extractRecentBooks(days, '2026-11-01');
  assert.equal(beforeAll.lastBook, 'Atomik Alışkanlıklar');

  // Existing data must not be mutated.
  assert.deepEqual(days, snapshot);
});

test('ReadingForm: yeni okuma kaydında son kitabı ön doldurur, önceki kitapları listeler ve mevcut kaydı korur', () => {
  const newLogHtml = renderToStaticMarkup(
    createElement(ReadingForm, {
      day: blankDay(),
      books: ['Atomik Alışkanlıklar', 'Dune'],
      lastBook: 'Atomik Alışkanlıklar',
      saving: false,
      submit: () => {},
      clearReading: () => {},
    }),
  );
  assert.match(newLogHtml, /name="book"[^>]*value="Atomik Alışkanlıklar"/);
  assert.match(newLogHtml, /<datalist id="reading-books-list">/);
  assert.match(newLogHtml, /class="reading-book-chip"[^>]*aria-pressed="true"[^>]*>Atomik Alışkanlıklar</);
  assert.match(newLogHtml, /class="reading-book-chip"[^>]*aria-pressed="false"[^>]*>Dune</);
  assert.doesNotMatch(newLogHtml, /class="reading-book-select"/);

  // Editing an existing entry with its own book preserves that book instead of overwriting with lastBook.
  const existingHtml = renderToStaticMarkup(
    createElement(ReadingForm, {
      day: { ...blankDay(), pages: 24, book: 'Dune' },
      books: ['Atomik Alışkanlıklar', 'Dune'],
      lastBook: 'Atomik Alışkanlıklar',
      saving: false,
      submit: () => {},
      clearReading: () => {},
    }),
  );
  assert.match(existingHtml, /name="book"[^>]*value="Dune"/);

  // Existing page-only entry (pages !== null, book === '') keeps book empty.
  const booklessHtml = renderToStaticMarkup(
    createElement(ReadingForm, {
      day: { ...blankDay(), pages: 10, book: '' },
      books: ['Atomik Alışkanlıklar'],
      lastBook: 'Atomik Alışkanlıklar',
      saving: false,
      submit: () => {},
      clearReading: () => {},
    }),
  );
  assert.match(booklessHtml, /name="book"[^>]*value=""/);

  // More than 6 books renders the overflow dropdown select as well.
  const manyBooks = ['Kitap 1', 'Kitap 2', 'Kitap 3', 'Kitap 4', 'Kitap 5', 'Kitap 6', 'Kitap 7'];
  const overflowHtml = renderToStaticMarkup(
    createElement(ReadingForm, {
      day: blankDay(),
      books: manyBooks,
      lastBook: 'Kitap 1',
      saving: false,
      submit: () => {},
      clearReading: () => {},
    }),
  );
  assert.match(overflowHtml, /class="reading-book-select"/);
  assert.match(overflowHtml, /<option value="Kitap 7">Kitap 7<\/option>/);
});
