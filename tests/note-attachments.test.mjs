import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as media from '../src/lib/media.ts';
import { loadComponent } from './helpers/load-tsx.mjs';

// §5.2: görsel/PDF sınıflandırma, küçültme, yükleme ve silme (ağ ve canvas taklitleriyle).

const NOTE_ID = 'note-1';
const MEDIA_ID = 'abcdef12-3456-7890-abcd-ef1234567890';

test('detectAttachmentKind görsel ve PDF dosyalarını ayırır, SVG ve bilinmeyenleri reddeder', () => {
  assert.equal(media.detectAttachmentKind({ type: 'image/jpeg', name: 'a.jpg' }), 'image');
  assert.equal(media.detectAttachmentKind({ type: 'image/heic', name: 'a.heic' }), 'image');
  assert.equal(media.detectAttachmentKind({ type: 'application/pdf', name: 'a.pdf' }), 'pdf');
  assert.equal(media.detectAttachmentKind({ type: '', name: 'Foto.JPEG' }), 'image');
  assert.equal(media.detectAttachmentKind({ type: '', name: 'ders.PDF' }), 'pdf');
  assert.equal(media.detectAttachmentKind({ type: 'image/svg+xml', name: 'a.svg' }), null);
  assert.equal(media.detectAttachmentKind({ type: 'text/plain', name: 'a.txt' }), null);
  assert.equal(media.detectAttachmentKind({ type: '', name: 'a.exe' }), null);
});

test('computeTargetDimensions en uzun kenarı 2560 px ile sınırlar ve oranı korur', () => {
  assert.deepEqual(media.computeTargetDimensions(1000, 800), { width: 1000, height: 800, resized: false });
  assert.deepEqual(media.computeTargetDimensions(5120, 2560), { width: 2560, height: 1280, resized: true });
  assert.deepEqual(media.computeTargetDimensions(3000, 6000), { width: 1280, height: 2560, resized: true });
});

test('sanitizeMediaName yol bileşenlerini atar, uzantıyı çıktı türüne uydurur ve uzunluğu sınırlar', () => {
  assert.equal(media.sanitizeMediaName('C:\\foto\\IMG_1.heic', 'image', 'image/webp'), 'IMG_1.webp');
  assert.equal(media.sanitizeMediaName('a.jpeg', 'image', 'image/jpeg'), 'a.jpeg');
  assert.equal(media.sanitizeMediaName('', 'pdf', 'application/pdf'), 'belge.pdf');
  assert.ok(media.sanitizeMediaName(`${'x'.repeat(300)}.pdf`, 'pdf', 'application/pdf').length <= 120);
});

test('prepareAttachmentFile büyük görseli küçültüp WebP üretir ve kaynağı serbest bırakır', async () => {
  let closed = false;
  let seen = null;
  const file = new File([new Uint8Array(4000)], 'buyuk.png', { type: 'image/png' });
  const result = await media.prepareAttachmentFile(file, {
    decodeImage: async () => ({ width: 5120, height: 2560, source: {}, close: () => { closed = true; } }),
    encodeImage: async (_d, w, h, mime) => {
      seen = { w, h, mime };
      return new Blob([new Uint8Array(500)], { type: mime });
    },
  });
  assert.equal(result.ok, true);
  assert.equal(result.kind, 'image');
  assert.equal(result.mime, 'image/webp');
  assert.equal(result.name, 'buyuk.webp');
  assert.equal(result.resized, true);
  assert.deepEqual(seen, { w: 2560, h: 1280, mime: 'image/webp' });
  assert.equal(closed, true);
});

test('prepareAttachmentFile WebP üretilemezse JPEG’e düşer', async () => {
  const file = new File([new Uint8Array(4000)], 'a.png', { type: 'image/png' });
  const mimes = [];
  const result = await media.prepareAttachmentFile(file, {
    decodeImage: async () => ({ width: 4000, height: 3000, source: {} }),
    encodeImage: async (_d, _w, _h, mime) => {
      mimes.push(mime);
      return new Blob([new Uint8Array(300)], { type: 'image/jpeg' });
    },
  });
  assert.deepEqual(mimes, ['image/webp', 'image/jpeg']);
  assert.equal(result.ok, true);
  assert.equal(result.mime, 'image/jpeg');
  assert.equal(result.name, 'a.jpg');
});

test('prepareAttachmentFile okunamayan görseli ve sahte PDF’i reddeder', async () => {
  const bad = await media.prepareAttachmentFile(new File([new Uint8Array(10)], 'x.jpg', { type: 'image/jpeg' }), {
    decodeImage: async () => { throw Error('bozuk'); },
  });
  assert.equal(bad.ok, false);

  const fake = await media.prepareAttachmentFile(new File(['merhaba dunya'], 'x.pdf', { type: 'application/pdf' }));
  assert.equal(fake.ok, false);
  const real = await media.prepareAttachmentFile(new File(['%PDF-1.7 ...'], 'x.pdf', { type: 'application/pdf' }));
  assert.equal(real.ok, true);
  assert.equal(real.kind, 'pdf');

  const text = await media.prepareAttachmentFile(new File(['a'], 'x.txt', { type: 'text/plain' }));
  assert.equal(text.ok, false);
});

test('prepareAttachmentFile okuma/encode istisnalarını hata sonucuna çevirir', async () => {
  const brokenPdf = new File(['%PDF-1.7'], 'x.pdf', { type: 'application/pdf' });
  brokenPdf.slice = () => ({ arrayBuffer: async () => { throw new Error('okunamadı'); } });
  const pdf = await media.prepareAttachmentFile(brokenPdf);
  assert.equal(pdf.ok, false);

  const img = await media.prepareAttachmentFile(new File([new Uint8Array(10)], 'a.png', { type: 'image/png' }), {
    decodeImage: async () => ({ width: 10, height: 10, source: {} }),
    encodeImage: async () => { throw new Error('canvas'); },
  });
  assert.equal(img.ok, true); // özgün PNG izinli ve yeniden boyutlanmadı → özgün dosya kullanılır
  assert.equal(img.resized, false);

  const big = await media.prepareAttachmentFile(new File([new Uint8Array(10)], 'a.png', { type: 'image/png' }), {
    decodeImage: async () => ({ width: 6000, height: 100, source: {} }),
    encodeImage: async () => { throw new Error('canvas'); },
  });
  assert.equal(big.ok, false);
});

test('uploadMedia PUT /api/media/:id çağırır ve şemaya uyan öğe döndürür', async () => {
  const calls = [];
  const result = await media.uploadMedia({
    id: MEDIA_ID,
    noteId: NOTE_ID,
    kind: 'image',
    blob: new Blob([new Uint8Array(100)], { type: 'image/webp' }),
    name: 'foto.webp',
    createdAt: 1700000000000,
    fetch: async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ ok: true, bytes: 100 }), { status: 200 });
    },
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.item, {
    id: MEDIA_ID, kind: 'image', mime: 'image/webp', bytes: 100, name: 'foto.webp', createdAt: 1700000000000,
  });
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, new RegExp(`^/api/media/${MEDIA_ID}\\?`));
  assert.match(calls[0].url, /note=note-1/);
  assert.match(calls[0].url, /kind=image/);
  assert.equal(calls[0].init.method, 'PUT');
});

test('uploadMedia geçersiz tür, boyut ve sunucu hatalarını ağa gitmeden/yerinde raporlar', async () => {
  let called = 0;
  const fetch = async () => { called++; return new Response(JSON.stringify({ error: 'Depo kapalı', code: 'media_unavailable' }), { status: 503 }); };
  const wrongMime = await media.uploadMedia({
    id: MEDIA_ID, noteId: NOTE_ID, kind: 'pdf', blob: new Blob(['x'], { type: 'image/png' }), name: 'a.pdf', fetch,
  });
  assert.equal(wrongMime.ok, false);
  assert.equal(called, 0);

  const empty = await media.uploadMedia({
    id: MEDIA_ID, noteId: NOTE_ID, kind: 'image', blob: new Blob([], { type: 'image/png' }), name: 'a.png', fetch,
  });
  assert.equal(empty.ok, false);
  assert.equal(called, 0);

  const badId = await media.uploadMedia({
    id: 'x', noteId: NOTE_ID, kind: 'image', blob: new Blob(['x'], { type: 'image/png' }), name: 'a.png', fetch,
  });
  assert.equal(badId.ok, false);
  assert.equal(called, 0);

  const server = await media.uploadMedia({
    id: MEDIA_ID, noteId: NOTE_ID, kind: 'image', blob: new Blob(['x'], { type: 'image/png' }), name: 'a.png', fetch,
  });
  assert.equal(server.ok, false);
  assert.equal(server.status, 503);
  assert.equal(server.retryable, false);
  assert.equal(called, 1);
});

test('deleteMedia DELETE çağırır; 404 başarı sayılır, 500 hata döndürür', async () => {
  const methods = [];
  const make = (status) => async (url, init) => {
    methods.push([url, init.method]);
    return new Response('{}', { status });
  };
  assert.equal((await media.deleteMedia(MEDIA_ID, { fetch: make(200) })).ok, true);
  assert.equal((await media.deleteMedia(MEDIA_ID, { fetch: make(404) })).ok, true);
  const failed = await media.deleteMedia(MEDIA_ID, { fetch: make(500) });
  assert.equal(failed.ok, false);
  assert.equal(failed.retryable, true);
  assert.deepEqual(methods[0], [`/api/media/${MEDIA_ID}`, 'DELETE']);
  assert.equal((await media.deleteMedia('../x', { fetch: make(200) })).ok, false);
});

// --- Bileşen işaretlemesi ---
const { default: NoteAttachments } = loadComponent('../src/notes/NoteAttachments.tsx', import.meta.url, {
  '../lib/media': media,
});

function noteWith(items) {
  return { id: NOTE_ID, media: items };
}
const image = { id: MEDIA_ID, kind: 'image', mime: 'image/webp', bytes: 2048, name: 'devre.webp', createdAt: 1 };
const pdf = { id: 'fedcba98-7654-3210-fedc-ba0987654321', kind: 'pdf', mime: 'application/pdf', bytes: 3 * 1024 * 1024, name: 'veri-sayfasi.pdf', createdAt: 2 };
const audio = { id: 'audio-clip-0001', kind: 'audio', mime: 'audio/webm', bytes: 10, name: 'ses.webm', createdAt: 3 };

test('NoteAttachments boş durumda bölüm, yönerge ve düğme göstermez; yalnızca gizli dosya girdisi kalır (§9.1)', () => {
  const html = renderToStaticMarkup(createElement(NoteAttachments, {
    note: noteWith([]), onAttachMedia: async () => true, onRemoveMedia: async () => true,
  }));
  assert.doesNotMatch(html, /Henüz fotoğraf veya PDF eklenmedi/);
  assert.doesNotMatch(html, /<details/);
  assert.doesNotMatch(html, /<button/);
  assert.doesNotMatch(html, /capture="environment"/);
  assert.match(html, /data-testid="attachment-file-input"/);
  assert.match(html, /accept="image\/\*,application\/pdf"/);
});

test('NoteAttachments küçük resim, PDF “Aç” bağlantısı ve silme düğmesi gösterir; sesleri listelemez', () => {
  const html = renderToStaticMarkup(createElement(NoteAttachments, {
    note: noteWith([image, pdf, audio]), onAttachMedia: async () => true, onRemoveMedia: async () => true,
  }));
  assert.match(html, new RegExp(`src="/api/media/${image.id}"`));
  assert.match(html, /devre\.webp/);
  assert.match(html, new RegExp(`href="/api/media/${pdf.id}"`));
  assert.match(html, /veri-sayfasi\.pdf/);
  assert.match(html, /3,0 MB/); // tr-TR biçimi: ondalık virgül
  assert.match(html, /veri-sayfasi\.pdf ekini sil/);
  assert.match(html, /<details class="note-section" open/);
  assert.match(html, /<span class="note-section-title">Ekler<\/span>/);
  assert.doesNotMatch(html, /ses\.webm/);
});

test('NoteAttachments önizlemede ve limit dolunca dosya girdisini kapatır, ağ adresi üretmez', () => {
  const demo = renderToStaticMarkup(createElement(NoteAttachments, {
    note: noteWith([image]), demo: true, onAttachMedia: async () => true, onRemoveMedia: async () => true,
  }));
  assert.doesNotMatch(demo, /\/api\/media\//);
  assert.match(demo, /data-testid="attachment-file-input"[^>]*disabled/);

  const full = Array.from({ length: media.MAX_MEDIA_PER_NOTE }, (_, i) => ({ ...audio, id: `audio-clip-${String(i).padStart(4, '0')}` }));
  const limit = renderToStaticMarkup(createElement(NoteAttachments, {
    note: noteWith(full), onAttachMedia: async () => true, onRemoveMedia: async () => true,
  }));
  assert.match(limit, /data-testid="attachment-file-input"[^>]*disabled/);
  // Ekler yalnızca ses olduğundan görsel/PDF bölümü görünmez.
  assert.doesNotMatch(limit, /<details/);
});
