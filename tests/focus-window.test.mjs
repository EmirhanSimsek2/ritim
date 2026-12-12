import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MINI_FOCUS_TITLE, isMiniFocusWindow } from '../src/lib/focus-window.ts';

const helperSource = readFileSync(new URL('../desktop/quick-note/quicknote.c', import.meta.url), 'utf8');
const define = (name) => helperSource.match(new RegExp(`#define ${name}\\s+L"([^"]*)"`))?.[1];

test('isMiniFocusWindow needs both the focus section and the mini window flag', () => {
  assert.equal(isMiniFocusWindow('?bolum=odak&pencere=mini'), true);
  assert.equal(isMiniFocusWindow('?pencere=mini&bolum=odak&x=1'), true);
  assert.equal(isMiniFocusWindow('?bolum=odak'), false);
  assert.equal(isMiniFocusWindow('?pencere=mini'), false);
  assert.equal(isMiniFocusWindow('?bolum=notlar&pencere=mini'), false);
  assert.equal(isMiniFocusWindow(''), false);
});

test('desktop helper opens the mini focus URL and looks for the same window title', () => {
  assert.equal(define('FOCUS_WINDOW_TITLE'), MINI_FOCUS_TITLE, 'quicknote.c FOCUS_WINDOW_TITLE drifted');
  const path = define('FOCUS_WINDOW_PATH');
  assert.ok(path, 'quicknote.c must define FOCUS_WINDOW_PATH');
  assert.equal(isMiniFocusWindow(new URL(path, 'https://a.test').search), true);
});
