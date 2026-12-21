import sharp from 'sharp';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

// Keep all raster install icons derived from the vector brand mark (sage gray-green #486b51).
const publicDir = new URL('../public/', import.meta.url);
const vector = await readFile(new URL('favicon.svg', publicDir));

for (const [name, size, opaque] of [
  ['icon-192.png', 192, false],
  ['icon-512.png', 512, false],
  ['icon-maskable.png', 512, true],
  ['apple-touch-icon.png', 180, true],
]) {
  let pipeline = sharp(vector, { density: 768 }).resize(size, size);
  if (opaque) {
    pipeline = pipeline.flatten({ background: '#486b51' });
  }
  await pipeline.png().toFile(fileURLToPath(new URL(name, publicDir)));
  console.log(name + ': ' + size + 'x' + size);
}
