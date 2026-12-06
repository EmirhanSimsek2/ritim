// Ürün sayfası bağlantısından okunabilir metin: sayfayı Worker getirir (/api/link-page), metni burada DOMParser çıkarır.
// DOMParser betik çalıştırmaz ve görsel yüklemez; sayfa yalnızca metin kaynağı olarak kullanılır.
import type { FetchLike } from './transcribe.ts';

export const PAGE_TEXT_MAX = 12000;
const DESCRIPTION_MAX = 3000;

export type LinkPageResult = { ok: true; html: string; url: string } | { ok: false; code: string; error: string };

/** Sayfayı kendi Worker'ımız üzerinden getirir ve sitenin karakter kümesiyle çözer. */
export async function fetchLinkPage(url: string, fetchFn: FetchLike = (u, init) => fetch(u, init)): Promise<LinkPageResult> {
  let response: Response;
  try {
    response = await fetchFn('/api/link-page', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });
  } catch {
    return { ok: false, code: 'network', error: 'Sunucuya ulaşılamadı; bağlantını kontrol et.' };
  }
  if (!response.ok) {
    const data = (await response.json().catch(() => null)) as { code?: unknown; error?: unknown } | null;
    return {
      ok: false,
      code: typeof data?.code === 'string' ? data.code : `http_${response.status}`,
      error: typeof data?.error === 'string' ? data.error : `Sayfa getirilemedi (HTTP ${response.status}).`,
    };
  }
  const bytes = await response.arrayBuffer();
  const html = decodeHtml(bytes, response.headers.get('x-link-charset') ?? '');
  return { ok: true, html, url: response.headers.get('x-link-url') || url };
}

/** Başlıktaki karakter kümesi yoksa <meta charset> okunur; tanınmayan küme UTF-8 sayılır. */
export function decodeHtml(bytes: ArrayBuffer, headerCharset = ''): string {
  const head = new TextDecoder('latin1').decode(bytes.slice(0, 4096));
  const meta = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1] ?? '';
  for (const label of [headerCharset, meta, 'utf-8']) {
    if (!label) continue;
    try {
      return new TextDecoder(label).decode(bytes);
    } catch {
      // Bilinmeyen etiket: sıradakini dene.
    }
  }
  return new TextDecoder().decode(bytes);
}

const SKIP = 'script,style,noscript,template,svg,iframe,object,canvas,header,nav,footer,aside,form,select,button,dialog,[hidden],[aria-hidden="true"]';
const BLOCK = new Set([
  'ADDRESS', 'ARTICLE', 'BLOCKQUOTE', 'BR', 'DD', 'DIV', 'DL', 'DT', 'FIGCAPTION', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
  'HR', 'LI', 'MAIN', 'OL', 'P', 'PRE', 'SECTION', 'TABLE', 'TBODY', 'THEAD', 'TR', 'UL',
]);

const clean = (value: string) => value.replace(/[ ​]/g, ' ').replace(/[ \t\f\v]+/g, ' ').trim();

function blockText(root: Node): string {
  const out: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      out.push(node.textContent ?? '');
      return;
    }
    if (node.nodeType !== 1) return;
    const tag = (node as Element).tagName;
    const block = BLOCK.has(tag);
    if (block) out.push('\n');
    if (tag === 'TD' || tag === 'TH') out.push(' ');
    for (const child of Array.from(node.childNodes)) walk(child);
    if (block) out.push('\n');
  };
  walk(root);
  return out
    .join('')
    .split('\n')
    .map(clean)
    .filter(Boolean)
    .join('\n');
}

type LdNode = Record<string, unknown>;

function ldProducts(doc: Document): LdNode[] {
  const found: LdNode[] = [];
  const visit = (value: unknown) => {
    if (Array.isArray(value)) return value.forEach(visit);
    if (!value || typeof value !== 'object') return;
    const node = value as LdNode;
    const type = node['@type'];
    if (type === 'Product' || (Array.isArray(type) && type.includes('Product'))) found.push(node);
    if (node['@graph']) visit(node['@graph']);
  };
  for (const script of Array.from(doc.querySelectorAll('script[type="application/ld+json"]'))) {
    try {
      visit(JSON.parse(script.textContent ?? ''));
    } catch {
      // Bozuk yapılandırılmış veri: atla.
    }
  }
  return found;
}

const metaContent = (doc: Document, selector: string) => clean(doc.querySelector(selector)?.getAttribute('content') ?? '');

/**
 * Ürün sayfasından AI'ya gidecek metin: başlık, yapılandırılmış ürün açıklaması ve ürün adından (h1) başlayan sayfa metni.
 * Menüler, alt bilgi ve formlar atılır; mega menülü mağazalarda ürün bilgisi h1'den sonra geldiği için metin oradan alınır.
 */
export function extractPageText(html: string, url = ''): string {
  if (typeof DOMParser === 'undefined') return '';
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const products = ldProducts(doc);
  const product = products[0];
  const h1 = clean(doc.querySelector('h1')?.textContent ?? '');
  const title =
    h1 ||
    (typeof product?.name === 'string' ? clean(product.name) : '') ||
    metaContent(doc, 'meta[property="og:title"]') ||
    clean(doc.title);
  const description = clean(
    typeof product?.description === 'string'
      ? product.description
      : metaContent(doc, 'meta[property="og:description"]') || metaContent(doc, 'meta[name="description"]'),
  );

  for (const node of Array.from(doc.querySelectorAll(SKIP))) node.remove();
  const root = doc.querySelector('main') ?? doc.body;
  let body = root ? blockText(root) : '';
  if (h1) {
    const at = body.indexOf(h1);
    if (at > 0) body = body.slice(at);
  }

  const lines = [title && `Sayfa: ${title}`, url && `Adres: ${url}`];
  // Açıklama sayfa metninde yoksa (içerik betikle yükleniyor) yapılandırılmış açıklama asıl kaynaktır.
  if (description && !body.replace(/\s+/g, ' ').includes(description.slice(0, 60)))
    lines.push(`Açıklama: ${description.slice(0, DESCRIPTION_MAX)}`);
  const head = lines.filter(Boolean).join('\n');
  return `${head}\n---\n${body}`.slice(0, PAGE_TEXT_MAX).trim();
}

/** Metinde ürün bilgisi olacak kadar içerik var mı (yalnızca başlık değil)? */
export function hasUsefulText(text: string): boolean {
  const body = text.split('\n---\n')[1] ?? '';
  return body.replace(/\s+/g, '').length >= 40 || /\nAçıklama: .{40,}/.test(text);
}
