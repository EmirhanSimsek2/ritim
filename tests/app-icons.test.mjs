import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const publicFile = (name) => fileURLToPath(new URL(`../public/${name}`, import.meta.url));
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function pngDimensions(path) {
  const buf = readFileSync(path);
  assert.ok(buf.subarray(0, 8).equals(PNG_MAGIC), `${path} must be a valid PNG`);
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

test('favicon.svg uses Ritim gray-green palette and icons match required sizes', () => {
  const svg = readFileSync(publicFile('favicon.svg'), 'utf8');
  assert.match(svg, /viewBox="0 0 64 64"/);
  assert.match(svg, /#486b51/i);
  assert.match(svg, /#f6f8f5/i);
  assert.match(svg, /#a4c5ac/i);

  assert.deepEqual(pngDimensions(publicFile('apple-touch-icon.png')), { width: 180, height: 180 });
  assert.deepEqual(pngDimensions(publicFile('icon-192.png')), { width: 192, height: 192 });
  assert.deepEqual(pngDimensions(publicFile('icon-512.png')), { width: 512, height: 512 });
  assert.deepEqual(pngDimensions(publicFile('icon-maskable.png')), { width: 512, height: 512 });
});

test('index.html and manifest.webmanifest reference v=ritim-3 icons', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /href="\/favicon\.svg\?v=ritim-3"/);
  assert.match(html, /href="\/apple-touch-icon\.png\?v=ritim-3"/);

  const manifest = JSON.parse(readFileSync(publicFile('manifest.webmanifest'), 'utf8'));
  const iconSrcs = manifest.icons.map((i) => `${i.src}:${i.sizes}:${i.purpose}`);
  assert.deepEqual(iconSrcs, [
    '/icon-192.png?v=ritim-3:192x192:any',
    '/icon-512.png?v=ritim-3:512x512:any',
    '/icon-maskable.png?v=ritim-3:512x512:maskable',
  ]);
});
