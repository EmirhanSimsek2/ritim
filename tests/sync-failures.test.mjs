// §11.1: gönderilemeyen kuyruk işleri Ayarlar'da görünür; yalnızca ekler atılabilir.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadComponent } from './helpers/load-tsx.mjs';

const { default: SyncFailures } = loadComponent('../src/components/SyncFailures.tsx', import.meta.url);

const engine = {
  failures: async () => [],
  retryFailed: async () => ({ sent: 0, remaining: 0, stoppedBy: null }),
  discardFailed: async () => true,
  subscribe: () => () => {},
};

test('hata yoksa hiçbir şey çizmez', () => {
  assert.equal(renderToStaticMarkup(createElement(SyncFailures, { engine })), '');
});

test('hatalar sayı, tür, ad ve sunucu mesajıyla listelenir; yalnızca ek için "Eki at" çıkar', () => {
  const html = renderToStaticMarkup(
    createElement(SyncFailures, {
      engine,
      initial: [
        { seq: 3, kind: 'media-put', label: 'ses.webm', error: 'Dosya çok büyük', discardable: true },
        { seq: 5, kind: 'note-put', label: 'Toplantı', error: 'Geçersiz not', discardable: false },
      ],
    }),
  );
  assert.match(html, /data-testid="sync-failures"/);
  assert.match(html, /2 değişiklik sunucuya gönderilemedi/);
  assert.match(html, /Ek<\/strong>/);
  assert.match(html, /ses\.webm/);
  assert.match(html, /Dosya çok büyük/);
  assert.match(html, /Not<\/strong>/);
  assert.equal(html.match(/Eki at/g)?.length, 1);
  assert.match(html, /Yeniden dene/);
});

test('çevrimdışıyken düğmeler devre dışı', () => {
  const html = renderToStaticMarkup(
    createElement(SyncFailures, {
      engine,
      disabled: true,
      initial: [{ seq: 3, kind: 'media-put', label: 'a.webm', error: 'x', discardable: true }],
    }),
  );
  assert.equal(html.match(/disabled=""/g)?.length, 2);
});
