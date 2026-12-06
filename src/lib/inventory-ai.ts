// Envantere AI ile ekleme: fotoğraftaki (parça, fatura, sepet ekranı) ya da dağınık metindeki ürünleri tanır.
// Ses yazıya dökme ile aynı kullanıcı anahtarını (Ayarlar → AI yazıya dökme) kullanır; istek tarayıcıdan
// doğrudan Gemini/Groq'a gider (CSP connect-src zaten izinli), anahtar Worker'a veya yedeğe gitmez.
import { DEFAULT_CATEGORIES } from './inventory.ts';
import type { FetchLike, TranscribeConfig } from './transcribe.ts';
import { normalizeRows, type BulkRow } from '../inventory/bulk.ts';

export type InventoryAiErrorCode = 'invalid_key' | 'quota' | 'too_large' | 'network' | 'failed' | 'unsupported';

export class InventoryAiError extends Error {
  code: InventoryAiErrorCode;
  constructor(code: InventoryAiErrorCode, message: string) {
    super(message);
    this.name = 'InventoryAiError';
    this.code = code;
  }
}

const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';
const GROQ_CHAT_URL = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_VISION_MODEL = 'meta-llama/llama-4-scout-17b-16e-instruct';
// Groq görsel isteğinde base64 en çok ~4 MB; küçültülmüş JPEG genelde 300–900 kB olur.
export const MAX_IMAGE_BYTES = 3_500_000;
export const IMAGE_MAX_EDGE = 1600;

export function inventoryPrompt(kind: 'image' | 'text'): string {
  const source =
    kind === 'image'
      ? 'Bu fotoğraftaki elektronik parçaları, ürünleri ya da alışveriş/fatura/sepet satırlarını listele.'
      : 'Aşağıdaki metindeki ürünleri (alışveriş listesi, sipariş, sepet) listele.';
  return [
    source,
    'Her ürün için: name (kısa Türkçe ad, ör. "Arduino Nano", "Direnç"), spec (değer/özellik, ör. "10 kΩ ¼W", "100 nF", "5 mm kırmızı"; yoksa ""),',
    `category (yalnızca şunlardan biri: ${DEFAULT_CATEGORIES.join(', ')}), quantity (tam sayı adet; görünmüyorsa 1).`,
    'Fiyat, kargo, indirim ve toplam satırlarını atla. Emin olmadığın ürünü uydurma.',
    'Yalnızca JSON döndür: {"items":[{"name":"","spec":"","category":"","quantity":1}]}',
  ].join('\n');
}

function statusError(status: number, body: string): InventoryAiError {
  if (status === 401 || status === 403 || (status === 400 && /api[_ -]?key|invalid[_ -]?key|unauthenticated/i.test(body)))
    return new InventoryAiError('invalid_key', 'Anahtar reddedildi; Ayarlar → AI yazıya dökme bölümünden kontrol et.');
  if (status === 429) return new InventoryAiError('quota', 'Sağlayıcının kota sınırı doldu; biraz sonra tekrar dene.');
  if (status === 413) return new InventoryAiError('too_large', 'Fotoğraf çok büyük.');
  return new InventoryAiError('failed', 'Ürünler tanınamadı.');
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
    throw statusError(response.status, body);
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

export type AiInput = { image: Blob } | { text: string };

export async function recognizeInventory(
  input: AiInput,
  config: TranscribeConfig,
  fetchFn: FetchLike = (url, init) => fetch(url, init),
): Promise<BulkRow[]> {
  const isImage = 'image' in input;
  if (isImage) {
    if (input.image.size > MAX_IMAGE_BYTES) throw new InventoryAiError('too_large', 'Fotoğraf çok büyük (en fazla ~3,5 MB).');
    if (!/^image\/(jpeg|png|webp)$/.test(input.image.type))
      throw new InventoryAiError('unsupported', 'Bu fotoğraf biçimi desteklenmiyor (JPEG, PNG veya WebP).');
  } else if (!input.text.trim()) {
    return [];
  }
  const prompt = inventoryPrompt(isImage ? 'image' : 'text');
  const text = isImage ? '' : input.text.slice(0, 12000);

  if (config.provider === 'gemini') {
    const parts: unknown[] = [{ text: isImage ? prompt : `${prompt}\n\n---\n${text}` }];
    if (isImage) parts.push({ inline_data: { mime_type: input.image.type, data: await toBase64(input.image) } });
    const data = (await send(fetchFn, GEMINI_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': config.key },
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.1 },
      }),
    })) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
    const raw = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
    return parseAiItems(raw);
  }

  const content: unknown = isImage
    ? [
        { type: 'text', text: prompt },
        { type: 'image_url', image_url: { url: `data:${input.image.type};base64,${await toBase64(input.image)}` } },
      ]
    : `${prompt}\n\n---\n${text}`;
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
