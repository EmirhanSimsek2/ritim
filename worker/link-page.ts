// Hızlı ekle → Bağlantı: ürün sayfasını Worker getirir, metni tarayıcı (DOMParser) çıkarır, AI yalnızca metni okur.
// Neden Worker: tarayıcı başka sitenin sayfasını CORS yüzünden okuyamaz; Gemini'nin kendi getiricisi de Cloudflare
// korumalı mağazalarda (ör. direnc.net) sık sık "açılamadı" döner. Ücretsiz planın kısa CPU süresi için HTML burada
// ayrıştırılmaz; ham baytlar akış hâlinde ve sınırlı boyutta geri verilir.
//
// Açık vekil olmasın diye: yalnızca oturum açmış kullanıcı (index.ts sırası), yalnızca POST + aynı köken,
// yalnızca http(s) ve varsayılan port, IP adresi / localhost / iç alan adları ve kendi alan adımız yasak,
// yönlendirmeler tek tek aynı kontrolden geçer, yalnızca HTML kabul edilir, boyut ve süre sınırlıdır.

export const LINK_PAGE_MAX_BYTES = 3_000_000;
// HTMLRewriter öncesi ham gövde üst sınırı: dev <script>/yorum akışı CPU/bellek tüketemesin.
const RAW_INPUT_MAX_BYTES = 6_000_000;
const MAX_REDIRECTS = 4;
const TIMEOUT_MS = 12_000;
// Site kurallarının (robots.txt) istediği gibi kendini dürüstçe tanıtan tarayıcı kimliği.
const USER_AGENT = 'Mozilla/5.0 (compatible; PID-Envanter/1.0; kisisel envanter icin tek urun sayfasi okur)';

type Result = { status: number; error: string; code: string };
type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const fail = (status: number, code: string, error: string): Result => ({ status, code, error });

/** Getirilmesine izin verilen adres mi? İzinliyse normalize edilmiş adres, değilse null. */
export function allowedLinkTarget(raw: string, ownHost: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase().replace(/\.+$/, '');
  const own = ownHost.toLowerCase().replace(/\.+$/, '');
  if (!host.includes('.') || host.startsWith('.') || host.includes('..') || host.startsWith('[') || /^[\d.]+$/.test(host) || /^0x/i.test(host)) return null;
  if (/(^|\.)(localhost|local|localdomain|internal|intranet|lan|home|corp|test|invalid|onion|arpa|nip\.io|sslip\.io|localtest\.me|lvh\.me)$/.test(host)) return null;
  if (host === 'metadata.goog' || host.endsWith('.metadata.goog')) return null;
  if (own && host === own) return null;
  return url.href;
}

// Metin çıkarmaya katkısı olmayan bölümler Worker'da atılır (direnc.net: 915 KB → ~515 KB). HTMLRewriter yerel ve
// akışlıdır; JS geri çağrısı yalnızca eşleşen birkaç yüz öğe için çalışır, ücretsiz planın CPU süresine sığar.
// JSON-LD (ürün adı/açıklaması) korunur. Node testlerinde HTMLRewriter yoktur; sayfa olduğu gibi geçer.
const STRIP =
  'script:not([type="application/ld+json"]),style,svg,noscript,iframe,template,object,canvas,video,audio,picture,header,nav,footer';

export function stripPage(response: Response): Response {
  const Rewriter = (globalThis as { HTMLRewriter?: typeof HTMLRewriter }).HTMLRewriter;
  if (!Rewriter) return response;
  return new Rewriter()
    .on(STRIP, { element: (element) => void element.remove() })
    .onDocument({ comments: (comment) => void comment.remove() })
    .transform(response);
}

function limitRawResponse(response: Response): Response {
  const source = response.body;
  if (!source) return response;
  const reader = source.getReader();
  let seen = 0;
  const bounded = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (seen >= RAW_INPUT_MAX_BYTES) {
        await reader.cancel().catch(() => {});
        controller.close();
        return;
      }
      const { done, value } = await reader.read();
      if (done) {
        controller.close();
        return;
      }
      const room = RAW_INPUT_MAX_BYTES - seen;
      const slice = value.byteLength > room ? value.subarray(0, room) : value;
      seen += slice.byteLength;
      controller.enqueue(slice);
      if (seen >= RAW_INPUT_MAX_BYTES) {
        await reader.cancel().catch(() => {});
        controller.close();
      }
    },
    async cancel(reason) {
      await reader.cancel(reason).catch(() => {});
    },
  });
  return new Response(bounded, { status: response.status, statusText: response.statusText, headers: response.headers });
}

async function readLimited(response: Response): Promise<Uint8Array<ArrayBuffer>> {
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < LINK_PAGE_MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    const room = LINK_PAGE_MAX_BYTES - size;
    chunks.push(value.byteLength > room ? value.subarray(0, room) : value);
    size += Math.min(value.byteLength, room);
  }
  // Sınırı aşan sayfanın kalanı indirilmez; ürün bilgisi genellikle ilk megabaytlardadır.
  await reader.cancel().catch(() => {});
  const out = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function linkPageRequest(
  request: Request,
  fetchFn: FetchLike = (input, init) => fetch(input, init),
): Promise<Response | Result> {
  if (request.method !== 'POST') return fail(405, 'method_not_allowed', 'Bu işlem desteklenmiyor.');
  let raw: unknown;
  try {
    const text = await request.text();
    if (text.length > 4000) return fail(400, 'invalid_request', 'İstek çok büyük.');
    raw = JSON.parse(text);
  } catch {
    return fail(400, 'invalid_request', 'İstek biçimini kontrol et.');
  }
  const ownHost = new URL(request.url).hostname;
  const given = raw && typeof raw === 'object' ? (raw as { url?: unknown }).url : undefined;
  let target = typeof given === 'string' ? allowedLinkTarget(given.trim(), ownHost) : null;
  if (!target) return fail(400, 'invalid_url', 'Bu bağlantı açılamaz; herkese açık bir ürün sayfası bağlantısı gir.');

  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let response: Response | null = null;
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      response = await fetchFn(target, {
        method: 'GET',
        redirect: 'manual',
        signal,
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
          'Accept-Language': 'tr-TR,tr;q=0.9,en;q=0.7',
        },
      });
      const location = response.status >= 300 && response.status < 400 ? response.headers.get('location') : null;
      if (!location) break;
      await response.body?.cancel().catch(() => {});
      const next = allowedLinkTarget(new URL(location, target).href, ownHost);
      if (!next || hop === MAX_REDIRECTS)
        return fail(502, 'redirect_blocked', 'Sayfa izin verilmeyen bir adrese yönlendiriyor.');
      target = next;
      response = null;
    }
  } catch (cause) {
    if (cause instanceof Error && (cause.name === 'TimeoutError' || cause.name === 'AbortError'))
      return fail(504, 'timeout', 'Sayfa zamanında yanıt vermedi.');
    return fail(502, 'fetch_failed', 'Sayfaya ulaşılamadı.');
  }
  if (!response) return fail(502, 'fetch_failed', 'Sayfaya ulaşılamadı.');
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    return fail(502, 'upstream_status', `Site sayfayı vermedi (HTTP ${response.status}).`);
  }
  const type = response.headers.get('content-type') ?? '';
  const baseType = type.split(';')[0].trim().toLowerCase();
  if (baseType !== 'text/html' && baseType !== 'application/xhtml+xml') {
    await response.body?.cancel().catch(() => {});
    return fail(415, 'not_html', 'Bağlantı bir web sayfası değil.');
  }
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = await readLimited(stripPage(limitRawResponse(response)));
  } catch (cause) {
    if (cause instanceof Error && (cause.name === 'TimeoutError' || cause.name === 'AbortError'))
      return fail(504, 'timeout', 'Sayfa zamanında yanıt vermedi.');
    return fail(502, 'fetch_failed', 'Sayfa okunamadı.');
  }
  const charset = /charset=["']?([\w-]+)/i.exec(type)?.[1] ?? '';
  // Ham baytlar indirilecek dosya gibi döner: tarayıcı asla HTML olarak yorumlamaz (nosniff + sandbox CSP).
  // text/plain, Cloudflare'in yanıtı sıkıştırması içindir (~515 KB → ~40 KB); çözme tarayıcıda X-Link-Charset ile yapılır.
  return new Response(bytes, {
    status: 200,
    headers: {
      'Content-Type': 'text/plain',
      'Content-Disposition': 'attachment',
      'Content-Security-Policy': "sandbox; default-src 'none'",
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store, private',
      'X-Link-Charset': charset,
      'X-Link-Url': target, // URL.href zaten ASCII'dir (yüzde kodlu, punycode)
    },
  });
}
