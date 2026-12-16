import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import {
  extractPdfPageImages,
  inspectPdfPages,
  PdfError,
} from '../worker/pdf-images.ts';
import {
  bytesToBase64,
  NEAR_EMPTY_PAGE_CHARS,
  nonWhitespaceLength,
  splitMarkdownPages,
} from '../worker/canvas-ocr.ts';

const enc = new TextEncoder();

// Minimal valid JPEG byte sequence (SOI + JFIF APP0 + EOI) for byte-identity assertions.
const TINY_JPEG = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00,
  0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9,
]);

function concatBytes(parts) {
  const total = parts.reduce((sum, p) => sum + p.byteLength, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.byteLength;
  }
  return out;
}

/** Builds a classic-xref PDF from an array of `{ num, body: string | Uint8Array }` objects. */
function buildClassicPdf(objects, rootNum = 1) {
  const parts = [enc.encode('%PDF-1.4\n%\x80\x81\x82\x83\n')];
  let offset = parts[0].byteLength;
  const offsets = new Map();
  let maxNum = 0;

  for (const obj of objects) {
    offsets.set(obj.num, offset);
    if (obj.num > maxNum) maxNum = obj.num;
    const head = enc.encode(`${obj.num} 0 obj\n`);
    const body = typeof obj.body === 'string' ? enc.encode(obj.body) : obj.body;
    const tail = enc.encode('\nendobj\n');
    parts.push(head, body, tail);
    offset += head.byteLength + body.byteLength + tail.byteLength;
  }

  const xrefOffset = offset;
  const xrefLines = [`xref\n0 ${maxNum + 1}\n0000000000 65535 f \n`];
  for (let i = 1; i <= maxNum; i++) {
    const off = offsets.get(i);
    if (off !== undefined) {
      xrefLines.push(`${String(off).padStart(10, '0')} 00000 n \n`);
    } else {
      xrefLines.push('0000000000 65535 f \n');
    }
  }
  xrefLines.push(`trailer\n<< /Size ${maxNum + 1} /Root ${rootNum} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);
  parts.push(enc.encode(xrefLines.join('')));
  return { bytes: concatBytes(parts), xrefOffset, maxNum };
}

function makeStreamBody(dictInner, streamBytes) {
  return concatBytes([
    enc.encode(`<< ${dictInner} >>\nstream\n`),
    streamBytes,
    enc.encode('\nendstream'),
  ]);
}

function makeImageObj(num, streamBytes, opts = {}) {
  const width = opts.width ?? 100;
  const height = opts.height ?? 100;
  const filter = opts.filter === null ? '' : `/Filter ${opts.filter ?? '/DCTDecode'}`;
  const cs = opts.colorSpace ?? '/DeviceRGB';
  const bpc = opts.bpc === null ? '' : `/BitsPerComponent ${opts.bpc ?? 8}`;
  const length = opts.lengthExpr ?? String(streamBytes.byteLength);
  const extra = opts.extra ?? '';
  return {
    num,
    body: makeStreamBody(
      `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace ${cs} ${bpc} ${filter} /Length ${length} ${extra}`,
      streamBytes,
    ),
  };
}

test('extractPdfPageImages: classic xref returns JPEG byte-identical and picks largest image per page', async () => {
  const smallJpeg = new Uint8Array([0xff, 0xd8, 0xaa, 0xbb, 0xff, 0xd9]);
  const bigJpeg = concatBytes([TINY_JPEG.subarray(0, 20), new Uint8Array([0x11, 0x22, 0x33]), TINY_JPEG.subarray(20)]);

  const { bytes } = buildClassicPdf([
    { num: 1, body: '<< /Type /Catalog /Pages 2 0 R >>' },
    { num: 2, body: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
    { num: 3, body: '<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Logo 4 0 R /Scan 5 0 R >> >> >>' },
    makeImageObj(4, smallJpeg, { width: 80, height: 40 }),
    makeImageObj(5, bigJpeg, { width: 1600, height: 2200 }),
  ]);

  const res = await extractPdfPageImages(bytes);
  assert.equal(res.totalPages, 1);
  assert.equal(res.degraded, false);
  assert.equal(res.pages.length, 1);
  assert.equal(res.pages[0].status, 'ok');
  assert.equal(res.pages[0].image.mimeType, 'image/jpeg');
  assert.equal(res.pages[0].image.width, 1600);
  assert.equal(res.pages[0].image.height, 2200);
  assert.equal(res.pages[0].image.cmyk, undefined);
  assert.deepEqual(res.pages[0].image.bytes, bigJpeg);
});

test('extractPdfPageImages: CMYK JPEG is flagged but passed through unchanged', async () => {
  const { bytes } = buildClassicPdf([
    { num: 1, body: '<< /Type /Catalog /Pages 2 0 R >>' },
    { num: 2, body: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
    { num: 3, body: '<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Im1 4 0 R >> >> >>' },
    makeImageObj(4, TINY_JPEG, { width: 800, height: 600, colorSpace: '/DeviceCMYK' }),
  ]);

  const res = await extractPdfPageImages(bytes);
  assert.equal(res.pages[0].status, 'ok');
  assert.equal(res.pages[0].image.cmyk, true);
  assert.deepEqual(res.pages[0].image.bytes, TINY_JPEG);
  assert.match(res.pages[0].note, /CMYK/);
});

test('extractPdfPageImages: xref stream (Flate + PNG Predictor 12) + Object Stream (/Type /ObjStm)', async () => {
  // Objects 1 (Catalog), 2 (Pages), 3 (Page) live inside ObjStm 4 (FlateDecode).
  // Object 5 (Image stream) is a normal uncompressed indirect object.
  // Object 6 is the XRef stream (FlateDecode + PNG Predictor 12 = Up).
  const obj1 = '<< /Type /Catalog /Pages 2 0 R >>';
  const obj2 = '<< /Type /Pages /Kids [3 0 R] /Count 1 >>';
  const obj3 = '<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Im0 5 0 R >> >> >>';
  const bodyStr = `${obj1}\n${obj2}\n${obj3}`;
  const off1 = 0;
  const off2 = obj1.length + 1;
  const off3 = off2 + obj2.length + 1;
  const headerStr = `1 ${off1} 2 ${off2} 3 ${off3}\n`;
  const objStmRaw = enc.encode(headerStr + bodyStr);
  const objStmCompressed = new Uint8Array(zlib.deflateSync(objStmRaw));

  const parts = [enc.encode('%PDF-1.5\n%\x80\x81\x82\x83\n')];
  let cursor = parts[0].byteLength;

  const off4 = cursor;
  const obj4Bytes = concatBytes([
    enc.encode(`4 0 obj\n`),
    makeStreamBody(
      `/Type /ObjStm /N 3 /First ${headerStr.length} /Filter /FlateDecode /Length ${objStmCompressed.byteLength}`,
      objStmCompressed,
    ),
    enc.encode('\nendobj\n'),
  ]);
  parts.push(obj4Bytes);
  cursor += obj4Bytes.byteLength;

  const off5 = cursor;
  const imgObj5 = makeImageObj(5, TINY_JPEG, { width: 1200, height: 900 });
  const obj5Bytes = concatBytes([enc.encode('5 0 obj\n'), imgObj5.body, enc.encode('\nendobj\n')]);
  parts.push(obj5Bytes);
  cursor += obj5Bytes.byteLength;

  const off6 = cursor;
  // Build XRef table rows for objects 0..6 with /W [1 3 1] (5 bytes per entry)
  const rows = [
    [0, 0, 0], // 0: free
    [2, 4, 0], // 1: in ObjStm 4, index 0
    [2, 4, 1], // 2: in ObjStm 4, index 1
    [2, 4, 2], // 3: in ObjStm 4, index 2
    [1, off4, 0], // 4: offset off4
    [1, off5, 0], // 5: offset off5
    [1, off6, 0], // 6: offset off6
  ];
  const rowWidth = 5;
  const rawTable = new Uint8Array(rows.length * rowWidth);
  for (let i = 0; i < rows.length; i++) {
    const [t, f2, f3] = rows[i];
    const base = i * rowWidth;
    rawTable[base] = t;
    rawTable[base + 1] = (f2 >>> 16) & 0xff;
    rawTable[base + 2] = (f2 >>> 8) & 0xff;
    rawTable[base + 3] = f2 & 0xff;
    rawTable[base + 4] = f3 & 0xff;
  }
  // Apply PNG Predictor 12 (Up filter = byte 2 prefix, delta from previous row)
  const predicted = new Uint8Array(rows.length * (rowWidth + 1));
  for (let r = 0; r < rows.length; r++) {
    const dst = r * (rowWidth + 1);
    predicted[dst] = 2; // Up filter
    for (let x = 0; x < rowWidth; x++) {
      const cur = rawTable[r * rowWidth + x];
      const prev = r > 0 ? rawTable[(r - 1) * rowWidth + x] : 0;
      predicted[dst + 1 + x] = (cur - prev) & 0xff;
    }
  }
  const xrefCompressed = new Uint8Array(zlib.deflateSync(predicted));
  const obj6Bytes = concatBytes([
    enc.encode('6 0 obj\n'),
    makeStreamBody(
      `/Type /XRef /Size 7 /W [1 3 1] /Root 1 0 R /Filter /FlateDecode /DecodeParms << /Predictor 12 /Columns 5 >> /Length ${xrefCompressed.byteLength}`,
      xrefCompressed,
    ),
    enc.encode(`\nendobj\nstartxref\n${off6}\n%%EOF\n`),
  ]);
  parts.push(obj6Bytes);

  const pdfBytes = concatBytes(parts);
  const res = await extractPdfPageImages(pdfBytes);
  assert.equal(res.totalPages, 1);
  assert.equal(res.degraded, false);
  assert.equal(res.pages[0].status, 'ok');
  assert.equal(res.pages[0].image.width, 1200);
  assert.deepEqual(res.pages[0].image.bytes, TINY_JPEG);
});

test('extractPdfPageImages: inherited /Resources, image inside Form XObject, and nested /Kids page order', async () => {
  const jpegA = new Uint8Array([0xff, 0xd8, 0x01, 0x01, 0xff, 0xd9]);
  const jpegB = new Uint8Array([0xff, 0xd8, 0x02, 0x02, 0xff, 0xd9]);
  const jpegC = new Uint8Array([0xff, 0xd8, 0x03, 0x03, 0xff, 0xd9]);

  // Tree: RootPages(2) -> [SubPagesA(3), Page3(8)]
  // SubPagesA(3) has inherited /Resources << /XObject << /InheritedImg 10 0 R >> >> and /Kids [Page1(4), Page2(5)]
  // Page1(4) omits /Resources (inherits /InheritedImg -> jpegA)
  // Page2(5) has a Form XObject(6) containing Image(7 -> jpegB)
  // Page3(8) has direct Image(9 -> jpegC)
  const formBody = makeStreamBody(
    `/Type /XObject /Subtype /Form /BBox [0 0 100 100] /Resources << /XObject << /Inner 7 0 R >> >> /Length 0`,
    new Uint8Array(0),
  );

  const { bytes } = buildClassicPdf([
    { num: 1, body: '<< /Type /Catalog /Pages 2 0 R >>' },
    { num: 2, body: '<< /Type /Pages /Kids [3 0 R 8 0 R] /Count 3 >>' },
    {
      num: 3,
      body: '<< /Type /Pages /Parent 2 0 R /Resources << /XObject << /InheritedImg 10 0 R >> >> /Kids [4 0 R 5 0 R] /Count 2 >>',
    },
    { num: 4, body: '<< /Type /Page /Parent 3 0 R >>' },
    { num: 5, body: '<< /Type /Page /Parent 3 0 R /Resources << /XObject << /Fm1 6 0 R >> >> >>' },
    { num: 6, body: formBody },
    makeImageObj(7, jpegB, { width: 500, height: 500 }),
    { num: 8, body: '<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Im3 9 0 R >> >> >>' },
    makeImageObj(9, jpegC, { width: 600, height: 600 }),
    makeImageObj(10, jpegA, { width: 400, height: 400 }),
  ]);

  const res = await extractPdfPageImages(bytes);
  assert.equal(res.totalPages, 3);
  assert.equal(res.pages.length, 3);
  assert.deepEqual(res.pages[0].image.bytes, jpegA);
  assert.deepEqual(res.pages[1].image.bytes, jpegB);
  assert.deepEqual(res.pages[2].image.bytes, jpegC);

  const diag = await inspectPdfPages(bytes);
  assert.equal(diag.pages[1].images[0].insideForm, true);
  assert.equal(diag.pages[2].images[0].insideForm, false);
});

test('extractPdfPageImages: CCITTFaxDecode, JBIG2Decode, JPXDecode, ImageMask -> unsupported_filter; vector-only -> no_raster_image', async () => {
  const dummy = new Uint8Array([1, 2, 3, 4]);
  const { bytes } = buildClassicPdf([
    { num: 1, body: '<< /Type /Catalog /Pages 2 0 R >>' },
    { num: 2, body: '<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R 6 0 R 7 0 R] /Count 5 >>' },
    { num: 3, body: '<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Im 10 0 R >> >> >>' },
    { num: 4, body: '<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Im 11 0 R >> >> >>' },
    { num: 5, body: '<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Im 12 0 R >> >> >>' },
    { num: 6, body: '<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Im 13 0 R >> >> >>' },
    { num: 7, body: '<< /Type /Page /Parent 2 0 R /Resources << >> /Contents 14 0 R >>' },
    makeImageObj(10, dummy, { filter: '/CCITTFaxDecode', colorSpace: '/DeviceGray', bpc: 1 }),
    makeImageObj(11, dummy, { filter: '/JBIG2Decode', colorSpace: '/DeviceGray', bpc: 1 }),
    makeImageObj(12, dummy, { filter: '/JPXDecode', colorSpace: '/DeviceRGB', bpc: 8 }),
    makeImageObj(13, dummy, { filter: '/DCTDecode', extra: '/ImageMask true' }),
    { num: 14, body: makeStreamBody('/Length 12', enc.encode('0 0 m 10 10 l')) },
  ]);

  const res = await extractPdfPageImages(bytes);
  assert.equal(res.totalPages, 5);
  assert.equal(res.pages[0].status, 'unsupported_filter');
  assert.match(res.pages[0].filter, /CCITTFaxDecode/);
  assert.equal(res.pages[1].status, 'unsupported_filter');
  assert.match(res.pages[1].filter, /JBIG2Decode/);
  assert.equal(res.pages[2].status, 'unsupported_filter');
  assert.match(res.pages[2].filter, /JPXDecode/);
  assert.equal(res.pages[3].status, 'unsupported_filter');
  assert.equal(res.pages[3].filter, 'ImageMask');
  assert.equal(res.pages[4].status, 'no_raster_image');
});

test('extractPdfPageImages: FlateDecode 8-bit DeviceRGB wraps into valid PNG (both Predictor 1 and PNG Predictor 12)', async () => {
  // 2x2 RGB pixels (12 bytes)
  const rgbRaw = new Uint8Array([255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255]);
  const flatePlain = new Uint8Array(zlib.deflateSync(rgbRaw));
  // With PNG predictor: prepend filter byte 0 per row (2 rows of 6 bytes -> 14 bytes)
  const scanlined = new Uint8Array([0, 255, 0, 0, 0, 255, 0, 0, 0, 0, 255, 255, 255, 255]);
  const flatePngPred = new Uint8Array(zlib.deflateSync(scanlined));

  const { bytes } = buildClassicPdf([
    { num: 1, body: '<< /Type /Catalog /Pages 2 0 R >>' },
    { num: 2, body: '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>' },
    { num: 3, body: '<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Im1 5 0 R >> >> >>' },
    { num: 4, body: '<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Im2 6 0 R >> >> >>' },
    makeImageObj(5, flatePlain, { width: 2, height: 2, filter: '/FlateDecode', colorSpace: '/DeviceRGB', bpc: 8 }),
    makeImageObj(6, flatePngPred, {
      width: 2,
      height: 2,
      filter: '/FlateDecode',
      colorSpace: '/DeviceRGB',
      bpc: 8,
      extra: '/DecodeParms << /Predictor 12 /Colors 3 /Columns 2 /BitsPerComponent 8 >>',
    }),
  ]);

  const res = await extractPdfPageImages(bytes);
  for (const p of res.pages) {
    assert.equal(p.status, 'ok');
    assert.equal(p.image.mimeType, 'image/png');
    // Verify PNG signature (89 50 4E 47 0D 0A 1A 0A)
    assert.deepEqual([...p.image.bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  }
});

test('extractPdfPageImages: indirect /Length and incremental update with /Prev', async () => {
  const jpegOld = new Uint8Array([0xff, 0xd8, 0x10, 0x10, 0xff, 0xd9]);
  const jpegNew = new Uint8Array([0xff, 0xd8, 0x99, 0x88, 0x77, 0xff, 0xd9]);

  // Base PDF has indirect /Length (object 5) and image object 4 = jpegOld
  const base = buildClassicPdf([
    { num: 1, body: '<< /Type /Catalog /Pages 2 0 R >>' },
    { num: 2, body: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
    { num: 3, body: '<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Im1 4 0 R >> >> >>' },
    makeImageObj(4, jpegOld, { width: 300, height: 300, lengthExpr: '5 0 R' }),
    { num: 5, body: String(jpegOld.byteLength) },
  ]);

  // First verify base PDF with indirect /Length
  const baseRes = await extractPdfPageImages(base.bytes);
  assert.deepEqual(baseRes.pages[0].image.bytes, jpegOld);

  // Append an incremental update replacing object 4 (with jpegNew) and object 5 (new length)
  const off4New = base.bytes.byteLength;
  const obj4New = concatBytes([
    enc.encode('4 0 obj\n'),
    makeImageObj(4, jpegNew, { width: 300, height: 300, lengthExpr: '5 0 R' }).body,
    enc.encode('\nendobj\n'),
  ]);
  const off5New = off4New + obj4New.byteLength;
  const obj5New = enc.encode(`5 0 obj\n${jpegNew.byteLength}\nendobj\n`);
  const xref2Off = off5New + obj5New.byteLength;
  const xref2 = enc.encode(
    `xref\n4 2\n${String(off4New).padStart(10, '0')} 00000 n \n${String(off5New).padStart(10, '0')} 00000 n \n` +
      `trailer\n<< /Size 6 /Root 1 0 R /Prev ${base.xrefOffset} >>\nstartxref\n${xref2Off}\n%%EOF\n`,
  );

  const updatedPdf = concatBytes([base.bytes, obj4New, obj5New, xref2]);
  const updatedRes = await extractPdfPageImages(updatedPdf);
  assert.equal(updatedRes.degraded, false);
  assert.equal(updatedRes.pages[0].status, 'ok');
  assert.deepEqual(updatedRes.pages[0].image.bytes, jpegNew);
});

test('extractPdfPageImages: linear scan fallback marks degraded when startxref is corrupt', async () => {
  const { bytes } = buildClassicPdf([
    { num: 1, body: '<< /Type /Catalog /Pages 2 0 R >>' },
    { num: 2, body: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
    { num: 3, body: '<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Im1 4 0 R >> >> >>' },
    makeImageObj(4, TINY_JPEG, { width: 400, height: 300 }),
  ]);
  // Truncate off the xref table & trailer so linear scan fallback must kick in
  const cut = new TextDecoder('latin1').decode(bytes).lastIndexOf('xref');
  const broken = bytes.subarray(0, cut);

  const res = await extractPdfPageImages(broken);
  assert.equal(res.degraded, true);
  assert.equal(res.pages[0].status, 'ok');
  assert.deepEqual(res.pages[0].image.bytes, TINY_JPEG);
});

test('extractPdfPageImages: corrupt file throws PdfError, oversized image -> too_large, page/depth limits enforced', async () => {
  await assert.rejects(() => extractPdfPageImages(enc.encode('not a pdf at all')), PdfError);
  await assert.rejects(() => extractPdfPageImages(enc.encode('%PDF-1.4\ngarbage without catalog')), PdfError);

  // Oversized image -> too_large
  const bigFakeJpeg = new Uint8Array(2048);
  bigFakeJpeg[0] = 0xff;
  bigFakeJpeg[1] = 0xd8;
  const { bytes: oversizedPdf } = buildClassicPdf([
    { num: 1, body: '<< /Type /Catalog /Pages 2 0 R >>' },
    { num: 2, body: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
    { num: 3, body: '<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Im1 4 0 R >> >> >>' },
    makeImageObj(4, bigFakeJpeg, { width: 2000, height: 2000 }),
  ]);
  const tooLargeRes = await extractPdfPageImages(oversizedPdf, { maxImageBytes: 1024 });
  assert.equal(tooLargeRes.pages[0].status, 'too_large');
  assert.equal(tooLargeRes.pages[0].imageBytes, 2048);

  // Page walk limit (5 pages in PDF, cap walked to 2)
  const pageObjs = [
    { num: 1, body: '<< /Type /Catalog /Pages 2 0 R >>' },
    { num: 2, body: '<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R 6 0 R 7 0 R] /Count 5 >>' },
    { num: 3, body: '<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Im 8 0 R >> >> >>' },
    { num: 4, body: '<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Im 8 0 R >> >> >>' },
    { num: 5, body: '<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Im 8 0 R >> >> >>' },
    { num: 6, body: '<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Im 8 0 R >> >> >>' },
    { num: 7, body: '<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Im 8 0 R >> >> >>' },
    makeImageObj(8, TINY_JPEG, { width: 100, height: 100 }),
  ];
  const { bytes: fivePagePdf } = buildClassicPdf(pageObjs);
  const cappedPages = await extractPdfPageImages(fivePagePdf, { maxPagesWalked: 2 });
  assert.equal(cappedPages.totalPages, 5);
  assert.equal(cappedPages.pages.length, 2);

  // Depth limit: 4 nested /Pages levels with maxTreeDepth: 2 stops before reaching the leaf page
  const deepPdf = buildClassicPdf([
    { num: 1, body: '<< /Type /Catalog /Pages 2 0 R >>' },
    { num: 2, body: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
    { num: 3, body: '<< /Type /Pages /Parent 2 0 R /Kids [4 0 R] /Count 1 >>' },
    { num: 4, body: '<< /Type /Pages /Parent 3 0 R /Kids [5 0 R] /Count 1 >>' },
    { num: 5, body: '<< /Type /Page /Parent 4 0 R /Resources << /XObject << /Im 6 0 R >> >> >>' },
    makeImageObj(6, TINY_JPEG, { width: 100, height: 100 }),
  ]).bytes;
  const depthStopped = await extractPdfPageImages(deepPdf, { maxTreeDepth: 2 });
  assert.equal(depthStopped.pages.length, 0);
  const depthOk = await extractPdfPageImages(deepPdf, { maxTreeDepth: 5 });
  assert.equal(depthOk.pages.length, 1);
});

test('splitMarkdownPages: splits toMarkdown page headings and flags near-empty pages accurately', () => {
  const emptyScanned = [
    '# Week_10.pdf',
    '## Contents',
    '### Page 1',
    '',
    '### Page 2',
    '   12  ',
    '### Page 3',
    'This page has plenty of real typed text explaining eigenvalues and eigenvectors.',
  ].join('\n');

  const res = splitMarkdownPages(emptyScanned);
  assert.equal(res.split, true);
  assert.equal(res.preamble, '# Week_10.pdf\n## Contents');
  assert.equal(res.pages.length, 3);
  assert.equal(res.pages[0].page, 1);
  assert.equal(res.pages[0].nonWhitespaceChars, 0);
  assert.equal(res.pages[0].nearEmpty, true);
  assert.equal(res.pages[1].page, 2);
  assert.equal(res.pages[1].nonWhitespaceChars, 2);
  assert.equal(res.pages[1].nearEmpty, true);
  assert.equal(res.pages[2].page, 3);
  assert.ok(res.pages[2].nonWhitespaceChars >= NEAR_EMPTY_PAGE_CHARS);
  assert.equal(res.pages[2].nearEmpty, false);

  // Unsplit markdown (no page headings)
  const plain = splitMarkdownPages('# Syllabus\nJust plain text without page markers.');
  assert.equal(plain.split, false);
  assert.equal(plain.pages.length, 0);

  // Base64 helper matches Buffer.from(...).toString('base64')
  assert.equal(bytesToBase64(TINY_JPEG), Buffer.from(TINY_JPEG).toString('base64'));
});

test('nonWhitespaceLength: matches reference character-by-character count across ASCII and Unicode whitespace', () => {
  const reference = (s) => {
    let n = 0;
    for (let i = 0; i < s.length; i++) {
      if (!/\s/.test(s[i])) n++;
    }
    return n;
  };
  const samples = [
    '',
    '   \t\r\n\f\v  ',
    '\u00a0\u2003\u202f\u3000\ufeff',
    '  Merhaba\tDünya\r\n\u00a0∫x²dx\u2003=\u202f1/3\u3000!\ufeff ',
    'Introduction\r\n\t\u00a0Questions?',
    'abc 123\u2028def\u2029ghi',
  ];
  for (const s of samples) {
    assert.equal(nonWhitespaceLength(s), reference(s), `mismatch on ${JSON.stringify(s)}`);
  }
  assert.equal(nonWhitespaceLength('  Merhaba\tDünya\r\n\u00a0! '), 13);
});
