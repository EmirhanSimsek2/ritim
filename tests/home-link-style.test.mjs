import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

// Hata: ana sayfadaki kısayol kartının (.habit-home-link) stili yalnızca tembel yüklenen habits.css'teydi;
// Alışkanlıklar sayfası açılmadan kart stilsiz kalıyor, ikon / metin / ok alt alta diziliyordu.
test('Ana sayfa kısayol kartı stili ilk açılışta yüklenen bir stil dosyasında', () => {
  const main = read('../src/main.tsx');
  const eager = [...main.matchAll(/import '\.\/([\w-]+\.css)';/g)].map((match) => match[1]);
  assert.ok(eager.includes('workspace.css'));
  const defined = eager.filter((file) => /(^|\})\s*\.habit-home-link\s*\{[^}]*display:\s*flex/m.test(read(`../src/${file}`)));
  assert.deepEqual(defined, ['workspace.css']);
  assert.match(read('../src/Tracker.tsx'), /className="habit-home-link planner-home-link"/);
});
