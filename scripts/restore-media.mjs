#!/usr/bin/env node
// Sends the local R2 backup (`npm run backup:media`) back to the server: note attachments and course photos.
//   npm run restore:media -- --dry-run     → what is missing on the server, sends nothing
//   npm run restore:media                  → uploads only the missing files
//   npm run restore:media -- --out D:\yedek\media
// Existing files are never replaced. Restore the JSON backup first: an attachment needs its note.
// Same address and login rules as backup-media.mjs (RITIM_URL, RITIM_LOGIN_KEY or RITIM_SESSION, else asked).
import { readFile } from 'node:fs/promises';
import { join, relative, resolve, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FatalError,
  LOCAL_MANIFEST,
  MANIFEST_PATH,
  errorCode,
  formatMb,
  normalizeManifest,
  parseArgs,
  withSession,
} from './backup-media.mjs';

const ID_RE = /^[a-z0-9-]{8,64}$/;

/** Upload address of one manifest entry; null when the entry cannot be restored. */
export function uploadUrl(entry) {
  if (!ID_RE.test(entry?.id ?? '')) return null;
  if (entry.type === 'media') {
    if (!entry.noteId || !entry.kind) return null;
    return `/api/media/${entry.id}?${new URLSearchParams({ note: entry.noteId, kind: entry.kind })}`;
  }
  if (entry.type !== 'coursePhoto' || !entry.courseId || !entry.takenDate) return null;
  return `/api/course-photos?${new URLSearchParams({
    id: entry.id,
    courseId: entry.courseId,
    termId: entry.termId ?? '',
    week: String(entry.week ?? 1),
    takenDate: entry.takenDate,
    ...(entry.createdAt ? { takenAt: String(entry.createdAt) } : {}),
    caption: entry.caption ?? '',
  })}`;
}

async function readBackup(dir) {
  try {
    const data = JSON.parse(await readFile(join(dir, LOCAL_MANIFEST), 'utf8'));
    if (Array.isArray(data?.items)) return data.items;
  } catch {
    // Reported below.
  }
  throw new FatalError(`${join(dir, LOCAL_MANIFEST)} okunamadı. Önce npm run backup:media çalışmış olmalı.`, 'no_manifest');
}

export async function runRestore({ fetchImpl, baseUrl, cookie, outDir, dryRun = false, log = console.log }) {
  const entries = (await readBackup(outDir)).filter((entry) => entry?.present !== false);
  const res = await fetchImpl(baseUrl + MANIFEST_PATH, { headers: { Cookie: cookie }, redirect: 'error' });
  if (!res.ok) throw new FatalError(`Medya listesi alınamadı (${await errorCode(res)}).`, 'manifest_failed');
  const onServer = new Set(normalizeManifest(await res.json()).items.map((item) => `${item.type}:${item.id}`));
  const missing = entries.filter((entry) => !onServer.has(`${entry.type}:${entry.id}`));
  const summary = { dryRun, total: entries.length, missing: missing.length, uploaded: 0, failed: [], aborted: null };
  log(
    `Yedekte ${entries.length} dosya var. Sunucuda eksik: ${missing.length} ` +
      `(${formatMb(missing.reduce((sum, entry) => sum + (Number(entry.bytes) || 0), 0))}).`,
  );
  if (dryRun) {
    log('--dry-run: hiçbir dosya gönderilmedi.');
    return summary;
  }
  for (const [index, entry] of missing.entries()) {
    const label = `[${index + 1}/${missing.length}] ${entry.file}`;
    try {
      const url = uploadUrl(entry);
      const path = resolve(outDir, String(entry.file ?? ''));
      const inside = relative(resolve(outDir), path);
      if (!url || !inside || inside.startsWith('..') || isAbsolute(inside)) throw new Error('invalid_entry');
      const data = await readFile(path);
      if (data.byteLength !== entry.bytes) throw new Error(`size_mismatch (${data.byteLength}/${entry.bytes})`);
      const sent = await fetchImpl(baseUrl + url, {
        method: entry.type === 'media' ? 'PUT' : 'POST',
        headers: { Cookie: cookie, Origin: baseUrl, 'Content-Type': entry.mime },
        body: data,
        redirect: 'error',
      });
      if (!sent.ok) {
        const code = await errorCode(sent);
        if ([401, 429, 507].includes(sent.status)) throw new FatalError(`Sunucu durdurdu (${code}).`, code);
        throw new Error(code);
      }
      summary.uploaded++;
      log(label);
    } catch (error) {
      summary.failed.push({ type: entry.type, id: entry.id, error: error instanceof FatalError ? error.code : error.message });
      log(`${label} HATA: ${summary.failed.at(-1).error}`);
      if (error instanceof FatalError) {
        summary.aborted = error.message;
        break;
      }
    }
  }
  return summary;
}

const HELP = `Kullanım: npm run restore:media -- [--dry-run] [--out <klasör>]
  --dry-run       Hiçbir dosya göndermeden sunucuda eksik olanları sayar.
  --out <klasör>  Yedek klasörü (backup:media ile aynı varsayılan).
Var olan dosyaların üzerine yazmaz. Not ekleri için önce JSON yedeğini geri yükle.`;

export async function main(argv = process.argv.slice(2), env = process.env, fetchImpl = globalThis.fetch) {
  const opts = parseArgs(argv);
  if (opts.help) {
    console.log(HELP);
    return 0;
  }
  return withSession({ env, fetchImpl }, async ({ baseUrl, cookie }) => {
    console.log(`Sunucu: ${baseUrl}\nYedek klasörü: ${opts.out}${opts.dryRun ? ' (dry-run)' : ''}`);
    const summary = await runRestore({ fetchImpl, baseUrl, cookie, outDir: opts.out, dryRun: opts.dryRun });
    if (!summary.dryRun) console.log(`Özet: ${summary.uploaded} gönderildi, ${summary.failed.length} hata.`);
    if (summary.aborted) console.log(`Durduruldu: ${summary.aborted}`);
    return summary.failed.length ? 1 : 0;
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
