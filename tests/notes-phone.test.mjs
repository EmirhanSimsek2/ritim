import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { demoNotes, demoProjectSpaces, DEMO_PROJECT_SPACE_ID } from '../src/lib/demo.ts';
import { mountInDom } from './helpers/happy-dom-root.mjs';
import { loadComponent } from './helpers/load-tsx.mjs';

const loadView = (phone) =>
  loadComponent('../src/notes/NotesView.tsx', import.meta.url, {
    './NoteEditor': { default: () => null },
    '../lib/device': { usePhoneViewport: () => phone, useMediaQuery: () => false },
  }).default;
const PhoneView = loadView(true);
const props = {
  demo: true,
  projectSpaces: demoProjectSpaces(),
  initialNotes: demoNotes(1_700_000_000_000),
};

const get = (view, id) => view.host.querySelector(`[data-testid="${id}"]`);
const cards = (view) => view.host.querySelectorAll('.note-card').length;
const choosePriority = (view, value) =>
  view.act(async () => {
    const select = get(view, 'priority-filter');
    select.value = value;
    select.dispatchEvent(new view.win.Event('change', { bubbles: true }));
  });

test('phone notes: no space strip, search, then the space picker and a closed "Filtrele" button on one row', () => {
  const html = renderToStaticMarkup(createElement(PhoneView, props));
  assert.match(html, /class="notes-shell notes-phone"/);
  assert.match(html, /<input class="notes-detail-title [^>]*type="text"/, 'phones keep the one-line title input');
  assert.doesNotMatch(html, /data-testid="space-rail"/);
  const row = html.slice(html.indexOf('class="notes-filter-row"'), html.indexOf('class="notes-filter-panel"'));
  assert.ok(html.indexOf('type="search"') < html.indexOf('class="notes-filter-row"'));
  assert.match(row, /data-testid="space-filter-trigger"/);
  assert.match(row, /data-testid="notes-filter-toggle" aria-expanded="false"/);
  assert.doesNotMatch(row, /data-testid="priority-filter"/);
  const controls = /data-testid="notes-filter-toggle"[^>]*aria-controls="([^"]+)"/.exec(html)[1];
  assert.ok(html.includes(`<div id="${controls}" class="notes-filter-panel" data-testid="notes-filter-panel" hidden="">`));
  for (const section of ['all', 'inbox', 'archive', 'trash']) assert.match(html, new RegExp(`data-section="${section}"`));
});

test('wide notes: no space strip either, the space menu and the open priority filter on one row, no phone button', () => {
  const html = renderToStaticMarkup(createElement(loadView(false), props));
  assert.match(html, /class="notes-shell"/);
  assert.doesNotMatch(html, /data-testid="space-rail"|notes-rail/);
  assert.match(html, /<div class="notes-filter-row">[\s\S]*?data-testid="space-filter-trigger"[\s\S]*?data-testid="priority-filter"/);
  assert.doesNotMatch(html, /notes-filter-toggle|notes-filter-panel/);
});

test('phone notes: the button counts the priority filter, which can be removed without opening the panel', async () => {
  const view = await mountInDom(PhoneView, props);
  try {
    const all = cards(view);
    const toggle = get(view, 'notes-filter-toggle');
    assert.equal(toggle.textContent, 'Filtrele');
    assert.equal(toggle.getAttribute('aria-label'), null);
    await view.click(toggle);
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(get(view, 'notes-filter-panel').hasAttribute('hidden'), false);

    await choosePriority(view, 'high');
    assert.ok(cards(view) > 0 && cards(view) < all);
    assert.equal(toggle.textContent, 'Filtrele1');
    assert.equal(toggle.getAttribute('aria-label'), 'Filtrele, 1 etkin filtre');

    await view.click(toggle);
    assert.equal(get(view, 'notes-filter-panel').hasAttribute('hidden'), true);
    const pill = get(view, 'active-priority-filter');
    assert.equal(pill.textContent, 'Yüksek öncelik');
    assert.equal(pill.getAttribute('aria-label'), 'Öncelik filtresini kaldır: Yüksek öncelik');
    await view.click(pill);
    assert.equal(cards(view), all);
    assert.equal(get(view, 'active-priority-filter'), null);
    assert.equal(toggle.textContent, 'Filtrele');
    assert.equal(view.win.document.activeElement, toggle, 'focus stays in the filters');
  } finally {
    await view.cleanup();
  }
});

test('phone notes: the picker covers the strip (all, courses, projects with counts, manage) and the linked project sits in the panel', async () => {
  const view = await mountInDom(PhoneView, { ...props, onProjectSpaceAction: async () => true });
  try {
    const all = cards(view);
    const project = `project:${DEMO_PROJECT_SPACE_ID}`;
    const open = () => view.click(get(view, 'space-filter-trigger'));
    const option = (key) => view.host.querySelector(`[data-space-option="${key}"]`);
    await open();
    assert.ok(option('all') && option('course:ss'));
    assert.equal(option(project).querySelector('.notes-space-menu-count').textContent, '1');
    await view.click(option(project));
    assert.equal(cards(view), 1);
    assert.equal(get(view, 'notes-filter-toggle').textContent, 'Filtrele', 'the space is shown by the picker, not counted');
    assert.ok(get(view, 'notes-filter-panel').contains(get(view, 'notes-link-project')));

    await open();
    await view.click(option('all'));
    assert.equal(cards(view), all);
    assert.equal(get(view, 'notes-linked-project-row'), null);
    await open();
    await view.click(get(view, 'manage-spaces-btn'));
    assert.ok(get(view, 'project-spaces-dialog'));
  } finally {
    await view.cleanup();
  }
});

test('notes-phone.css: phone rules only, 44px targets, 16px fields, palette colours', () => {
  const css = readFileSync(new URL('../src/notes-phone.css', import.meta.url), 'utf8');
  assert.match(css, /\.notes-phone \.notes-filter-select \{[^}]*min-height: 44px; font-size: 16px/);
  assert.match(css, /\.notes-search-box input \{[^}]*font-size: 16px/);
  assert.match(css, /\.notes-filter-toggle \{ min-height: 44px/);
  assert.match(css, /\.notes-filter-panel\[hidden\] \{ display: none; \}/);
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b|rgba?\(/i);
});
