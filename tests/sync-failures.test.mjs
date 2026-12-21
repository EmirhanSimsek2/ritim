// §11.1: gönderilemeyen veya çakışan kuyruk işleri Ayarlar'da görünür; yalnızca ekler atılabilir, not çakışmaları çözülür.
import test from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Window } from 'happy-dom';
import { loadComponent } from './helpers/load-tsx.mjs';

const { default: SyncFailures } = loadComponent('../src/components/SyncFailures.tsx', import.meta.url);

const engine = {
  failures: async () => [],
  noteConflicts: async () => [],
  retryFailed: async () => ({ sent: 0, remaining: 0, stoppedBy: null }),
  discardFailed: async () => true,
  resolveConflict: async () => true,
  flush: async () => ({ sent: 0, remaining: 0, stoppedBy: null }),
  subscribe: () => () => {},
};

test('hata ve not çakışması yoksa hiçbir şey çizmez', () => {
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

test('not çakışması başarısızlık olmadan da çizilir; note-put iki düğme, note-delete yalnızca sunucuyu gösterir', () => {
  const html = renderToStaticMarkup(
    createElement(SyncFailures, {
      engine,
      initialConflicts: [
        { seq: 11, kind: 'note-put', localTitle: 'Taslak', serverTitle: 'Sunucu başlığı', error: 'Sürüm çakışması' },
        { seq: 12, kind: 'note-delete', localTitle: '', serverTitle: 'Silinen not', error: '' },
      ],
    }),
  );
  assert.match(html, /data-testid="sync-note-conflicts"/);
  assert.match(html, /2 not çakışması çözüm bekliyor/);
  assert.match(html, /Taslak/);
  assert.match(html, /Sunucu başlığı/);
  assert.equal(html.match(/Sunucudakini kullan/g)?.length, 2);
  assert.equal(html.match(/Benimkini kopya sakla/g)?.length, 1);
});

test('not çakışması etkileşimi: sunucuyu seçmeden önce onay ister; kopya seçilince resolveConflict + flush çağrılır', async () => {
  const win = new Window({ url: 'http://localhost/' });
  const saved = new Map();
  const setGlobal = (k, v) => {
    saved.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
    Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  };
  for (const k of ['HTMLElement', 'Element', 'Node', 'Event', 'MouseEvent']) setGlobal(k, win[k]);
  setGlobal('window', win);
  setGlobal('document', win.document);
  setGlobal('IS_REACT_ACT_ENVIRONMENT', true);

  try {
    const calls = [];
    let conflicts = [
      { seq: 21, kind: 'note-put', localTitle: 'Benim notum', serverTitle: 'Sunucu notu', error: '' },
      { seq: 22, kind: 'note-put', localTitle: 'İkinci not', serverTitle: null, error: '' },
    ];
    const mockEngine = {
      ...engine,
      noteConflicts: async () => conflicts,
      resolveConflict: async (seq, choice) => {
        calls.push(['resolve', seq, choice]);
        conflicts = conflicts.filter((c) => c.seq !== seq);
        return true;
      },
      flush: async (opts) => {
        calls.push(['flush', opts]);
        return { sent: 1, remaining: 0, stoppedBy: null };
      },
    };
    const { createRoot } = await import('react-dom/client');
    const host = win.document.createElement('div');
    win.document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(createElement(SyncFailures, { engine: mockEngine }));
    });

    // "Sunucudakini kullan" önce satır içi onay ister
    const serverBtn = host.querySelector('[data-conflict-server="21"]');
    assert.ok(serverBtn);
    await act(async () => {
      serverBtn.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    });
    assert.deepEqual(calls, []);
    const confirmYes = [...host.querySelectorAll('button')].find((b) => /Evet, sunucudakini kullan/.test(b.textContent ?? ''));
    assert.ok(confirmYes);
    await act(async () => {
      confirmYes.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    });
    assert.deepEqual(calls, [['resolve', 21, 'server']]);

    // "Benimkini kopya sakla" doğrudan resolveConflict('copy') + flush({ force: true }) çalıştırır
    const copyBtn = host.querySelector('[data-conflict-copy="22"]');
    assert.ok(copyBtn);
    await act(async () => {
      copyBtn.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    });
    assert.deepEqual(calls, [
      ['resolve', 21, 'server'],
      ['resolve', 22, 'copy'],
      ['flush', { force: true }],
    ]);
    await act(async () => root.unmount());
  } finally {
    for (const [k, desc] of saved.entries()) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else delete globalThis[k];
    }
    win.close();
  }
});
