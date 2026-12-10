// src/ altındaki modüllerin statik import grafiği (TS AST). Dosya bölünse/taşınsa da çalışır:
// belirli bir dosyanın metnine değil, gerçek import ilişkilerine bakar.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

export const SRC_DIR = fileURLToPath(new URL('../../src/', import.meta.url));
const EXTENSIONS = ['', '.ts', '.tsx', '/index.ts', '/index.tsx'];

function resolveLocal(fromFile, specifier) {
  if (!specifier.startsWith('.')) return null; // npm paketleri grafiğe girmez
  const base = resolve(dirname(fromFile), specifier);
  for (const ext of EXTENSIONS) {
    const candidate = base + ext;
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  throw Error(`Çözülemeyen import: ${specifier} (${relative(SRC_DIR, fromFile)})`);
}

const isTypeOnlyImport = (node) => {
  const clause = node.importClause;
  if (!clause) return false; // `import './x.css'` yan etkili importtur
  if (clause.isTypeOnly) return true;
  const bindings = clause.namedBindings;
  return !clause.name && !!bindings && ts.isNamedImports(bindings) && bindings.elements.length > 0
    && bindings.elements.every((el) => el.isTypeOnly);
};

const cache = new Map();
/**
 * Bir modülün statik (değer) ve dinamik `import()` bağımlılıkları (mutlak yollar) ve
 * statik değer olarak içe aktardığı npm paketleri: `{ specifier, names }`.
 */
export function moduleImports(file) {
  if (cache.has(file)) return cache.get(file);
  const result = { static: [], dynamic: [], packages: [] };
  if (/\.(ts|tsx)$/.test(file)) {
    const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true,
      file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const visit = (node) => {
      if (ts.isImportDeclaration(node) && !isTypeOnlyImport(node)) {
        const specifier = node.moduleSpecifier.text;
        const target = resolveLocal(file, specifier);
        if (target) result.static.push(target);
        else {
          const clause = node.importClause;
          const names = [
            ...(clause?.name ? ['default'] : []),
            ...(clause?.namedBindings && ts.isNamedImports(clause.namedBindings)
              ? clause.namedBindings.elements.map((el) => (el.propertyName ?? el.name).text)
              : []),
          ];
          result.packages.push({ specifier, names });
        }
      } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && !node.isTypeOnly) {
        const target = resolveLocal(file, node.moduleSpecifier.text);
        if (target) result.static.push(target);
      } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        const [arg] = node.arguments;
        if (arg && ts.isStringLiteralLike(arg)) {
          const target = resolveLocal(file, arg.text);
          if (target) result.dynamic.push(target);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  cache.set(file, result);
  return result;
}

/** Girişten yalnızca statik importlarla ulaşılan modüller (ilk yükleme paketi). */
export function staticClosure(entry) {
  const seen = new Set();
  const stack = [entry];
  while (stack.length) {
    const file = stack.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    stack.push(...moduleImports(file).static);
  }
  return seen;
}

/** Kümedeki modüllerin `import()` ile tembel yüklediği hedefler. */
export function dynamicTargets(files) {
  return new Set([...files].flatMap((file) => moduleImports(file).dynamic));
}

/** src/ altındaki tüm .ts/.tsx modülleri (bildirim dosyaları hariç). */
export function allSourceFiles(dir = SRC_DIR) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return allSourceFiles(full);
    return /\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts') ? [full] : [];
  });
}

export const srcPath = (rel) => join(SRC_DIR, rel);
export const srcRel = (file) => relative(SRC_DIR, file).replace(/\\/g, '/');
