// Envantere AI ile ekleme: fotoğraftaki (parça, fatura, sepet ekranı), PDF faturadaki, ürün sayfası bağlantısındaki
// ya da dağınık metindeki ürünleri tanır. PDF yalnızca Gemini ile çalışır (Groq PDF okumaz). Bağlantıda önce sayfayı
// Worker getirir ve metni `link-page.ts` çıkarır ({ text, pageUrl } → iki sağlayıcı da); olmazsa Gemini'nin
// "URL context" aracı ({ url }) yedek yoldur. Bu yüzden CSP'ye yeni kaynak gerekmez.
// Ses yazıya dökme ile aynı kullanıcı anahtarını (Ayarlar → AI yazıya dökme) kullanır; istek tarayıcıdan
// doğrudan Gemini/Groq'a gider (CSP connect-src zaten izinli), anahtar Worker'a veya yedeğe gitmez.
import { DEFAULT_CATEGORIES } from './inventory.ts';
import {
  GEMINI_URL,
  googleKeyError,
  providerLabel,
  withProviderDetail,
  type FetchLike,
  type TranscribeConfig,
} from './transcribe.ts';
import { normalizeRows, type BulkRow } from '../inventory/bulk.ts';
import { extractPageText, fetchLinkPage, hasUsefulText, type LinkPageResult } from './link-page.ts';

export type InventoryAiErrorCode = 'invalid_key' | 'quota' | 'too_large' | 'network' | 'failed' | 'unsupported';

export class InventoryAiError extends Error {
  code: InventoryAiErrorCode;
  /** Gemini düşünme ayarını (thinkingConfig) reddetti; ayarsız yeniden denenebilir. */
  thinkingRejected = false;
  constructor(code: InventoryAiErrorCode, message: string) {
    super(message);
    this.name = 'InventoryAiError';
    this.code = code;
  }
}

const IMAGE_TYPE_RE = /^image\/(jpeg|png|webp)$/;

function validateFiles(files: readonly Blob[], gemini: boolean) {
  const max = gemini ? MAX_FILES_GEMINI : MAX_FILES_GROQ;
  if (files.length > max)
    throw new InventoryAiError(
      'too_large',
      gemini ? 'Tek seferde en çok 10 dosya tanınabilir.' : 'Groq ile tek seferde en çok 5 fotoğraf tanınabilir.',
    );
  let total = 0;
  for (const file of files) {
    total += file.size;
    if (file.type === 'application/pdf') {
      if (!gemini)
        throw new InventoryAiError('unsupported', 'PDF okuma yalnızca Gemini anahtarıyla çalışır; faturanın ekran görüntüsünü dene.');
      if (file.size > MAX_PDF_BYTES) throw new InventoryAiError('too_large', 'PDF çok büyük (en fazla ~14 MB).');
      continue;
    }
    if (!IMAGE_TYPE_RE.test(file.type))
      throw new InventoryAiError(
        'unsupported',
        files.length === 1 && !file.type.startsWith('image/') && gemini
          ? 'Bu dosya PDF değil.'
          : 'Bu fotoğraf biçimi desteklenmiyor (JPEG, PNG veya WebP).',
      );
    if (file.size > MAX_IMAGE_BYTES) throw new InventoryAiError('too_large', 'Fotoğraf çok büyük (en fazla ~3,5 MB).');
  }
  // Gemini satır içi istek ~20 MB; base64 %33 büyütür. Groq görsel isteği base64 ~4 MB.
  if (total > (gemini ? MAX_PDF_BYTES : MAX_IMAGE_BYTES))
    throw new InventoryAiError(
      'too_large',
      gemini ? 'Dosyaların toplamı çok büyük (en fazla ~14 MB).' : 'Groq ile fotoğrafların toplamı en fazla ~3,5 MB olabilir.',
    );
}

const GROQ_CHAT_URL = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_VISION_MODEL = 'meta-llama/llama-4-scout-17b-16e-instruct';
// Groq görsel isteğinde base64 en çok ~4 MB; küçültülmüş JPEG genelde 300–900 kB olur.
export const MAX_IMAGE_BYTES = 3_500_000;
export const IMAGE_MAX_EDGE = 1600;
// Gemini satır içi isteği ~20 MB ile sınırlı; base64 %33 büyüttüğü için PDF en çok ~14 MB.
export const MAX_PDF_BYTES = 14 * 1024 * 1024;
export const MAX_URL_LENGTH = 2000;

// Birden çok dosya tek istekte gider: aynı siparişin kaydırılmış ekran görüntülerindeki tekrar eden satırları
// model bir kez sayabilsin (ayrı isteklerde adetler iki kez toplanırdı).
export const MAX_FILES_GEMINI = 10;
// Groq Llama 4 Scout istek başına en çok 5 görsel kabul eder.
export const MAX_FILES_GROQ = 5;

export type AiInput =
  | { image: Blob }
  | { pdf: Blob }
  | { files: Blob[] }
  | { url: string }
  | { text: string; pageUrl?: string };
type AiKind = 'image' | 'pdf' | 'files' | 'url' | 'page' | 'text';

export function inventoryPrompt(kind: AiKind, url = ''): string {
  const source = {
    image: 'Bu fotoğraftaki elektronik parçaları, ürünleri ya da alışveriş/fatura/sepet satırlarını listele.',
    pdf: 'Bu PDF belgesindeki (fatura, sipariş özeti, irsaliye) ürün satırlarını listele.',
    files: [
      'Bu dosyalardaki (fotoğraf, ekran görüntüsü, PDF fatura) elektronik parçaları ve alışveriş/fatura/sepet satırlarını tek listede topla.',
      'Görseller aynı listenin kaydırılmış ekran görüntüleri olabilir: aynı satır (aynı ad, adet ve fiyat) birden çok görselde görünüyorsa bir kez say.',
      'Farklı siparişlerde ya da fotoğraflarda gerçekten ayrı duran aynı ürünün adetlerini topla.',
    ].join('\n'),
    url: [
      `Şu bağlantıdaki sayfayı aç ve satılan ürünü/ürünleri listele: ${url}`,
      'Set ya da kit ise içindeki parçaları ayrı ayrı yaz. quantity olarak paket adedini kullan (ör. "10\'lu paket" → 10).',
      'Sayfa açılamazsa ya da ürün yoksa {"items":[]} döndür.',
    ].join('\n'),
    page: [
      `Aşağıdaki metin şu ürün sayfasından alındı: ${url}`,
      'Satılan ürünü listele. Set ya da kit ise ürünün kendisini değil, paket içeriğindeki parçaları ayrı ayrı yaz.',
      'Satırdaki adedi kullan ("5 Adet 5mm led" → 5). Bir satırda birden çok değer ya da renk varsa',
      '(ör. "10 Adet 220R, 1K ve 10K Direnç") her değeri ayrı satır yap ve adedi her birine ver.',
      'Menü, kategori, benzer ürün, yorum, kargo ve kampanya metinlerini atla.',
    ].join('\n'),
    text: 'Aşağıdaki metindeki ürünleri (alışveriş listesi, sipariş, sepet) listele.',
  }[kind];
  return [
    source,
    'Her ürün için: ad (kısa Türkçe, ör. "Arduino Nano", "Direnç"), özellik (değer, ör. "10 kΩ ¼W", "100 nF", "5 mm kırmızı"; yoksa ""),',
    `kategori (yalnızca şunlardan biri: ${DEFAULT_CATEGORIES.join(', ')}), adet (tam sayı; görünmüyorsa 1).`,
    'Entegre: 555, LM358, 74HC595, L7805 gibi tek tümleşik devre çipleri; aynı çip bir kart üzerindeyse Modül.',
    'Fiyat, kargo, indirim ve toplam satırlarını atla. Emin olmadığın ürünü uydurma.',
    // Kısa biçim: anahtar adları her üründe tekrar etmez; 40 kalemlik kitte yanıt ~%40 kısalır, o kadar erken biter.
    'Yalnızca JSON döndür; her ürün [ad, özellik, kategori, adet] dizisidir:',
    '{"items":[["Arduino Nano","","Mikrodenetleyici",2],["Direnç","10 kΩ ¼W","Direnç",10]]}',
  ].join('\n');
}

/** Yapıştırılan bağlantıyı doğrular; şema yoksa https:// ekler. Geçersizse null. */
export function normalizeProductUrl(input: string): string | null {
  const raw = input.trim();
  if (!raw || raw.length > MAX_URL_LENGTH || /\s/.test(raw)) return null;
  const withScheme = /^[a-z][a-z\d+.-]*:/i.test(raw) ? raw : `https://${raw}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (!url.hostname.includes('.')) return null;
    return url.href;
  } catch {
    return null;
  }
}

type UrlMeta = { urlRetrievalStatus?: string; url_retrieval_status?: string };
type GeminiResponse = {
  candidates?: {
    content?: { parts?: { text?: string }[] };
    urlContextMetadata?: { urlMetadata?: UrlMeta[] };
    url_context_metadata?: { url_metadata?: UrlMeta[] };
  }[];
};

/** URL context meta verisi varsa ve hiçbir bağlantı başarıyla açılmadıysa true. */
export function urlRetrievalFailed(data: GeminiResponse): boolean {
  const candidate = data.candidates?.[0];
  const list = candidate?.urlContextMetadata?.urlMetadata ?? candidate?.url_context_metadata?.url_metadata ?? [];
  if (list.length === 0) return false;
  return !list.some((m) => (m.urlRetrievalStatus ?? m.url_retrieval_status) === 'URL_RETRIEVAL_STATUS_SUCCESS');
}

function statusError(status: number, body: string, label: string): InventoryAiError {
  const keyProblem = googleKeyError(status, body);
  if (keyProblem) return new InventoryAiError('invalid_key', keyProblem);
  if (status === 404) return new InventoryAiError('failed', 'AI modeli bulunamadı; uygulamanın güncellenmesi gerekiyor.');
  if (status === 401 || status === 403 || (status === 400 && /api[_ -]?key|invalid[_ -]?key|unauthenticated/i.test(body)))
    return new InventoryAiError(
      'invalid_key',
      withProviderDetail('Anahtar reddedildi; Ayarlar → AI yazıya dökme bölümünden kontrol et.', body, label),
    );
  if (status === 429) return new InventoryAiError('quota', 'Sağlayıcının kota sınırı doldu; biraz sonra tekrar dene.');
  if (status === 413) return new InventoryAiError('too_large', 'Fotoğraf çok büyük.');
  const error = new InventoryAiError('failed', withProviderDetail(`Ürünler tanınamadı (HTTP ${status}).`, body, label));
  error.thinkingRejected = status === 400 && /thinking/i.test(body);
  return error;
}

async function send(fetchFn: FetchLike, url: string, init: RequestInit): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchFn(url, init);
  } catch {
    throw new InventoryAiError('network', 'Sağlayıcıya ulaşılamadı.');
  }
  if (!response.ok) {
    let body = '';
    try {
      body = (await response.text()).slice(0, 4000);
    } catch {
      // Gövde okunamazsa durum kodu yeter.
    }
    throw statusError(response.status, body, providerLabel(url));
  }
  try {
    return await response.json();
  } catch {
    throw new InventoryAiError('failed', 'Sağlayıcı yanıtı okunamadı.');
  }
}

async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** Model yanıtındaki JSON'u (kod bloğu içinde olsa da) satırlara çevirir. */
export function parseAiItems(raw: string): BulkRow[] {
  const text = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start < 0 || end <= start) throw new InventoryAiError('failed', 'Sağlayıcı yanıtı okunamadı.');
    try {
      data = JSON.parse(text.slice(start, end + 1));
    } catch {
      throw new InventoryAiError('failed', 'Sağlayıcı yanıtı okunamadı.');
    }
  }
  const list = Array.isArray(data) ? data : (data as { items?: unknown })?.items;
  return normalizeRows(list);
}

export async function recognizeInventory(
  input: AiInput,
  config: TranscribeConfig,
  fetchFn: FetchLike = (url, init) => fetch(url, init),
): Promise<BulkRow[]> {
  const gemini = config.provider === 'gemini';
  // Tek görsel, tek PDF ve çoklu dosya aynı yoldan gider; istem dosya türüne göre seçilir.
  const files = 'image' in input ? [input.image] : 'pdf' in input ? [input.pdf] : 'files' in input ? input.files : null;
  let url = '';
  let kind: AiKind = 'text';
  if (files) {
    validateFiles(files, gemini);
    if (files.length === 0) return [];
    kind = files.length > 1 ? 'files' : files[0].type === 'application/pdf' ? 'pdf' : 'image';
  } else if ('url' in input) {
    if (!gemini) throw new InventoryAiError('unsupported', 'Bağlantıdan ekleme yalnızca Gemini anahtarıyla çalışır.');
    const normalized = normalizeProductUrl(input.url);
    if (!normalized) throw new InventoryAiError('unsupported', 'Geçerli bir bağlantı gir (https://…).');
    url = normalized;
    kind = 'url';
  } else if (!('text' in input) || !input.text.trim()) {
    return [];
  } else if (input.pageUrl) {
    url = input.pageUrl;
    kind = 'page';
  }
  const text = 'text' in input ? input.text.slice(0, 12000) : '';
  const withText = kind === 'text' || kind === 'page';

  if (gemini) {
    const parts: unknown[] = [{ text: withText ? `${inventoryPrompt(kind, url)}\n\n---\n${text}` : inventoryPrompt(kind, url) }];
    for (const file of files ?? []) parts.push({ inline_data: { mime_type: file.type, data: await toBase64(file) } });
    const tools = kind === 'url' ? [{ url_context: {} }] : undefined;
    // Gemini 3 ailesinde sıcaklığı düşürmek döngüye/kalite kaybına yol açabildiği için varsayılan değer kalır.
    // Liste çıkarmak derin akıl yürütme istemez: düşük düşünme düzeyi yanıtı belirgin hızlandırır. Hazır metinde
    // (sayfa, liste) görsel yorumlama da yoktur; en düşük düzey ("minimal") yeterlidir.
    const levels = withText ? ['minimal', 'low'] : ['low'];
    const generationConfig: Record<string, unknown> = { thinkingConfig: { thinkingLevel: levels[0] } };
    // Araç (url_context) kullanılırken JSON yanıt türü güvenilir değil; o durumda parseAiItems metinden ayıklar.
    if (!tools) generationConfig.responseMimeType = 'application/json';
    const request = (generation: Record<string, unknown>) => ({
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': config.key },
      body: JSON.stringify({ contents: [{ parts }], ...(tools ? { tools } : {}), generationConfig: generation }),
    });
    // Model bir düzeyi tanımazsa (400, "thinking") sıradaki, en sonda ayarsız denenir; özellik bozulmaz, yalnızca yavaşlar.
    const { thinkingConfig: _drop, ...plain } = generationConfig;
    const attempts = [...levels.map((level) => ({ ...plain, thinkingConfig: { thinkingLevel: level } })), plain];
    let data: GeminiResponse | null = null;
    for (const [index, generation] of attempts.entries()) {
      try {
        data = (await send(fetchFn, GEMINI_URL, request(generation))) as GeminiResponse;
        break;
      } catch (cause) {
        if (!(cause instanceof InventoryAiError) || !cause.thinkingRejected || index === attempts.length - 1) throw cause;
      }
    }
    if (!data) throw new InventoryAiError('failed', 'Sağlayıcı yanıtı okunamadı.');
    if (tools && urlRetrievalFailed(data))
      throw new InventoryAiError(
        'failed',
        'Sayfa açılamadı; giriş isteyen ya da botları engelleyen bir site olabilir. Ekran görüntüsü veya PDF dene.',
      );
    const raw = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
    return parseAiItems(raw);
  }

  // Buraya yalnızca Groq + görsel/metin gelir (PDF ve bağlantı yukarıda reddedildi).
  const content: unknown = files
    ? [
        { type: 'text', text: inventoryPrompt(kind) },
        ...(await Promise.all(
          files.map(async (file) => ({
            type: 'image_url',
            image_url: { url: `data:${file.type};base64,${await toBase64(file)}` },
          })),
        )),
      ]
    : `${inventoryPrompt(kind, url)}\n\n---\n${text}`;
  const data = (await send(fetchFn, GROQ_CHAT_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: GROQ_VISION_MODEL,
      temperature: 0.1,
      response_format: { type: 'json_object' },
      messages: [{ role: 'user', content }],
    }),
  })) as { choices?: { message?: { content?: string } }[] };
  return parseAiItems(data.choices?.[0]?.message?.content ?? '');
}

/**
 * Bağlantıdan tanıma: önce sayfayı Worker getirir ve metni AI okur (Gemini ve Groq). Sayfa alınamaz ya da
 * okunabilir metin çıkmazsa (içerik betikle yükleniyor) Gemini'de "URL context" aracı yedek olarak denenir.
 */
export async function recognizeFromLink(
  input: string,
  config: TranscribeConfig,
  fetchFn: FetchLike = (url, init) => fetch(url, init),
  fetchPage: (url: string) => Promise<LinkPageResult> = (url) => fetchLinkPage(url),
): Promise<BulkRow[]> {
  const url = normalizeProductUrl(input);
  if (!url) throw new InventoryAiError('unsupported', 'Geçerli bir bağlantı gir (https://…).');
  const gemini = config.provider === 'gemini';
  let pageError = '';
  const page = await fetchPage(url);
  if (page.ok) {
    const text = extractPageText(page.html, page.url);
    if (hasUsefulText(text)) {
      return recognizeInventory({ text, pageUrl: page.url }, config, fetchFn);
    } else {
      pageError = 'Sayfada okunabilir ürün metni yok.';
    }
  } else {
    pageError = page.error;
  }
  if (!gemini) throw new InventoryAiError('failed', `${pageError || 'Sayfa okunamadı.'} Ekran görüntüsü dene.`);
  try {
    return await recognizeInventory({ url }, config, fetchFn);
  } catch (cause) {
    // Google da açamadıysa asıl neden (sitenin yanıtı) daha açıklayıcıdır.
    if (pageError && cause instanceof InventoryAiError && cause.code === 'failed')
      throw new InventoryAiError('failed', `${pageError} Ekran görüntüsü veya PDF dene.`);
    throw cause;
  }
}

/** Tarayıcıda fotoğrafı en uzun kenarı 1600 px olan JPEG'e küçültür; olmazsa dosyayı olduğu gibi döner. */
export async function downscaleImage(file: Blob): Promise<Blob> {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, IMAGE_MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    return blob ?? file;
  } catch {
    return file;
  }
}
