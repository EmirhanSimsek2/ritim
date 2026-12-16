import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractPptxText,
  extractDrawingMlText,
  decodeXmlEntities,
  PptxError,
  MAX_ENTRY_INFLATED_BYTES,
} from '../worker/pptx-text.ts';

const enc = new TextEncoder();

async function deflateRaw(data) {
  const cs = new CompressionStream('deflate-raw');
  const writer = cs.writable.getWriter();
  const reader = cs.readable.getReader();
  const writeDone = (async () => {
    await writer.write(data);
    await writer.close();
  })();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  await writeDone;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.byteLength;
  }
  return out;
}

/** Builds a minimal valid ZIP archive from `{ name, data, method: 0 | 8, fakeUncompressedSize? }` entries. */
async function buildZip(entries) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = enc.encode(entry.name);
    const raw = typeof entry.data === 'string' ? enc.encode(entry.data) : entry.data;
    const method = entry.method ?? 0;
    const compressed = method === 8 ? await deflateRaw(raw) : raw;
    const uncompressedSize = entry.fakeUncompressedSize ?? raw.byteLength;

    const lfh = new Uint8Array(30 + nameBytes.byteLength);
    const lv = new DataView(lfh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, method, true);
    lv.setUint32(18, compressed.byteLength, true);
    lv.setUint32(22, uncompressedSize, true);
    lv.setUint16(26, nameBytes.byteLength, true);
    lfh.set(nameBytes, 30);

    const cd = new Uint8Array(46 + nameBytes.byteLength);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, method, true);
    cv.setUint32(20, compressed.byteLength, true);
    cv.setUint32(24, uncompressedSize, true);
    cv.setUint16(28, nameBytes.byteLength, true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);

    localParts.push(lfh, compressed);
    cdParts.push(cd);
    offset += lfh.byteLength + compressed.byteLength;
  }

  const cdSize = cdParts.reduce((s, p) => s + p.byteLength, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);

  const all = [...localParts, ...cdParts, eocd];
  const total = all.reduce((s, p) => s + p.byteLength, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const part of all) {
    out.set(part, pos);
    pos += part.byteLength;
  }
  return out;
}

test('extractPptxText: stored + deflated slides, numeric ordering (slide2 before slide10), paragraphs, entities, notes', async () => {
  const slide10Xml = `<?xml version="1.0" encoding="UTF-8"?>
    <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
           xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
      <p:cSld><p:spTree><p:sp><p:txBody>
        <a:p><a:r><a:t>Chapter 10: </a:t></a:r><a:r><a:t>Signals &amp; Systems</a:t></a:r></a:p>
        <a:p><a:r><a:t>x &lt; y &amp;&amp; y &gt; 0 &quot;ok&quot; &apos;s&apos; &#8212; &#x2192;</a:t></a:r></a:p>
      </p:txBody></p:sp></p:spTree></p:cSld>
    </p:sld>`;

  const slide2Xml = `<?xml version="1.0" encoding="UTF-8"?>
    <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
           xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
      <p:cSld><p:spTree><p:sp><p:txBody>
        <a:p><a:r><a:t xml:space="preserve">Intro </a:t></a:r><a:r><a:t>Slide</a:t></a:r></a:p>
        <a:p><a:r><a:t>Line A</a:t></a:r><a:br/><a:r><a:t>Line B</a:t></a:r></a:p>
      </p:txBody></p:sp></p:spTree></p:cSld>
    </p:sld>`;

  const notes2Xml = `<?xml version="1.0" encoding="UTF-8"?>
    <p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
             xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
      <p:cSld><p:spTree><p:sp><p:txBody>
        <a:p><a:r><a:t>Remember to cover Fourier transform.</a:t></a:r></a:p>
      </p:txBody></p:sp></p:spTree></p:cSld>
    </p:notes>`;

  // Deliberately place slide10 before slide2 in the ZIP, mix stored (0) and deflate (8).
  const zip = await buildZip([
    { name: 'ppt/slides/slide10.xml', data: slide10Xml, method: 8 },
    { name: 'ppt/media/image1.png', data: new Uint8Array([1, 2, 3, 4]), method: 0 },
    { name: 'ppt/slides/slide2.xml', data: slide2Xml, method: 0 },
    { name: 'ppt/notesSlides/notesSlide2.xml', data: notes2Xml, method: 8 },
  ]);

  const res = await extractPptxText(zip);
  assert.equal(res.slideCount, 2);
  assert.equal(res.truncated, false);

  const idx2 = res.text.indexOf('--- Slide 2 ---');
  const idx10 = res.text.indexOf('--- Slide 10 ---');
  assert.ok(idx2 >= 0 && idx10 > idx2, 'slide 2 must come before slide 10');
  assert.ok(res.text.includes('Intro Slide\nLine A\nLine B'));
  assert.ok(res.text.includes('Notes:\nRemember to cover Fourier transform.'));
  assert.ok(res.text.includes('Chapter 10: Signals & Systems'));
  assert.ok(res.text.includes(`x < y && y > 0 "ok" 's' — →`));
});

test('decodeXmlEntities decodes in a single pass without double-unescaping', () => {
  assert.equal(decodeXmlEntities('&amp;lt;tag&amp;gt;'), '&lt;tag&gt;');
  assert.equal(extractDrawingMlText('<a:p><a:t>A</a:t><a:t>B</a:t></a:p><a:p><a:t>C</a:t></a:p>'), 'AB\nC');
});

test('extractPptxText: corrupt ZIP and unsupported compression throw clean PptxError', async () => {
  await assert.rejects(() => extractPptxText(enc.encode('not a zip file at all')), PptxError);
  await assert.rejects(() => extractPptxText(new Uint8Array(10)), PptxError);

  const badMethodZip = await buildZip([{ name: 'ppt/slides/slide1.xml', data: '<a:p><a:t>Hi</a:t></a:p>', method: 99 }]);
  await assert.rejects(() => extractPptxText(badMethodZip), PptxError);
});

test('extractPptxText: inflated-size zip-bomb guard triggers even when header lies about uncompressedSize', async () => {
  // 5.5 MiB of repeating XML inflates over the 5 MiB per-entry cap while compressing to ~6 KB.
  const payload = `<a:p><a:t>${'A'.repeat(MAX_ENTRY_INFLATED_BYTES + 512 * 1024)}</a:t></a:p>`;
  const bombZip = await buildZip([
    { name: 'ppt/slides/slide1.xml', data: '<a:p><a:t>Safe slide</a:t></a:p>', method: 0 },
    { name: 'ppt/slides/slide2.xml', data: payload, method: 8, fakeUncompressedSize: 100 },
  ]);

  const res = await extractPptxText(bombZip);
  assert.equal(res.truncated, true);
  assert.ok(res.text.includes('--- Slide 1 ---'));
  assert.ok(res.text.includes('Safe slide'));
  assert.ok(!res.text.includes('--- Slide 2 ---'));
});

test('extractPptxText: entry-count and total-inflated limits mark truncated and stop safely', async () => {
  const entries = [
    { name: 'ppt/slides/slide1.xml', data: `<a:p><a:t>${'X'.repeat(400)}</a:t></a:p>`, method: 8 },
    { name: 'ppt/slides/slide2.xml', data: `<a:p><a:t>${'Y'.repeat(400)}</a:t></a:p>`, method: 8 },
    { name: 'ppt/slides/slide3.xml', data: `<a:p><a:t>${'Z'.repeat(400)}</a:t></a:p>`, method: 8 },
  ];
  const zip = await buildZip(entries);

  const totalCapped = await extractPptxText(zip, { maxTotalBytes: 600 });
  assert.equal(totalCapped.truncated, true);
  assert.ok(totalCapped.text.includes('--- Slide 1 ---'));
  assert.ok(!totalCapped.text.includes('--- Slide 3 ---'));

  const entryCapped = await extractPptxText(zip, { maxEntries: 2 });
  assert.equal(entryCapped.truncated, true);
  assert.equal(entryCapped.slideCount, 2);
});

test('extractPptxText: resolves speaker notes via slideN.xml.rels when slide and notes numbers differ', async () => {
  const slide1Rels = `<?xml version="1.0" encoding="UTF-8"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide5.xml"/>
    </Relationships>`;
  const slide2Rels = `<?xml version="1.0" encoding="UTF-8"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
    </Relationships>`;

  const zip = await buildZip([
    { name: 'ppt/slides/slide1.xml', data: '<a:p><a:t>First</a:t></a:p>', method: 0 },
    { name: 'ppt/slides/_rels/slide1.xml.rels', data: slide1Rels, method: 8 },
    { name: 'ppt/slides/slide2.xml', data: '<a:p><a:t>Second</a:t></a:p>', method: 0 },
    { name: 'ppt/slides/_rels/slide2.xml.rels', data: slide2Rels, method: 0 },
    { name: 'ppt/notesSlides/notesSlide5.xml', data: '<a:p><a:t>Linked note for slide 1</a:t></a:p>', method: 8 },
    { name: 'ppt/notesSlides/notesSlide2.xml', data: '<a:p><a:t>Unreferenced note</a:t></a:p>', method: 0 },
  ]);

  const res = await extractPptxText(zip);
  assert.equal(res.slideCount, 2);
  assert.ok(res.text.includes('--- Slide 1 ---\nFirst\nNotes:\nLinked note for slide 1'));
  assert.ok(!res.text.includes('Unreferenced note'), 'slide 2 rels has no notesSlide link and must not attach notesSlide2');
});
