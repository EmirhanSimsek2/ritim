// Minimal read-only Canvas LMS REST client for the MCP Canvas tools.
// Safety rules:
// - GET only; there is no code path that sends POST/PUT/DELETE to Canvas.
// - The token is only ever placed in the Authorization header of requests to the configured Canvas origin.
//   Pagination links pointing elsewhere are not followed, redirects are not followed, and error messages never
//   include the Canvas response body or the token.
// - A per-invocation subrequest budget keeps us inside the Workers Free plan limit (50 subrequests).

import { istanbulDateOf, istanbulTimeOf } from '../src/lib/istanbul.ts';

export interface CanvasEnv {
  CANVAS_TOKEN?: string;
  CANVAS_BASE_URL?: string;
}

export const MAX_SUBREQUESTS = 40;
const MAX_PAGES = 3;
const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 10_000;
const STREAM_TIMEOUT_MS = 5 * 60_000; // the signal also covers the body, so a passed-through file needs longer
const DOWNLOAD_PATH_RE = /^\/(?:courses\/\d{1,15}\/)?files\/\d{1,15}\/download$/;

export class CanvasError extends Error {
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

export type CanvasClient = {
  origin: string;
  /** GETs an /api/v1 path (with query) and follows same-origin `next` links up to `pages` pages. */
  list: <T>(pathAndQuery: string, pages?: number) => Promise<{ items: T[]; partial: boolean }>;
  get: <T>(pathAndQuery: string) => Promise<T>;
  /**
   * Downloads a Canvas file binary from a same-origin file-download URL.
   * Sends the first hop without Authorization (Canvas verifier authorizes it) and retries once with Bearer on 401/403.
   * Follows up to 3 HTTPS-only redirects without ever sending the token to any subsequent hop.
   */
  download: (fileUrl: string, maxBytes: number) => Promise<{ bytes: Uint8Array; contentType: string | null }>;
  /** Same rules as `download`, but returns the successful response unread so its body can be passed through. */
  openDownload: (fileUrl: string) => Promise<Response>;
  readonly partial: boolean;
  readonly remaining: number;
};

function resolveOrigin(raw: string | undefined): string {
  if (!raw) throw new CanvasError('Canvas bağlı değil: CANVAS_BASE_URL tanımlı değil.');
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new CanvasError('CANVAS_BASE_URL geçerli bir adres değil.');
  }
  if (url.protocol !== 'https:') throw new CanvasError('CANVAS_BASE_URL https olmalı.');
  return url.origin;
}

function statusMessage(status: number): string {
  if (status === 401) return 'Canvas 401: token geçersiz ya da süresi dolmuş.';
  if (status === 403) return 'Canvas 403: bu veriye erişim izni yok.';
  if (status === 404) return 'Canvas 404: kayıt bulunamadı.';
  if (status === 429) return 'Canvas 429: istek sınırı aşıldı, biraz sonra tekrar dene.';
  if (status >= 300 && status < 400) return `Canvas ${status}: beklenmeyen yönlendirme (izlenmedi).`;
  return `Canvas isteği başarısız (${status}).`;
}

/** Parses an RFC 8288 Link header and returns the rel="next" URL, if any. */
export function nextLink(header: string | null): string | null {
  if (!header) return null;
  for (const part of header.split(',')) {
    const m = part.match(/<([^>]+)>\s*;\s*rel="?next"?/i);
    if (m) return m[1];
  }
  return null;
}

export function createCanvasClient(env: CanvasEnv, fetcher: typeof fetch = fetch): CanvasClient {
  const token = env.CANVAS_TOKEN?.trim();
  if (!token) throw new CanvasError('Canvas bağlı değil: CANVAS_TOKEN tanımlı değil.');
  const origin = resolveOrigin(env.CANVAS_BASE_URL);
  let used = 0;
  let partial = false;

  function sameOriginApi(raw: string): URL | null {
    try {
      const url = new URL(raw, origin);
      return url.origin === origin && url.pathname.startsWith('/api/v1/') ? url : null;
    } catch {
      return null;
    }
  }

  function sameOriginDownload(raw: string): URL | null {
    try {
      const url = new URL(raw);
      return url.protocol === 'https:' && url.origin === origin && DOWNLOAD_PATH_RE.test(url.pathname) ? url : null;
    } catch {
      return null;
    }
  }

  function isRedirect(status: number): boolean {
    return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
  }

  function resolveRedirect(res: Response, currentUrl: URL): URL {
    const location = res.headers.get('location');
    if (!location) throw new CanvasError('Canvas dosya yönlendirmesi geçersiz.');
    let nextUrl: URL;
    try {
      nextUrl = new URL(location, currentUrl);
    } catch {
      throw new CanvasError('Canvas dosya yönlendirmesi geçersiz.');
    }
    if (nextUrl.protocol !== 'https:') {
      throw new CanvasError('Canvas dosya yönlendirmesi https olmalı.');
    }
    return nextUrl;
  }

  function isSameOriginNonDownload(url: URL): boolean {
    return url.origin === origin && !DOWNLOAD_PATH_RE.test(url.pathname);
  }

  function consumeBudget() {
    if (used >= MAX_SUBREQUESTS) {
      partial = true;
      throw new CanvasError('Canvas istek bütçesi doldu.');
    }
    used++;
  }

  async function request(url: URL): Promise<Response> {
    consumeBudget();
    let res: Response;
    try {
      res = await fetcher(url.toString(), {
        method: 'GET',
        redirect: 'manual',
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new CanvasError('Canvas sunucusuna ulaşılamadı.');
    }
    if (!res.ok) throw new CanvasError(statusMessage(res.status), res.status);
    return res;
  }

  async function downloadHop(url: URL, withAuth: boolean, timeoutMs: number): Promise<Response> {
    consumeBudget();
    const headers: Record<string, string> = withAuth ? { Authorization: `Bearer ${token}` } : {};
    try {
      return await fetcher(url.toString(), {
        method: 'GET',
        redirect: 'manual',
        headers,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new CanvasError('Canvas dosyası indirilemedi.');
    }
  }

  async function readBoundedBytes(res: Response, maxBytes: number): Promise<Uint8Array> {
    const rawLen = res.headers.get('content-length');
    if (rawLen !== null) {
      const declared = Number(rawLen);
      if (Number.isFinite(declared) && declared > maxBytes) {
        res.body?.cancel().catch(() => {});
        throw new CanvasError('Dosya indirme boyut sınırını aşıyor.');
      }
    }
    if (!res.body) return new Uint8Array(0);
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new CanvasError('Dosya indirme boyut sınırını aşıyor.');
        }
        chunks.push(value);
      }
    } catch (cause) {
      if (cause instanceof CanvasError) throw cause;
      await reader.cancel().catch(() => {});
      throw new CanvasError('Canvas dosyası okunamadı.');
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  }

  async function readJson<T>(res: Response): Promise<T> {
    try {
      return (await res.json()) as T;
    } catch {
      throw new CanvasError('Canvas yanıtı okunamadı.');
    }
  }

  async function openFile(fileUrl: string, timeoutMs: number): Promise<Response> {
    const firstUrl = sameOriginDownload(fileUrl);
    if (!firstUrl) throw new CanvasError('Geçersiz Canvas dosya indirme adresi.');

    let currentUrl = firstUrl;
    let res = await downloadHop(currentUrl, false, timeoutMs);
    let firstHopRedirectUrl: URL | null = null;
    let needsAuthRetry = res.status === 401 || res.status === 403;

    if (!needsAuthRetry && isRedirect(res.status)) {
      // Canvas may respond with 302 -> /login instead of 401 when a download URL lacks or rejects a verifier.
      // Treat any same-origin redirect to a non-download path as an auth challenge and retry once with Bearer.
      firstHopRedirectUrl = resolveRedirect(res, currentUrl);
      if (isSameOriginNonDownload(firstHopRedirectUrl)) {
        needsAuthRetry = true;
        firstHopRedirectUrl = null;
      }
    }

    if (needsAuthRetry) {
      res.body?.cancel().catch(() => {});
      // Only the Canvas-origin first hop may ever retry with Bearer auth.
      res = await downloadHop(currentUrl, true, timeoutMs);
      if (isRedirect(res.status)) {
        const retryRedirect = resolveRedirect(res, currentUrl);
        if (isSameOriginNonDownload(retryRedirect)) {
          res.body?.cancel().catch(() => {});
          throw new CanvasError('Canvas 401: dosya indirme yetkilendirmesi başarısız (giriş sayfasına yönlendirildi).', 401);
        }
        firstHopRedirectUrl = retryRedirect;
      }
    }

    let redirects = 0;
    while (isRedirect(res.status)) {
      const nextUrl = firstHopRedirectUrl ?? resolveRedirect(res, currentUrl);
      firstHopRedirectUrl = null;
      res.body?.cancel().catch(() => {});
      if (isSameOriginNonDownload(nextUrl)) {
        throw new CanvasError('Canvas 401: dosya indirme yetkilendirmesi başarısız (giriş sayfasına yönlendirildi).', 401);
      }
      redirects++;
      if (redirects > MAX_REDIRECTS) throw new CanvasError('Canvas dosya yönlendirme sınırı aşıldı.');
      currentUrl = nextUrl;
      res = await downloadHop(currentUrl, false, timeoutMs);
    }

    if (!res.ok) {
      res.body?.cancel().catch(() => {});
      throw new CanvasError(statusMessage(res.status), res.status);
    }
    return res;
  }

  return {
    origin,
    get partial() {
      return partial;
    },
    get remaining() {
      return Math.max(0, MAX_SUBREQUESTS - used);
    },
    async get<T>(pathAndQuery: string) {
      const url = sameOriginApi(pathAndQuery);
      if (!url) throw new CanvasError('Geçersiz Canvas yolu.');
      return readJson<T>(await request(url));
    },
    async list<T>(pathAndQuery: string, pages = MAX_PAGES) {
      let url = sameOriginApi(pathAndQuery);
      if (!url) throw new CanvasError('Geçersiz Canvas yolu.');
      const items: T[] = [];
      let listPartial = false;
      for (let page = 0; url; page++) {
        if (page >= Math.min(pages, MAX_PAGES) || used >= MAX_SUBREQUESTS) {
          listPartial = true;
          partial = true;
          break;
        }
        const res = await request(url);
        const body = await readJson<unknown>(res);
        if (!Array.isArray(body)) throw new CanvasError('Canvas yanıtı beklenen biçimde değil.');
        items.push(...(body as T[]));
        const next = nextLink(res.headers.get('link'));
        url = next ? sameOriginApi(next) : null;
        if (next && !url) {
          // A next link to another host is never followed (the token must not leave the Canvas origin).
          listPartial = true;
          partial = true;
        }
      }
      return { items, partial: listPartial };
    },
    async download(fileUrl: string, maxBytes: number) {
      const res = await openFile(fileUrl, TIMEOUT_MS);
      const bytes = await readBoundedBytes(res, maxBytes);
      return { bytes, contentType: res.headers.get('content-type') };
    },
    openDownload: (fileUrl: string) => openFile(fileUrl, STREAM_TIMEOUT_MS),
  };
}

/** Converts Canvas HTML (announcements) into short plain text. */
export function htmlToText(html: string | null | undefined, max = 1500): string {
  if (!html) return '';
  const text = html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** ISO timestamp → "YYYY-MM-DD HH:mm" in Europe/Istanbul (null stays null). */
export function localTime(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? `${istanbulDateOf(ms)} ${istanbulTimeOf(ms)}` : null;
}
