import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadComponent } from './helpers/load-tsx.mjs';

const { default: TabLoading } = loadComponent('../src/components/TabLoading.tsx', import.meta.url);

test('TabLoading palet uyumlu bekleme göstergesini erişilebilir biçimde render eder', () => {
  const defaultHtml = renderToStaticMarkup(createElement(TabLoading));
  assert.match(defaultHtml, /role="status"/);
  assert.match(defaultHtml, /aria-live="polite"/);
  assert.match(defaultHtml, /data-testid="tab-loading"/);
  assert.match(defaultHtml, /Bölüm yükleniyor…/);

  const customHtml = renderToStaticMarkup(
    createElement(TabLoading, { label: 'Notlar & Fikirler yükleniyor…' }),
  );
  assert.match(customHtml, /Notlar &amp; Fikirler yükleniyor…/);
});

