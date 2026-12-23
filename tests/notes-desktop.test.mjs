// Notes on tablets and desktop: two panes from 961px, one column with scroll restore at 761-960px.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { demoNotes, demoProjectSpaces } from '../src/lib/demo.ts';
import { mountInDom } from './helpers/happy-dom-root.mjs';
import { loadComponent } from './helpers/load-tsx.mjs';

const css = (name) => readFileSync(new URL(`../src/${name}.css`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const pane = loadComponent('../src/notes/useListDetailPane.ts', import.meta.url);
const load = ({ phone = false, singleColumn = false } = {}) =>
  loadComponent('../src/notes/NotesView.tsx', import.meta.url, {
    './NoteEditor': { default: () => null },
    '../lib/device': {
      usePhoneViewport: () => phone,
      useMediaQuery: (query) => singleColumn && query === pane.SINGLE_COLUMN_QUERY,
    },
  }).default;
const props = () => ({ demo: true, projectSpaces: demoProjectSpaces(), initialNotes: demoNotes(1_700_000_000_000) });

/** Records page scrolls and lets the test set the current position. */
function trackScroll(win) {
  const calls = [];
  let y = 0;
  Object.defineProperty(win, 'scrollY', { get: () => y, configurable: true });
  win.scrollTo = (options) => calls.push(options.top);
  return { calls, at: (value) => { y = value; } };
}

test('pane state: the list position is kept while details open one after another, a changed list starts at the top', () => {
  const start = { pane: 'list', listTop: 0, target: 0, moves: 0 };
  const opened = pane.openDetailPane(start, 640);
  assert.deepEqual(opened, { pane: 'detail', listTop: 640, target: 0, moves: 1 });
  const other = pane.openDetailPane(opened, 90);
  assert.deepEqual(other, { pane: 'detail', listTop: 640, target: 0, moves: 2 }, 'the detail scroll is not a list position');
  assert.deepEqual(pane.openListPane(other, true), { pane: 'list', listTop: 640, target: 640, moves: 3 });
  assert.equal(pane.openListPane(other, false).target, 0);
  assert.equal(pane.openListPane(start, false), start, 'filtering the visible list does not scroll the page');
});

test('scrollTopToReveal moves only for an item outside the visible part', () => {
  const list = { top: 100, height: 400, scrollTop: 300 };
  assert.equal(pane.scrollTopToReveal(list, { top: 100, height: 80 }), 300);
  assert.equal(pane.scrollTopToReveal(list, { top: 470, height: 80 }), 300, 'a half visible card stays where it was clicked');
  assert.equal(pane.scrollTopToReveal(list, { top: 900, height: 80 }), 940);
  assert.equal(pane.scrollTopToReveal(list, { top: -150, height: 80 }), 0);
});

test('one column (761-960px): opening goes to the top, back returns to the list position, a tag filter does not', async () => {
  const view = await mountInDom(load({ singleColumn: true }), props());
  try {
    const { host, win } = view;
    const scroll = trackScroll(win);
    const mode = () => host.querySelector('.notes-workspace').dataset.mobilePane;
    const last = () => [...host.querySelectorAll('.note-card-main')].at(-1);

    scroll.at(820);
    await view.click(last());
    assert.equal(mode(), 'detail');
    assert.deepEqual(scroll.calls, [0]);
    scroll.at(150);
    await view.click(host.querySelector('[data-testid="notes-back-btn"]'));
    assert.equal(mode(), 'list');
    assert.deepEqual(scroll.calls, [0, 820]);

    const tagged = [...host.querySelectorAll('.note-card')].find((card) => card.querySelector('.note-card-tag'));
    await view.click(tagged.querySelector('.note-card-main'));
    await view.click(host.querySelector('.notes-tag-pill-label'));
    assert.equal(mode(), 'list');
    assert.equal(scroll.calls.at(-1), 0, 'a filtered list starts at its top');
  } finally {
    await view.cleanup();
  }
});

for (const [name, options] of [['two columns', {}], ['phones', { phone: true, singleColumn: true }]]) {
  test(`${name}: opening a note and going back never moves the page`, async () => {
    const view = await mountInDom(load(options), props());
    try {
      const scroll = trackScroll(view.win);
      scroll.at(500);
      await view.click([...view.host.querySelectorAll('.note-card-main')].at(-1));
      await view.click(view.host.querySelector('[data-testid="notes-back-btn"]'));
      assert.deepEqual(scroll.calls, []);
    } finally {
      await view.cleanup();
    }
  });
}

test('two columns: a note opens at its title, the list keeps its place, a new filter starts the list at the top', async () => {
  const view = await mountInDom(load(), props());
  try {
    const { host } = view;
    const list = host.querySelector('.notes-list');
    const detail = host.querySelector('.notes-detail-panel');
    list.scrollTop = 240;
    detail.scrollTop = 900;
    await view.click([...host.querySelectorAll('.note-card-main')].at(-1));
    assert.equal(detail.scrollTop, 0);
    assert.equal(list.scrollTop, 240);
    await view.click(host.querySelector('.note-card-tag'));
    assert.equal(host.querySelector('.notes-list').scrollTop, 0);
  } finally {
    await view.cleanup();
  }
});

test('long titles: a textarea with a hidden copy on wide screens, line breaks become spaces, phones keep the input', async () => {
  const title = 'Uzun başlık '.repeat(12).trim();
  const notes = demoNotes(1_700_000_000_000).map((note, index) => (index === 0 ? { ...note, title } : note));
  const wide = renderToStaticMarkup(createElement(load(), { ...props(), initialNotes: notes }));
  assert.match(wide, new RegExp(`<span class="title-grow" data-value="${title}"><textarea[^>]*data-testid="note-title-input"`));
  const phone = renderToStaticMarkup(createElement(load({ phone: true }), { ...props(), initialNotes: notes }));
  assert.match(phone, /<input[^>]*data-testid="note-title-input"/);
  assert.doesNotMatch(phone, /title-grow/);

  const view = await mountInDom(load(), props());
  try {
    const field = view.host.querySelector('[data-testid="note-title-input"]');
    await view.act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, 'Bir\niki');
      field.dispatchEvent(new view.win.Event('input', { bubbles: true }));
    });
    assert.equal(field.value, 'Bir iki');
    assert.equal(field.parentElement.dataset.value, 'Bir iki');
  } finally {
    await view.cleanup();
  }
});

test('CSS: panes scroll from 961px on screen only, never on phones; the card menu needs no hover from 761px', () => {
  const notes = css('notes');
  const panes = notes.slice(notes.indexOf('@media screen and (min-width: 961px)'));
  assert.match(panes, /--pane-height: max\(420px, calc\(100dvh - var\(--pane-top\) - 16px\)\)/);
  assert.match(panes, /\.notes-list-pane \{[^}]*position: sticky;[^}]*max-height: var\(--pane-height\)/);
  assert.match(panes, /\.notes-list \{[^}]*overflow-y: auto/);
  assert.match(panes, /\.notes-detail-panel \{[^}]*position: sticky;[^}]*max-height: var\(--pane-height\);\s*overflow-y: auto/);
  for (const selector of panes.match(/^ {2}\.[^{]+(?=\{)/gm)) assert.match(selector, /^ {2}\.notes-shell:not\(\.notes-phone\)/);
  assert.doesNotMatch(notes, /rail/);

  assert.match(css('note-detail'), /@media screen and \(min-width: 761px\) \{\s*\.notes-shell:not\(\.notes-phone\) \.card\.notes-detail-panel \{\s*padding: 16px;/);

  const gestures = css('note-gestures');
  assert.match(gestures, /@media \(min-width: 761px\) \{\s*\.notes-shell:not\(\.notes-phone\) \.note-card-more \{\s*display: inline-flex;/);
  assert.match(gestures, /@media \(max-width: 760px\) and \(hover: hover\) and \(pointer: fine\)/);
  assert.match(gestures, /\(pointer: coarse\) and \(min-width: 761px\) and \(min-height: 521px\) \{\s*[^{]*\.note-card-more \{[^}]*width: 44px;\s*height: 44px;/);
});
