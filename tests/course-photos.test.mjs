import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStoreZip,
  MAX_PHOTO_BATCH,
  parseExifDateString,
  readJpegExifTimestamp,
  suggestPhotoClassification,
} from '../src/lib/course-photos.ts';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadComponent } from './helpers/load-tsx.mjs';
import { DEFAULT_TERM } from '../src/lib/academics.ts';
import { initialState } from '../src/lib/model.ts';
import worker from '../worker/index.ts';
import { digest } from '../worker/crypto.ts';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';
import { memoryR2 } from './helpers/memory-r2.mjs';

const ORIGIN = 'https://ritim.test';
// Minimal geçerli JPEG (SOI + EOI)
const TINY_JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02, 0xff, 0xd9]);

/** Sentetik JPEG + APP1 EXIF DateTimeOriginal baytları üretir. */
function jpegWithExifDate(exifStr) {
  const dtBytes = new TextEncoder().encode(exifStr + '\0'); // 20 bayt
  // TIFF (little-endian): 8 byte header + IFD0 (1 entry: 0x0132 DateTime -> offset 26)
  const tiff = new Uint8Array(26 + dtBytes.length);
  const tv = new DataView(tiff.buffer);
  tiff[0] = 0x49; tiff[1] = 0x49; // II
  tv.setUint16(2, 42, true);
  tv.setUint32(4, 8, true); // IFD0 offset
  tv.setUint16(8, 1, true); // 1 entry
  tv.setUint16(10, 0x0132, true); // DateTime
  tv.setUint16(12, 2, true); // ASCII
  tv.setUint32(14, dtBytes.length, true);
  tv.setUint32(18, 26, true); // value offset
  tv.setUint32(22, 0, true); // next IFD
  tiff.set(dtBytes, 26);

  const app1Payload = new Uint8Array(6 + tiff.length);
  app1Payload.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], 0);
  app1Payload.set(tiff, 6);

  const segLen = app1Payload.length + 2;
  const out = new Uint8Array(2 + 4 + app1Payload.length + 2);
  out[0] = 0xff; out[1] = 0xd8;
  out[2] = 0xff; out[3] = 0xe1;
  out[4] = (segLen >> 8) & 0xff; out[5] = segLen & 0xff;
  out.set(app1Payload, 6);
  out[out.length - 2] = 0xff; out[out.length - 1] = 0xd9;
  return out;
}

test('EXIF tarih okuma, otomatik ders/hafta önerisi ve STORE ZIP üretimi', () => {
  const parsed = parseExifDateString('2026:12:07 10:15:00');
  assert.equal(parsed?.date, '2026-12-07');
  assert.equal(parsed?.time, '10:15');

  const exifJpeg = jpegWithExifDate('2026:12:07 10:15:00');
  const fromBytes = readJpegExifTimestamp(exifJpeg);
  assert.equal(fromBytes?.date, '2026-12-07');
  assert.equal(fromBytes?.time, '10:15');

  const state = {
    ...initialState(),
    terms: [DEFAULT_TERM],
    scheduleSlots: [
      { id: 's1', courseId: 'ss', weekday: 1, start: '10:00', end: '11:50', room: 'C202', kind: 'Ders', skippedTerm: false },
    ],
  };
  const suggestion = suggestPhotoClassification(state, fromBytes);
  assert.equal(suggestion.courseId, 'ss');
  assert.equal(suggestion.week, 11); // 2026-09-28 -> 2026-12-07 = 11. hafta
  assert.equal(suggestion.matchedFromSchedule, true);

  const zip = buildStoreZip([
    { name: 'EE_204/week-11/2026-12-07_01.jpg', data: TINY_JPEG },
  ]);
  // PK\x03\x04 local header ve PK\x05\x06 EOCD
  assert.equal(zip[0], 0x50);
  assert.equal(zip[1], 0x4b);
  assert.equal(zip[2], 0x03);
  assert.equal(zip[3], 0x04);
  const eocdOffset = zip.length - 22;
  assert.equal(zip[eocdOffset], 0x50);
  assert.equal(zip[eocdOffset + 1], 0x4b);
  assert.equal(zip[eocdOffset + 2], 0x05);
  assert.equal(zip[eocdOffset + 3], 0x06);
});

test('Worker /api/course-photos + iki aşamalı MCP list_course_photos / get_course_photo uçtan uca çalışır', async () => {
  const { DB, close } = sqliteD1();
  const { bucket: MEDIA } = memoryR2();
  try {
    const key = 'c'.repeat(40);
    const env = {
      DB,
      MEDIA,
      LOGIN_KEY_HASH: await digest(key),
      ASSETS: { fetch: async () => new Response('ok') },
    };
    const login = await worker.fetch(
      new Request(`${ORIGIN}/api/login`, {
        method: 'POST',
        headers: { origin: ORIGIN, 'content-type': 'application/json' },
        body: JSON.stringify({ key }),
      }),
      env,
    );
    const cookie = login.headers.get('set-cookie').split(';')[0];

    // Yükle
    const photoId = '11111111-2222-3333-4444-555555555555';
    const up = await worker.fetch(
      new Request(
        `${ORIGIN}/api/course-photos?id=${photoId}&courseId=de&termId=fall-2026&week=10&takenDate=2026-12-01&caption=Laplace`,
        {
          method: 'POST',
          headers: { origin: ORIGIN, cookie, 'content-type': 'image/jpeg' },
          body: TINY_JPEG,
        },
      ),
      env,
    );
    assert.equal(up.status, 200);
    const upBody = await up.json();
    assert.equal(upBody.photo.courseId, 'de');
    assert.equal(upBody.photo.week, 10);

    // Listele ve dosyayı indir
    const listRes = await worker.fetch(
      new Request(`${ORIGIN}/api/course-photos?courseId=de&week=10`, { headers: { cookie } }),
      env,
    );
    assert.equal((await listRes.json()).photos.length, 1);

    const fileRes = await worker.fetch(
      new Request(`${ORIGIN}/api/course-photos/${photoId}/file`, { headers: { cookie } }),
      env,
    );
    assert.equal(fileRes.status, 200);
    assert.equal(fileRes.headers.get('content-type'), 'image/jpeg');
    assert.equal(fileRes.headers.get('content-security-policy'), "default-src 'none'");

    // MCP üzerinden iki aşamalı fotoğraf erişimi (list_course_photos -> get_course_photo)
    const devRes = await worker.fetch(
      new Request(`${ORIGIN}/api/devices`, {
        method: 'POST',
        headers: { origin: ORIGIN, cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'MCP Photo', scopes: ['mcp-read'] }),
      }),
      env,
    );
    const { token } = await devRes.json();

    const mcpList = await (
      await worker.fetch(
        new Request(`${ORIGIN}/mcp`, {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'list_course_photos', arguments: { courseId: 'de', week: 10 } },
          }),
        }),
        env,
      )
    ).json();
    assert.equal(mcpList.result.isError, false);
    assert.equal(JSON.parse(mcpList.result.content[0].text).count, 1);

    const mcpGet = await (
      await worker.fetch(
        new Request(`${ORIGIN}/mcp`, {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 2,
            method: 'tools/call',
            params: { name: 'get_course_photo', arguments: { id: photoId } },
          }),
        }),
        env,
      )
    ).json();
    assert.equal(mcpGet.result.isError, false);
    assert.equal(mcpGet.result.content[1].type, 'image');
    assert.equal(mcpGet.result.content[1].mimeType, 'image/jpeg');
    assert.ok(mcpGet.result.content[1].data.length > 0);

    // Sil
    const del = await worker.fetch(
      new Request(`${ORIGIN}/api/course-photos/${photoId}`, {
        method: 'DELETE',
        headers: { origin: ORIGIN, cookie },
      }),
      env,
    );
    assert.equal(del.status, 200);
  } finally {
    close();
  }
});

test('CoursePhotosSection: galeri seçici çoklu (multiple) fotoğraf destekler ve toplu sınır en az 50', async () => {
  assert.ok(MAX_PHOTO_BATCH >= 50);
  const { default: CoursePhotosSection } = await loadComponent(
    '../src/components/CoursePhotosSection.tsx',
    import.meta.url,
  );
  const html = renderToStaticMarkup(
    React.createElement(CoursePhotosSection, { state: initialState(), demo: true }),
  );
  assert.match(html, /type="file"[^>]*accept="image\/\*"[^>]*multiple/);
  assert.match(html, /type="file"[^>]*accept="image\/\*"[^>]*capture="environment"/);
});
