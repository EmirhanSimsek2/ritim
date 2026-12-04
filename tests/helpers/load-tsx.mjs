// Bileşen testleri için ortak .tsx/.ts yükleyicisi (Vite'sız, node --test içinde).
//
// Kullanım:
//   import { loadComponent } from './helpers/load-tsx.mjs';
//   const { default: NotesView } = loadComponent('../src/notes/NotesView.tsx', import.meta.url, {
//     './NoteEditor': { default: () => null },   // ağır/tembel modülü yer tutucuyla değiştir
//   });
//
// Kurallar:
// - `mocks` anahtarları, yüklenen dosyanın içindeki içe aktarma yazımıyla birebir aynıdır.
// - Eşlemede olmayan yerel içe aktarmalar (./X, ../X) diskteki .tsx/.ts dosyasından derlenip yüklenir.
//   Bu yüzden bileşene yeni bir yerel modül eklemek testi "Cannot find module" ile çökertmez.
// - `.css` içe aktarmaları boş nesne döner; paketler (react, lucide-react…) normal require ile gelir.
// - Yeni testte bu yükleyicinin kopyasını yazma; burayı kullan.
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const localModules = new Map();

function resolveLocal(name, fromUrl) {
  for (const suffix of ['', '.tsx', '.ts', '/index.tsx', '/index.ts']) {
    const url = new URL(name + suffix, fromUrl);
    if (/\.(tsx?|mjs|js)$/.test(url.pathname) && existsSync(url)) return url;
  }
  return null;
}

export function loadComponent(relPath, fromUrl, mocks = {}) {
  const fileUrl = new URL(relPath, fromUrl);
  const compiled = ts.transpileModule(readFileSync(fileUrl, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };
  const customRequire = (name) => {
    if (Object.hasOwn(mocks, name)) return mocks[name];
    if (name.endsWith('.css')) return {};
    if (name.startsWith('.')) {
      const local = resolveLocal(name, fileUrl);
      if (local) {
        if (!localModules.has(local.href)) {
          localModules.set(local.href, loadComponent(local.href, local.href));
        }
        return localModules.get(local.href);
      }
    }
    return require(name);
  };
  new Function('require', 'module', 'exports', compiled.outputText)(
    customRequire,
    mod,
    mod.exports,
  );
  return mod.exports;
}
