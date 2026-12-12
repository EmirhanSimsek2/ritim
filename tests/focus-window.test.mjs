import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MINI_FOCUS_TITLE, formatFocusClock, isMiniFocusWindow } from '../src/lib/focus-window.ts';

const helperSource = readFileSync(new URL('../desktop/quick-note/quicknote.c', import.meta.url), 'utf8');
const define = (name) => helperSource.match(new RegExp(`#define ${name}\\s+L"([^"]*)"`))?.[1];

test('isMiniFocusWindow: the /odak path, or the older focus section + mini flag query', () => {
  assert.equal(isMiniFocusWindow('/odak', ''), true);
  assert.equal(isMiniFocusWindow('/odak/', ''), true);
  assert.equal(isMiniFocusWindow('/', '?bolum=odak&pencere=mini'), true);
  assert.equal(isMiniFocusWindow('/onizleme', '?pencere=mini&bolum=odak&x=1'), true);
  assert.equal(isMiniFocusWindow('/', '?bolum=odak'), false);
  assert.equal(isMiniFocusWindow('/', '?pencere=mini'), false);
  assert.equal(isMiniFocusWindow('/', '?bolum=notlar&pencere=mini'), false);
  assert.equal(isMiniFocusWindow('/', ''), false);
  assert.equal(isMiniFocusWindow('/odaklan', ''), false);
});

test('desktop helper opens the mini focus URL and looks for the same window title', () => {
  assert.equal(define('FOCUS_WINDOW_TITLE'), MINI_FOCUS_TITLE, 'quicknote.c FOCUS_WINDOW_TITLE drifted');
  const path = define('FOCUS_WINDOW_PATH');
  assert.ok(path, 'quicknote.c must define FOCUS_WINDOW_PATH');
  const url = new URL(path, 'https://a.test');
  assert.equal(url.search, '', 'Edge keys app window size by host + path, so the mini window needs its own path');
  assert.equal(isMiniFocusWindow(url.pathname, url.search), true);
});

test('formatFocusClock shows mm:ss and switches to h:mm:ss from one hour on', () => {
  assert.equal(formatFocusClock(0), '00:00');
  assert.equal(formatFocusClock(-500), '00:00');
  assert.equal(formatFocusClock(59_999), '00:59');
  assert.equal(formatFocusClock(1_500_000), '25:00');
  assert.equal(formatFocusClock(3_599_000), '59:59');
  assert.equal(formatFocusClock(3_600_000), '1:00:00');
  assert.equal(formatFocusClock(5_712_000), '1:35:12');
});

test('theme.js sets the focus window title before the first paint (helper finds the window sooner)', async () => {
  const { runInNewContext } = await import('node:vm');
  const source = readFileSync(new URL('../public/theme.js', import.meta.url), 'utf8');
  const run = (search, pathname = '/') => {
    const document = {
      title: 'Ritim · Kişisel takip',
      readyState: 'complete',
      documentElement: { dataset: {}, style: { setProperty() {} }, setAttribute() {} },
      querySelector: () => null,
      addEventListener() {},
    };
    runInNewContext(source, {
      document,
      location: { search, pathname },
      URLSearchParams,
      localStorage: { getItem: () => null },
      matchMedia: () => ({ matches: false, addEventListener() {} }),
      getComputedStyle: () => ({ getPropertyValue: () => '' }),
      window: {},
    });
    return document.title;
  };
  assert.equal(run('?bolum=odak&pencere=mini'), MINI_FOCUS_TITLE);
  assert.equal(run('', '/odak'), MINI_FOCUS_TITLE);
  assert.equal(run('?bolum=odak'), 'Ritim · Kişisel takip');
});
