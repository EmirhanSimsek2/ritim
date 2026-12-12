import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import worker from '../worker/index.ts';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';
import { memoryR2 } from './helpers/memory-r2.mjs';
import {
  DEFAULT_OUT,
  FatalError,
  downloadItem,
  login,
  logout,
  main,
  normalizeBaseUrl,
  normalizeManifest,
  parseArgs,
  planBackup,
  runBackup,
} from '../scripts/backup-media.mjs';

const BASE = 'https://ritim.test';
const COOKIE = 'ritim_session=' + 'b'.repeat(64);
const silent = () => {};

async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), 'ritim-backup-media-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

const bytes = (n, seed = 1) => Uint8Array.from({ length: n }, (_, i) => (i * seed + 7) % 256);

/** Sahte sunucu: manifest + dosyalar. `fail` ile belirli kimlikler için hata kodu döndürülür. */
function fakeServer({ media = [], photos = [], files = {}, fail = {}, cookie = COOKIE } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const path = new URL(url).pathname;
    calls.push({ path, method: init.method ?? 'GET', headers: init.headers ?? {} });
    if ((init.headers?.Cookie ?? '') !== cookie) return Response.json({ code: 'session_expired' }, { status: 401 });
    if (path === '/api/backup/media-manifest')
      return Response.json({ version: 1, generatedAt: 123, media, coursePhotos: photos, totals: {} });
    const id = path.match(/^\/api\/(?:media|course-photos)\/([a-z0-9-]+)/)?.[1];
    if (id && fail[id]) return Response.json({ code: fail[id].code }, { status: fail[id].status });
    if (id && files[id]) return new Response(files[id], { status: 200 });
    return Response.json({ code: 'not_found' }, { status: 404 });
  };
  return { fetchImpl, calls, downloads: () => calls.filter((c) => c.path !== '/api/backup/media-manifest') };
}

const mediaRow = (id, data, mime = 'image/jpeg') => ({
  id, noteId: 'note-1', kind: 'image', mime, bytes: data.byteLength, createdAt: 1, path: `/api/media/${id}`,
});
const photoRow = (id, data, extra = {}) => ({
  id, courseId: 'MATH101', termId: 'fall-2026', week: 2, takenDate: '2026-10-01', mime: 'image/png',
  bytes: data.byteLength, caption: '', createdAt: 2, path: `/api/course-photos/${id}/file`, ...extra,
});

test('parseArgs: varsayılan klasör, --out, --dry-run ve hatalı seçenekler', () => {
  // The default is a Windows path; resolve() keeps it as is on Windows and prefixes the working folder on Linux CI.
  assert.equal(parseArgs([]).out, resolve(DEFAULT_OUT));
  assert.equal(parseArgs([]).dryRun, false);
  const opts = parseArgs(['--dry-run', '--out', 'C:\\yedek\\m']);
  assert.equal(opts.dryRun, true);
  assert.match(opts.out, /yedek[\\/]m$/);
  assert.match(parseArgs(['--out=x']).out, /x$/);
  assert.throws(() => parseArgs(['--out']), FatalError);
  assert.throws(() => parseArgs(['--out', '--dry-run']), FatalError);
  assert.throws(() => parseArgs(['--sil']), FatalError);
});

test('normalizeBaseUrl: yalnız https veya yerel http kabul edilir', () => {
  assert.equal(normalizeBaseUrl('https://ritim.example.dev/yol?x=1'), 'https://ritim.example.dev');
  assert.equal(normalizeBaseUrl('http://127.0.0.1:5174'), 'http://127.0.0.1:5174');
  assert.equal(normalizeBaseUrl('http://localhost:5174/'), 'http://localhost:5174');
  assert.throws(() => normalizeBaseUrl('http://ritim.example.dev'), FatalError);
  assert.throws(() => normalizeBaseUrl('ftp://x'), FatalError);
  assert.throws(() => normalizeBaseUrl(''), FatalError);
});

test('normalizeManifest: yollar kimlikten kurulur, güvensiz kayıtlar atlanır', () => {
  const out = normalizeManifest({
    generatedAt: 5,
    media: [
      { id: 'media-0001', mime: 'audio/webm', bytes: 10, path: 'https://evil.test/x' },
      { id: '../../etc', mime: 'image/png', bytes: 1 },
      { id: 'media-0002', mime: 'x/unknown', bytes: -1 },
    ],
    coursePhotos: [
      { id: 'photo-0001', courseId: '../dışarı', week: 3, mime: 'image/webp', bytes: 4 },
      { id: 'photo-0002', courseId: 'PHYS', week: 1, mime: 'image/jpeg', bytes: 4 },
    ],
  });
  assert.deepEqual(out.items.map((i) => [i.url, i.file]), [
    ['/api/media/media-0001', 'notes/media-0001.webm'],
    ['/api/course-photos/photo-0001/file', 'course-photos/_/w3/photo-0001.webp'],
    ['/api/course-photos/photo-0002/file', 'course-photos/PHYS/w1/photo-0002.jpg'],
  ]);
  assert.deepEqual(out.invalid.map((i) => i.id), ['../../etc', 'media-0002']);
  assert.throws(() => normalizeManifest({ media: [] }), FatalError);
  assert.throws(() => normalizeManifest(null), FatalError);
});

test('planBackup: aynı kimlik + boyut atlanır, eksik veya farklı boyut indirilir', async (t) => {
  const dir = await tempDir(t);
  const { items } = normalizeManifest({
    media: [mediaRow('media-aaaa', bytes(5)), mediaRow('media-bbbb', bytes(6)), mediaRow('media-cccc', bytes(7))],
    coursePhotos: [],
  });
  await mkdir(join(dir, 'notes'), { recursive: true });
  await writeFile(join(dir, 'notes/media-aaaa.jpg'), bytes(5));
  await writeFile(join(dir, 'notes/media-bbbb.jpg'), bytes(3)); // yarım/bozuk kopya
  const plan = await planBackup(items, dir);
  assert.deepEqual(plan.existing.map((i) => i.id), ['media-aaaa']);
  assert.deepEqual(plan.toDownload.map((i) => i.id), ['media-bbbb', 'media-cccc']);
  assert.equal(plan.existingBytes, 5);
  assert.equal(plan.downloadBytes, 13);
});

test('runBackup: ilk çalıştırma hepsini indirir, ikinci çalıştırma artımlı olarak hiçbirini indirmez', async (t) => {
  const dir = await tempDir(t);
  const a = bytes(20, 3), b = bytes(30, 5);
  const server = fakeServer({
    media: [mediaRow('media-0001', a)], photos: [photoRow('photo-0001', b)],
    files: { 'media-0001': a, 'photo-0001': b },
  });
  const first = await runBackup({ fetchImpl: server.fetchImpl, baseUrl: BASE, cookie: COOKIE, outDir: dir, log: silent, now: () => 1000 });
  assert.equal(first.downloaded, 2);
  assert.equal(first.downloadedBytes, 50);
  assert.deepEqual(first.failed, []);
  assert.deepEqual(new Uint8Array(await readFile(join(dir, 'notes/media-0001.jpg'))), a);
  assert.deepEqual(new Uint8Array(await readFile(join(dir, 'course-photos/MATH101/w2/photo-0001.png'))), b);

  const manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.source, BASE);
  assert.equal(manifest.serverGeneratedAt, 123);
  assert.equal(manifest.items.length, 2);
  assert.ok(manifest.items.every((i) => i.present && i.onServer && i.downloadedAt === new Date(1000).toISOString()));
  assert.equal(manifest.items[1].courseId, 'MATH101');
  assert.doesNotMatch(JSON.stringify(manifest), /ritim_session|b{64}/, 'oturum diske yazılmamalı');

  const downloadsBefore = server.downloads().length;
  const second = await runBackup({ fetchImpl: server.fetchImpl, baseUrl: BASE, cookie: COOKIE, outDir: dir, log: silent, now: () => 2000 });
  assert.equal(second.existing, 2);
  assert.equal(second.downloaded, 0);
  assert.equal(server.downloads().length, downloadsBefore, 'ikinci çalıştırmada dosya isteği olmamalı');
  const again = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'));
  assert.ok(again.items.every((i) => i.downloadedAt === new Date(1000).toISOString()), 'ilk indirme zamanı korunur');
});

test('runBackup --dry-run: dosya indirmez, klasör ve manifest.json oluşturmaz, sayıları ve MB bilgisini verir', async (t) => {
  const root = await tempDir(t);
  const dir = join(root, 'media');
  const a = bytes(1024 * 1024), b = bytes(512 * 1024);
  const server = fakeServer({
    media: [mediaRow('media-0001', a)], photos: [photoRow('photo-0001', b)],
    files: { 'media-0001': a, 'photo-0001': b },
  });
  const lines = [];
  const summary = await runBackup({ fetchImpl: server.fetchImpl, baseUrl: BASE, cookie: COOKIE, outDir: dir, dryRun: true, log: (l) => lines.push(l) });
  assert.equal(summary.dryRun, true);
  assert.equal(summary.toDownload, 2);
  assert.equal(summary.existing, 0);
  assert.equal(summary.downloadBytes, 1.5 * 1024 * 1024);
  assert.equal(server.downloads().length, 0);
  await assert.rejects(stat(dir), { code: 'ENOENT' });
  assert.match(lines[0], /İndirilecek: 2 \(1\.50 MB\)/);
});

test('downloadItem: boyut uyuşmazlığında hedef ve .tmp dosyası bırakılmaz (atomik yazma)', async (t) => {
  const dir = await tempDir(t);
  const [item] = normalizeManifest({ media: [mediaRow('media-0001', bytes(10))], coursePhotos: [] }).items;
  const fetchImpl = async () => new Response(bytes(4)); // kesik gövde
  await assert.rejects(downloadItem({ fetchImpl, baseUrl: BASE, cookie: COOKIE, item, outDir: dir }), /size_mismatch/);
  await assert.rejects(stat(join(dir, 'notes/media-0001.jpg')), { code: 'ENOENT' });
  await assert.rejects(stat(join(dir, 'notes/media-0001.jpg.tmp')), { code: 'ENOENT' });
});

test('downloadItem: yeniden adlandırma başarısız olursa .tmp temizlenir', async (t) => {
  const dir = await tempDir(t);
  const data = bytes(8);
  const [item] = normalizeManifest({ media: [mediaRow('media-0001', data)], coursePhotos: [] }).items;
  // Hedef yolda boş olmayan bir klasör: rename hata verir.
  await mkdir(join(dir, 'notes/media-0001.jpg'), { recursive: true });
  await writeFile(join(dir, 'notes/media-0001.jpg/engel'), 'x');
  await assert.rejects(downloadItem({ fetchImpl: async () => new Response(data), baseUrl: BASE, cookie: COOKIE, item, outDir: dir }));
  await assert.rejects(stat(join(dir, 'notes/media-0001.jpg.tmp')), { code: 'ENOENT' });
});

test('downloadItem: eski bozuk kopya başarılı indirmede atomik olarak değiştirilir', async (t) => {
  const dir = await tempDir(t);
  const good = bytes(10, 9);
  const [item] = normalizeManifest({ media: [mediaRow('media-0001', good)], coursePhotos: [] }).items;
  await mkdir(join(dir, 'notes'), { recursive: true });
  await writeFile(join(dir, 'notes/media-0001.jpg'), bytes(2));
  await downloadItem({ fetchImpl: async () => new Response(good), baseUrl: BASE, cookie: COOKIE, item, outDir: dir });
  assert.deepEqual(new Uint8Array(await readFile(join(dir, 'notes/media-0001.jpg'))), good);
  assert.deepEqual(await readdir(join(dir, 'notes')), ['media-0001.jpg']);
});

test('runBackup: tek dosya hatası özetlenir ve diğerleri iner; 429 bütçe hatası kalanları durdurur', async (t) => {
  const dir = await tempDir(t);
  const a = bytes(5), b = bytes(6), c = bytes(7);
  const server = fakeServer({
    media: [mediaRow('media-0001', a), mediaRow('media-0002', b), mediaRow('media-0003', c)],
    files: { 'media-0001': a, 'media-0003': c },
    fail: { 'media-0002': { status: 404, code: 'not_found' } },
  });
  const summary = await runBackup({ fetchImpl: server.fetchImpl, baseUrl: BASE, cookie: COOKIE, outDir: dir, log: silent });
  assert.equal(summary.downloaded, 2);
  assert.deepEqual(summary.failed, [{ type: 'media', id: 'media-0002', error: 'not_found' }]);
  assert.equal(summary.aborted, null);
  const manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'));
  assert.deepEqual(manifest.items.map((i) => [i.id, i.present]), [['media-0001', true], ['media-0002', false], ['media-0003', true]]);

  const dir2 = await tempDir(t);
  const budget = fakeServer({
    media: [mediaRow('media-0001', a), mediaRow('media-0002', b)],
    files: { 'media-0002': b },
    fail: { 'media-0001': { status: 429, code: 'r2_budget' } },
  });
  const stopped = await runBackup({ fetchImpl: budget.fetchImpl, baseUrl: BASE, cookie: COOKIE, outDir: dir2, log: silent });
  assert.match(stopped.aborted, /r2_budget/);
  assert.equal(stopped.downloaded, 0);
  assert.equal(budget.downloads().length, 1, '429 sonrası başka dosya istenmez');
});

test('runBackup: sunucudan silinen kayıt manifest.json içinde onServer:false olarak korunur, yerel dosya silinmez', async (t) => {
  const dir = await tempDir(t);
  const a = bytes(5), b = bytes(6);
  const both = fakeServer({ media: [mediaRow('media-0001', a), mediaRow('media-0002', b)], files: { 'media-0001': a, 'media-0002': b } });
  await runBackup({ fetchImpl: both.fetchImpl, baseUrl: BASE, cookie: COOKIE, outDir: dir, log: silent });
  const one = fakeServer({ media: [mediaRow('media-0001', a)], files: { 'media-0001': a } });
  await runBackup({ fetchImpl: one.fetchImpl, baseUrl: BASE, cookie: COOKIE, outDir: dir, log: silent });
  const manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'));
  const gone = manifest.items.find((i) => i.id === 'media-0002');
  assert.equal(gone.onServer, false);
  assert.deepEqual(new Uint8Array(await readFile(join(dir, 'notes/media-0002.jpg'))), b);
});

test('runBackup: geçersiz oturumda FatalError', async (t) => {
  const dir = await tempDir(t);
  const server = fakeServer();
  await assert.rejects(
    runBackup({ fetchImpl: server.fetchImpl, baseUrl: BASE, cookie: 'ritim_session=' + 'c'.repeat(64), outDir: dir, log: silent }),
    (error) => error instanceof FatalError && error.code === 'unauthorized',
  );
});

// Uçtan uca: betik gerçek Worker koduna (bellek içi D1 + R2) karşı giriş → manifest → indirme → çıkış yapar.
test('main: gerçek Worker ile giriş, artımlı indirme ve çıkış (oturum kapatılır)', async (t) => {
  const KEY = 'synthetic-test-key-with-sufficient-length-32-chars';
  const db = sqliteD1();
  const r2 = memoryR2();
  const env = {
    DB: db.DB, MEDIA: r2.bucket, LOGIN_KEY_HASH: createHash('sha256').update(KEY).digest('hex'),
    ASSETS: { fetch() { throw Error('Unexpected asset request'); } },
  };
  const requests = [];
  const fetchImpl = (url, init = {}) => {
    requests.push(`${init.method ?? 'GET'} ${new URL(url).pathname}`);
    return worker.fetch(new Request(url, { ...init, headers: { 'CF-Connecting-IP': '203.0.113.30', ...init.headers } }), env);
  };
  // Veri hazırlığı: not + PDF eki + ders fotoğrafı.
  const cookie = await login({ fetchImpl, baseUrl: BASE, key: KEY });
  const send = (path, method, body, type) =>
    fetchImpl(BASE + path, { method, body, headers: { Origin: BASE, Cookie: cookie, 'Content-Type': type } });
  const note = {
    id: 'note-e2e', version: 1, createdAt: 1, updatedAt: 1, kind: 'note', title: 'x', doc: { type: 'doc', content: [] },
    text: '', space: null, inbox: true, tags: [], stage: null, priority: null, pinned: false, archived: false,
    bom: [], links: [], media: [], drawing: null,
  };
  assert.equal((await send('/api/notes/note-e2e', 'PUT', JSON.stringify({ baseVersion: 0, note }), 'application/json')).status, 200);
  const pdf = new Uint8Array([...Buffer.from('%PDF-1.4'), 9, 9, 9]);
  assert.equal((await send('/api/media/media-e2e1?note=note-e2e&kind=pdf', 'PUT', pdf, 'application/pdf')).status, 200);
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 0xff, 0xd9]);
  const q = 'id=photo-e2e1&courseId=CHEM&week=4&takenDate=2026-10-02';
  assert.equal((await send(`/api/course-photos?${q}`, 'POST', jpeg, 'image/jpeg')).status, 200);
  await logout({ fetchImpl, baseUrl: BASE, cookie });

  const dir = await tempDir(t);
  const log = t.mock.method(console, 'log', () => {});
  requests.length = 0;
  const code = await main(['--out', dir], { RITIM_URL: BASE, RITIM_LOGIN_KEY: KEY }, fetchImpl);
  assert.equal(code, 0);
  assert.deepEqual(requests, [
    'POST /api/login', 'GET /api/backup/media-manifest', 'GET /api/media/media-e2e1',
    'GET /api/course-photos/photo-e2e1/file', 'POST /api/logout',
  ]);
  assert.deepEqual(new Uint8Array(await readFile(join(dir, 'notes/media-e2e1.pdf'))), pdf);
  assert.deepEqual(new Uint8Array(await readFile(join(dir, 'course-photos/CHEM/w4/photo-e2e1.jpg'))), jpeg);
  assert.doesNotMatch(log.mock.calls.map((c) => c.arguments.join(' ')).join('\n'), new RegExp(KEY), 'anahtar log\'a yazılmamalı');
  // Betiğin açtığı oturum çıkışta silinir; geriye oturum kalmaz.
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 0);

  requests.length = 0;
  assert.equal(await main(['--out', dir], { RITIM_URL: BASE, RITIM_LOGIN_KEY: KEY }, fetchImpl), 0);
  assert.deepEqual(requests, ['POST /api/login', 'GET /api/backup/media-manifest', 'POST /api/logout']);

  await assert.rejects(main(['--out', dir], { RITIM_URL: BASE, RITIM_LOGIN_KEY: 'x'.repeat(40) }, fetchImpl), /Giriş başarısız \(invalid_key\)/);
  await assert.rejects(main(['--out', dir], { RITIM_URL: 'http://ritim.test', RITIM_LOGIN_KEY: KEY }, fetchImpl), FatalError);
});
