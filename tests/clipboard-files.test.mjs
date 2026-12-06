import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import {
  acceptImages,
  acceptImagesAndPdf,
  filesFromClipboardData,
  handlePasteEvent,
  namePastedFile,
  readClipboardFiles,
  registerPasteTarget,
} from '../src/lib/clipboard-files.ts';

const NOW = Date.UTC(2026, 11, 6, 18, 35, 1);
const png = (name = 'image.png') => new File([new Uint8Array([137, 80, 78, 71])], name, { type: 'image/png' });

test('namePastedFile: adsız pano görseline tarihli ad ve doğru uzantı', () => {
  assert.equal(namePastedFile(new Blob(['x'], { type: 'image/png' }), 0, NOW).name, 'pano-20261206183501.png');
  assert.equal(namePastedFile(new Blob(['x'], { type: 'image/jpeg' }), 2, NOW).name, 'pano-20261206183501-3.jpg');
  assert.equal(namePastedFile(new Blob(['x'], { type: 'application/pdf' }), 0, NOW).type, 'application/pdf');
});

test('filesFromClipboardData: files yoksa items okunur, "image.png" yeniden adlandırılır, gerçek ad korunur, tür süzülür', () => {
  const fromFiles = filesFromClipboardData(
    { files: [png('fatura.png'), new File(['x'], 'not.txt', { type: 'text/plain' })], items: [], types: ['Files'] },
    acceptImages,
  );
  assert.deepEqual(fromFiles.map((f) => f.name), ['fatura.png']);

  const fromItems = filesFromClipboardData(
    { files: [], items: [{ kind: 'file', type: 'image/png', getAsFile: () => png() }, { kind: 'string', type: 'text/html' }], types: ['Files'] },
    acceptImages,
  );
  assert.equal(fromItems.length, 1);
  assert.match(fromItems[0].name, /^pano-\d{14}\.png$/);

  const pdf = new File(['%PDF'], 'siparis.pdf', { type: 'application/pdf' });
  assert.equal(filesFromClipboardData({ files: [pdf], items: [], types: ['Files'] }, acceptImages).length, 0);
  assert.equal(filesFromClipboardData({ files: [pdf], items: [], types: ['Files'] }, acceptImagesAndPdf).length, 1);
  assert.deepEqual(filesFromClipboardData(null, acceptImages), []);
});

test('readClipboardFiles: desteklenmiyor / izin yok / boş / görsel okunur', async () => {
  assert.deepEqual(await readClipboardFiles(acceptImages, undefined), { ok: false, reason: 'unsupported' });
  assert.deepEqual(await readClipboardFiles(acceptImages, {}), { ok: false, reason: 'unsupported' });
  const denied = { read: async () => { throw new DOMException('no', 'NotAllowedError'); } };
  assert.deepEqual(await readClipboardFiles(acceptImages, denied), { ok: false, reason: 'denied' });
  const textOnly = { read: async () => [{ types: ['text/plain'], getType: async () => new Blob(['x'], { type: 'text/plain' }) }] };
  assert.deepEqual(await readClipboardFiles(acceptImages, textOnly), { ok: false, reason: 'empty' });
  const withImage = {
    read: async () => [
      { types: ['text/html', 'image/png'], getType: async (type) => new Blob(['img'], { type }) },
      { types: ['image/jpeg'], getType: async (type) => new Blob(['img2'], { type }) },
    ],
  };
  const result = await readClipboardFiles(acceptImages, withImage, NOW);
  assert.equal(result.ok, true);
  assert.deepEqual(result.files.map((f) => [f.name, f.type]), [
    ['pano-20261206183501.png', 'image/png'],
    ['pano-20261206183501-2.jpg', 'image/jpeg'],
  ]);
});

test('Yapıştırma yönlendirmesi: en üstteki modal kazanır, metin kutusundaki metin bozulmaz, Excalidraw\'a karışılmaz', () => {
  const win = new Window({ url: 'http://localhost/' });
  const prevDocument = globalThis.document;
  globalThis.document = win.document;
  const doc = win.document;
  doc.body.innerHTML = `
    <section id="note"><div id="note-root"></div><div contenteditable="true" id="editor"></div></section>
    <div class="excalidraw"><canvas id="canvas"></canvas></div>`;
  const received = [];
  const offNote = registerPasteTarget({
    accept: acceptImagesAndPdf,
    scope: () => doc.getElementById('note-root'),
    onFiles: (files) => received.push(['note', files.length]),
  });
  const paste = (target, { files = [png()], types = ['Files'] } = {}) => {
    let prevented = false;
    const handled = handlePasteEvent({
      target,
      clipboardData: { files, items: [], types },
      preventDefault: () => { prevented = true; },
      stopPropagation: () => {},
    });
    return { handled, prevented };
  };
  try {
    // Not açıkken editöre ekran görüntüsü yapıştırmak → ek olur ve editöre gitmez.
    assert.deepEqual(paste(doc.getElementById('editor')), { handled: true, prevented: true });
    assert.deepEqual(received.at(-1), ['note', 1]);
    // Word'den metin + görsel → metin editöre gider.
    assert.equal(paste(doc.getElementById('editor'), { types: ['text/plain', 'Files'] }).handled, false);
    // Panoda dosya yoksa normal yapıştırma sürer.
    assert.equal(paste(doc.body, { files: [], types: ['text/plain'] }).handled, false);
    // Excalidraw kendi yapıştırmasını yönetir.
    assert.equal(paste(doc.getElementById('canvas')).handled, false);

    // Modal açılınca yalnızca modalın içindeki hedef alır; nota eklenmez.
    const modal = doc.createElement('div');
    modal.setAttribute('aria-modal', 'true');
    modal.innerHTML = '<div id="bulk-root"><textarea id="list"></textarea></div>';
    doc.body.appendChild(modal);
    const offBulk = registerPasteTarget({
      accept: acceptImages,
      scope: () => doc.getElementById('bulk-root'),
      onFiles: (files) => received.push(['bulk', files.length]),
    });
    assert.equal(paste(doc.getElementById('list')).handled, true);
    assert.deepEqual(received.at(-1), ['bulk', 1]);
    offBulk();
    // Modal hâlâ açık ama hedefi yok → alttaki not da almaz.
    assert.equal(paste(doc.body).handled, false);
    modal.remove();
    assert.equal(paste(doc.body).handled, true);
    assert.deepEqual(received.at(-1), ['note', 1]);
  } finally {
    offNote();
    globalThis.document = prevDocument;
    win.close();
  }
});
