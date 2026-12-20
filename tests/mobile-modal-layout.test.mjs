import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const mobileCss = readFileSync(new URL('../src/mobile-shell.css', import.meta.url), 'utf8');
const quickCss = readFileSync(new URL('../src/quick-capture.css', import.meta.url), 'utf8');
const trackerTsx = readFileSync(new URL('../src/Tracker.tsx', import.meta.url), 'utf8');

test('mobile-shell.css: iOS fixed modal stacking, safe-area padding, and Spark suppression', () => {
  assert.doesNotMatch(mobileCss, /-webkit-overflow-scrolling\s*:/, 'legacy -webkit-overflow-scrolling creates iOS fixed-modal stacking traps');
  assert.match(mobileCss, /\.app-shell:has\([\s\S]*\.main \.modal-backdrop[\s\S]*>\s*\.main\s*\{[\s\S]*z-index:\s*100/);
  assert.match(mobileCss, /\.app-shell:has\([\s\S]*\.modal-backdrop[\s\S]*>\s*\.sidebar\s*\{[\s\S]*z-index:\s*1;[\s\S]*pointer-events:\s*none/);
  assert.match(mobileCss, /\.app-shell:has\([\s\S]*\.modal-backdrop[\s\S]*\.quick-fab-wrap\s*\{[\s\S]*display:\s*none/);
  assert.match(mobileCss, /\.app-shell\s*>\s*\.main\s*>\s*\.page-content\s*\{[\s\S]*padding-bottom:\s*calc\(84px \+ env\(safe-area-inset-bottom/);
  assert.match(mobileCss, /\.modal\s*\{[\s\S]*max-height:\s*calc\(100dvh[\s\S]*env\(safe-area-inset-bottom[\s\S]*padding-bottom:\s*calc\(28px \+ env\(safe-area-inset-bottom/);
  assert.match(quickCss, /footer\s*\{\s*padding-bottom:\s*calc\(84px \+ env\(safe-area-inset-bottom/);
});

test('Tracker.tsx: QuickCapture onOpenMode does not clear an open modal form', () => {
  const match = trackerTsx.match(/onOpenMode=\{\(mode\)\s*=>\s*\{([\s\S]*?)\}\}/);
  assert.ok(match, 'onOpenMode handler must exist');
  assert.doesNotMatch(match[1], /setModal\(null\)/);
  assert.match(match[1], /if\s*\(modal\)\s*return;/);
});
