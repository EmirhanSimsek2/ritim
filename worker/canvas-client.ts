// Minimal read-only Canvas LMS REST client for the MCP Canvas tools.
// Safety rules:
// - GET only; there is no code path that sends POST/PUT/DELETE to Canvas.
// - The token is only ever placed in the Authorization header of requests to the configured Canvas origin.
//   Pagination links pointing elsewhere are not followed, redirects are not followed, and error messages never
//   include the Canvas response body or the token.
// - A per-invocation subrequest budget keeps us inside the Workers Free plan limit (50 subrequests).

export interface CanvasEnv {
  CANVAS_TOKEN?: string;
  CANVAS_BASE_URL?: string;
}

export const MAX_SUBREQUESTS = 40;
const MAX_PAGES = 3;
const TIMEOUT_MS = 10_000;

export class CanvasError extends Error {}

export type CanvasClient = {
  origin: string;
  /** GETs an /api/v1 path (with query) and follows same-origin `next` links up to `pages` pages. */
  list: <T>(pathAndQuery: string, pages?: number) => Promise<{ items: T[]; partial: boolean }>;
  get: <T>(pathAndQuery: string) => Promise<T>;
  readonly partial: boolean;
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

  async function request(url: URL): Promise<Response> {
    if (used >= MAX_SUBREQUESTS) {
      partial = true;
      throw new CanvasError('Canvas istek bütçesi doldu.');
    }
    used++;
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
    if (!res.ok) throw new CanvasError(statusMessage(res.status));
    return res;
  }

  async function readJson<T>(res: Response): Promise<T> {
    try {
      return (await res.json()) as T;
    } catch {
      throw new CanvasError('Canvas yanıtı okunamadı.');
    }
  }

  return {
    origin,
    get partial() {
      return partial;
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

const istanbul = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Istanbul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

/** ISO timestamp → "YYYY-MM-DD HH:mm" in Europe/Istanbul (null stays null). */
export function localTime(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isFinite(d.valueOf()) ? istanbul.format(d) : null;
}
