import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadComponent } from './helpers/load-tsx.mjs';

const { default: PopupMenu } = loadComponent('../src/notes/PopupMenu.tsx', import.meta.url);
const { default: CollapsibleSection } = loadComponent('../src/notes/CollapsibleSection.tsx', import.meta.url);

test('§9.1 PopupMenu kapalıyken yalnızca erişilebilir düğmeyi render eder', () => {
  const html = renderToStaticMarkup(
    createElement(PopupMenu, {
      label: 'Not işlemleri',
      trigger: 'Aç',
      items: [{ id: 'x', label: 'Öğe', onSelect: () => {} }],
    }),
  );
  assert.match(html, /aria-label="Not işlemleri"/);
  assert.match(html, /aria-haspopup="menu"/);
  assert.match(html, /aria-expanded="false"/);
  assert.doesNotMatch(html, /role="menu"/);
  assert.doesNotMatch(html, /role="menuitem"/);
});

test('§9.1 CollapsibleSection yerel <details> ile açık gelir ve sayıyı gösterir', () => {
  const html = renderToStaticMarkup(
    createElement(CollapsibleSection, { title: 'Ekler', count: 2, testId: 'sec' }, 'içerik'),
  );
  assert.match(html, /<details class="note-section" open="" data-testid="sec">/);
  assert.match(html, /<summary class="note-section-summary">/);
  assert.match(html, /Ekler/);
  assert.match(html, /notes-count">2</);
  assert.match(html, /içerik/);
});

