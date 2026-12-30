#!/usr/bin/env node
// R2 medya yedeği (not ekleri + ders fotoğrafları) — yalnızca Node 24 yerleşik modülleri.
//   npm run backup:media                 → artımlı indirme (varsayılan klasör aşağıda)
//   npm run backup:media -- --dry-run    → hiçbir şey indirmeden özet
//   npm run backup:media -- --out D:\yedek\media
// Kimlik: RITIM_URL + RITIM_LOGIN_KEY (veya tarayıcıdan alınan RITIM_SESSION çerez değeri) çevre değişkenleri;
// yoksa terminalden sorulur (anahtar ekrana yazılmaz). Anahtar ve oturum asla diske/log'a yazılmaz.
// Yalnızca okur: sunucuda hiçbir şeyi değiştirmez (giriş/çıkış dışında), yerelde hiçbir dosyayı silmez.
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

export const DEFAULT_OUT = 'C:\\Projects\\Bireysel\\yedekler\\ritim-yedekler\\media';
export const MANIFEST_PATH = '/api/backup/media-manifest';
export const LOCAL_MANIFEST = 'manifest.json';
const COOKIE_NAME = 'ritim_session';
const ID_RE = /^[a-z0-9-]{8,64}$/;
const SAFE_SEGMENT_RE = /^[A-Za-z0-9_-]{1,60}$/;
const SESSION_RE = /^[a-f0-9]{64}$/;
const MB = 1024 * 1024;
const MAX_FILE_BYTES = 100 * MB; // Sunucu sınırı 25 MB; bozuk manifestte belleği taşırmamak için üst tavan.
const EXT = {
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

export class FatalError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

export function parseArgs(argv) {
  const opts = { out: DEFAULT_OUT, dryRun: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--out') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new FatalError('--out bir klasör yolu bekliyor.', 'bad_args');
      opts.out = value;
    } else if (arg.startsWith('--out=')) {
      const value = arg.slice('--out='.length);
      if (!value) throw new FatalError('--out bir klasör yolu bekliyor.', 'bad_args');
      opts.out = value;
    } else throw new FatalError(`Bilinmeyen seçenek: ${arg}`, 'bad_args');
  }
  opts.out = resolve(opts.out);
  return opts;
}

/** Yalnız https (yerel geliştirme için http://localhost) kabul edilir: giriş anahtarı düz metin ağda gitmesin. */
export function normalizeBaseUrl(raw) {
  let url;
  try {
    url = new URL(String(raw ?? '').trim());
  } catch {
    throw new FatalError('RITIM_URL geçerli bir adres değil (ör. https://ritim.example.workers.dev).', 'bad_url');
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local))
    throw new FatalError('RITIM_URL https:// ile başlamalı (yalnız localhost için http:// olabilir).', 'bad_url');
  return url.origin;
}

export const extFor = (mime) => EXT[mime] ?? 'bin';

/**
 * Sunucu manifestini doğrular ve yerel dosya yollarını kimlikten türetir. İndirme yolu sunucunun döndürdüğü
 * `path` alanından değil kimlikten kurulur: bozuk/kötü niyetli bir yanıt başka adrese veya klasör dışına yönlendiremez.
 */
export function normalizeManifest(json) {
  if (!json || typeof json !== 'object' || !Array.isArray(json.media) || !Array.isArray(json.coursePhotos))
    throw new FatalError('Sunucudan geçerli bir medya listesi alınamadı.', 'bad_manifest');
  const items = [];
  const invalid = [];
  const validBytes = (n) => Number.isSafeInteger(n) && n >= 0 && n <= MAX_FILE_BYTES;
  for (const m of json.media) {
    if (!m || !ID_RE.test(m.id) || !validBytes(m.bytes)) {
      invalid.push({ type: 'media', id: String(m?.id ?? '?') });
      continue;
    }
    items.push({
      type: 'media',
      id: m.id,
      bytes: m.bytes,
      mime: String(m.mime ?? ''),
      url: `/api/media/${m.id}`,
      file: `notes/${m.id}.${extFor(m.mime)}`,
      meta: { noteId: m.noteId ?? null, kind: m.kind ?? null, createdAt: m.createdAt ?? null },
    });
  }
  for (const p of json.coursePhotos) {
    if (!p || !ID_RE.test(p.id) || !validBytes(p.bytes)) {
      invalid.push({ type: 'coursePhoto', id: String(p?.id ?? '?') });
      continue;
    }
    const course = SAFE_SEGMENT_RE.test(p.courseId) ? p.courseId : '_';
    const week = Number.isInteger(p.week) && p.week >= 0 && p.week <= 99 ? p.week : 0;
    items.push({
      type: 'coursePhoto',
      id: p.id,
      bytes: p.bytes,
      mime: String(p.mime ?? ''),
      url: `/api/course-photos/${p.id}/file`,
      file: `course-photos/${course}/w${week}/${p.id}.${extFor(p.mime)}`,
      meta: {
        courseId: p.courseId ?? null,
        termId: p.termId ?? null,
        week: p.week ?? null,
        takenDate: p.takenDate ?? null,
        caption: p.caption ?? '',
        createdAt: p.createdAt ?? null,
      },
    });
  }
  return { items, invalid, generatedAt: json.generatedAt ?? null };
}

async function fileSize(path) {
  try {
    const info = await stat(path);
    return info.isFile() ? info.size : -1;
  } catch {
    return -1;
  }
}

/** Artımlı plan: aynı kimlikli dosya diskte beklenen boyuttaysa atlanır; eksik veya boyutu farklıysa indirilir. */
export async function planBackup(items, outDir) {
  const existing = [];
  const toDownload = [];
  for (const item of items) {
    if ((await fileSize(join(outDir, item.file))) === item.bytes) existing.push(item);
    else toDownload.push(item);
  }
  const sum = (list) => list.reduce((total, item) => total + item.bytes, 0);
  return { existing, toDownload, existingBytes: sum(existing), downloadBytes: sum(toDownload) };
}

export async function errorCode(res) {
  try {
    const data = await res.json();
    return data?.code ? String(data.code) : `http_${res.status}`;
  } catch {
    return `http_${res.status}`;
  }
}

/** Tek dosya: `.tmp`'ye yazılır, boyutu doğrulanır, sonra atomik olarak yerine taşınır. Hata hâlinde `.tmp` silinir. */
export async function downloadItem({ fetchImpl, baseUrl, cookie, item, outDir }) {
  const res = await fetchImpl(baseUrl + item.url, { headers: { Cookie: cookie }, redirect: 'error' });
  if (res.status === 401)
    throw new FatalError('Oturum reddedildi veya süresi doldu; yedekleme durduruldu.', 'unauthorized');
  if (res.status === 429) {
    const code = await errorCode(res);
    throw new FatalError(`Sunucu sınırına ulaşıldı (${code}); kalan dosyalar sonraki çalıştırmada indirilecek.`, code);
  }
  if (!res.ok) throw new Error(await errorCode(res));
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.byteLength !== item.bytes) throw new Error(`size_mismatch (${buf.byteLength}/${item.bytes})`);
  const target = join(outDir, item.file);
  const tmp = `${target}.tmp`;
  await mkdir(dirname(target), { recursive: true });
  try {
    await writeFile(tmp, buf);
    await rename(tmp, target);
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => {});
    throw error;
  }
  return buf.byteLength;
}

async function readLocalManifest(outDir) {
  try {
    const data = JSON.parse(await readFile(join(outDir, LOCAL_MANIFEST), 'utf8'));
    return Array.isArray(data?.items) ? data.items : [];
  } catch {
    return [];
  }
}

async function writeJsonAtomic(path, data) {
  const tmp = `${path}.tmp`;
  try {
    await writeFile(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
    await rename(tmp, path);
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => {});
    throw error;
  }
}

/**
 * Yerel `manifest.json`: sunucudaki her dosya + diskteki durumu. Sunucudan silinmiş ama önceden yedeklenmiş
 * kayıtlar `onServer: false` ile korunur (yerel dosyalar hiçbir zaman silinmez).
 */
export async function writeLocalManifest({ outDir, baseUrl, generatedAt, items, downloadedNow, now }) {
  const previous = new Map((await readLocalManifest(outDir)).map((entry) => [`${entry.type}:${entry.id}`, entry]));
  const stamp = new Date(now).toISOString();
  const entries = [];
  const seen = new Set();
  for (const item of items) {
    const key = `${item.type}:${item.id}`;
    seen.add(key);
    const prev = previous.get(key);
    const present = (await fileSize(join(outDir, item.file))) === item.bytes;
    entries.push({
      type: item.type,
      id: item.id,
      file: item.file,
      mime: item.mime,
      bytes: item.bytes,
      ...item.meta,
      onServer: true,
      present,
      downloadedAt: downloadedNow.has(key) ? stamp : (prev?.downloadedAt ?? (present ? stamp : null)),
    });
  }
  for (const [key, prev] of previous) {
    if (seen.has(key)) continue;
    entries.push({ ...prev, onServer: false });
  }
  await writeJsonAtomic(join(outDir, LOCAL_MANIFEST), {
    version: 1,
    source: baseUrl,
    serverGeneratedAt: generatedAt,
    updatedAt: stamp,
    items: entries,
  });
  return entries;
}

export const formatMb = (bytes) => `${(bytes / MB).toFixed(2)} MB`;

/** Asıl iş: manifest → plan → (dry-run değilse) indirme + manifest.json. Oturum çerezi dışarıdan verilir. */
export async function runBackup({ fetchImpl, baseUrl, cookie, outDir, dryRun = false, log = console.log, now = Date.now }) {
  const res = await fetchImpl(baseUrl + MANIFEST_PATH, { headers: { Cookie: cookie }, redirect: 'error' });
  if (res.status === 401) throw new FatalError('Oturum reddedildi; giriş anahtarını kontrol et.', 'unauthorized');
  if (!res.ok) throw new FatalError(`Medya listesi alınamadı (${await errorCode(res)}).`, 'manifest_failed');
  const manifest = normalizeManifest(await res.json());
  const plan = await planBackup(manifest.items, outDir);
  const summary = {
    dryRun,
    total: manifest.items.length,
    existing: plan.existing.length,
    toDownload: plan.toDownload.length,
    downloadBytes: plan.downloadBytes,
    downloaded: 0,
    downloadedBytes: 0,
    failed: [],
    invalid: manifest.invalid,
    aborted: null,
  };
  log(
    `Sunucuda ${summary.total} dosya (${formatMb(plan.existingBytes + plan.downloadBytes)}). ` +
      `Yerelde mevcut: ${summary.existing}. İndirilecek: ${summary.toDownload} (${formatMb(plan.downloadBytes)}).`,
  );
  if (manifest.invalid.length) log(`Uyarı: geçersiz ${manifest.invalid.length} kayıt atlandı.`);
  if (dryRun) {
    log('--dry-run: hiçbir dosya indirilmedi, manifest.json yazılmadı.');
    return summary;
  }
  await mkdir(outDir, { recursive: true });
  const downloadedNow = new Set();
  let index = 0;
  for (const item of plan.toDownload) {
    index++;
    try {
      const bytes = await downloadItem({ fetchImpl, baseUrl, cookie, item, outDir });
      downloadedNow.add(`${item.type}:${item.id}`);
      summary.downloaded++;
      summary.downloadedBytes += bytes;
      log(`[${index}/${plan.toDownload.length}] ${item.file} (${formatMb(bytes)})`);
    } catch (error) {
      if (error instanceof FatalError) {
        summary.aborted = error.message;
        summary.failed.push({ type: item.type, id: item.id, error: error.code });
        break;
      }
      summary.failed.push({ type: item.type, id: item.id, error: error instanceof Error ? error.message : String(error) });
      log(`[${index}/${plan.toDownload.length}] HATA ${item.file}: ${summary.failed.at(-1).error}`);
    }
  }
  await writeLocalManifest({
    outDir,
    baseUrl,
    generatedAt: manifest.generatedAt,
    items: manifest.items,
    downloadedNow,
    now: now(),
  });
  return summary;
}

export async function login({ fetchImpl, baseUrl, key }) {
  const res = await fetchImpl(baseUrl + '/api/login', {
    method: 'POST',
    headers: { Origin: baseUrl, 'Content-Type': 'application/json' },
    body: JSON.stringify({ key }),
    redirect: 'error',
  });
  if (!res.ok) throw new FatalError(`Giriş başarısız (${await errorCode(res)}).`, 'login_failed');
  const cookies = typeof res.headers.getSetCookie === 'function'
    ? res.headers.getSetCookie()
    : [res.headers.get('set-cookie') ?? ''];
  const pair = cookies.map((c) => c.split(';')[0].trim()).find((c) => c.startsWith(COOKIE_NAME + '='));
  if (!pair || !SESSION_RE.test(pair.slice(COOKIE_NAME.length + 1)))
    throw new FatalError('Giriş yanıtında oturum çerezi yok.', 'login_failed');
  return pair;
}

export async function logout({ fetchImpl, baseUrl, cookie }) {
  try {
    await fetchImpl(baseUrl + '/api/logout', {
      method: 'POST',
      headers: { Origin: baseUrl, Cookie: cookie },
      redirect: 'error',
    });
  } catch {
    // Oturum zaten 30 gün sonra kendiliğinden düşer; çıkış hatası yedeği bozmaz.
  }
}

function ask(question, { hidden = false } = {}) {
  return new Promise((done) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY });
    let muted = false;
    // Gizli girişte yazılan karakterler ekrana yansıtılmaz (istem metni yine görünür).
    rl._writeToOutput = (text) => {
      if (!muted) process.stdout.write(text);
    };
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write('\n');
      done(answer.trim());
    });
    muted = hidden;
  });
}

const HELP = `Kullanım: npm run backup:media -- [--dry-run] [--out <klasör>]
  --dry-run       Hiçbir dosya indirmeden yeni/mevcut dosya sayısını ve boyutu gösterir.
  --out <klasör>  Hedef klasör (varsayılan: ${DEFAULT_OUT}).
Çevre değişkenleri: RITIM_URL, RITIM_LOGIN_KEY veya RITIM_SESSION (yoksa terminalden sorulur).`;

/** Resolves the address and the session (given or a temporary login), runs `task` and signs out again. */
export async function withSession({ env, fetchImpl }, task) {
  const baseUrl = normalizeBaseUrl(env.RITIM_URL || (await ask('Ritim adresi (https://…): ')));
  let cookie = '';
  let loggedIn = false;
  const session = (env.RITIM_SESSION ?? '').trim();
  if (session) {
    if (!SESSION_RE.test(session)) throw new FatalError('RITIM_SESSION 64 karakterlik onaltılık değer olmalı.', 'bad_session');
    cookie = `${COOKIE_NAME}=${session}`;
  } else {
    const key = env.RITIM_LOGIN_KEY || (await ask('Giriş anahtarı (gizli): ', { hidden: true }));
    if (!key) throw new FatalError('Giriş anahtarı gerekli.', 'no_key');
    cookie = await login({ fetchImpl, baseUrl, key });
    loggedIn = true;
  }
  try {
    return await task({ baseUrl, cookie });
  } finally {
    if (loggedIn) await logout({ fetchImpl, baseUrl, cookie });
  }
}

export async function main(argv = process.argv.slice(2), env = process.env, fetchImpl = globalThis.fetch) {
  const opts = parseArgs(argv);
  if (opts.help) {
    console.log(HELP);
    return 0;
  }
  return withSession({ env, fetchImpl }, async ({ baseUrl, cookie }) => {
    console.log(`Hedef klasör: ${opts.out}${opts.dryRun ? ' (dry-run)' : ''}`);
    const summary = await runBackup({ fetchImpl, baseUrl, cookie, outDir: opts.out, dryRun: opts.dryRun });
    if (!summary.dryRun) {
      console.log(
        `Özet: ${summary.downloaded} indirildi (${formatMb(summary.downloadedBytes)}), ` +
          `${summary.existing} zaten vardı, ${summary.failed.length} hata.`,
      );
      for (const f of summary.failed) console.log(`  - ${f.type} ${f.id}: ${f.error}`);
      if (summary.aborted) console.log(`Durduruldu: ${summary.aborted}`);
    }
    return summary.failed.length || summary.aborted ? 1 : 0;
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    },
  );
}
