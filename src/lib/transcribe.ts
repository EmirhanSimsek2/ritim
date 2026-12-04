// §5.4 (B): kullanıcının kendi anahtarıyla tarayıcıdan doğrudan Gemini/Groq'a yazıya dökme.
// Anahtar yalnızca bu cihazın localStorage'ında durur; Worker'a veya yedeğe asla gitmez.

export type TranscribeProvider = 'gemini' | 'groq';
export type TranscribeLang = 'tr' | 'en';
export type TranscribeResult = { transcript: string; summary: string[] };
export type TranscribeConfig = { provider: TranscribeProvider; key: string };
export type TranscribeSource = 'user' | 'workers' | 'none';
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export type TranscribeErrorCode =
  | 'invalid_key'
  | 'quota'
  | 'too_large'
  | 'network'
  | 'failed';

export class TranscribeError extends Error {
  code: TranscribeErrorCode;
  constructor(code: TranscribeErrorCode, message: string) {
    super(message);
    this.name = 'TranscribeError';
    this.code = code;
  }
}

export const TRANSCRIBE_PROVIDERS: readonly TranscribeProvider[] = ['gemini', 'groq'];
export const TRANSCRIBE_STORAGE_KEYS = {
  provider: 'ritim.transcribe.provider',
  key: 'ritim.transcribe.key',
} as const;
export const TRANSCRIBE_SETTINGS_HINT =
  'Yazıya dökmek için Ayarlar → "AI yazıya dökme" bölümünde kendi Gemini/Groq anahtarını ekle.';

// Gemini satır içi (inline) isteği ~20 MB ile sınırlı; base64 %33 büyütür.
export const GEMINI_MAX_AUDIO_BYTES = 14 * 1024 * 1024;
export const GROQ_MAX_AUDIO_BYTES = 25 * 1024 * 1024;

const GEMINI_URL =
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';
const GROQ_STT_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';
const GROQ_CHAT_URL = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_STT_MODEL = 'whisper-large-v3-turbo';
const GROQ_CHAT_MODEL = 'llama-3.1-8b-instant';

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function isProvider(value: unknown): value is TranscribeProvider {
  return value === 'gemini' || value === 'groq';
}

export function loadTranscribeConfig(
  storage: StorageLike | null = defaultStorage(),
): TranscribeConfig | null {
  if (!storage) return null;
  try {
    const provider = storage.getItem(TRANSCRIBE_STORAGE_KEYS.provider);
    const key = (storage.getItem(TRANSCRIBE_STORAGE_KEYS.key) ?? '').trim();
    return isProvider(provider) && key ? { provider, key } : null;
  } catch {
    return null;
  }
}

export function saveTranscribeConfig(
  config: TranscribeConfig,
  storage: StorageLike | null = defaultStorage(),
): boolean {
  const key = config.key.trim();
  if (!storage || !isProvider(config.provider) || !key) return false;
  try {
    storage.setItem(TRANSCRIBE_STORAGE_KEYS.provider, config.provider);
    storage.setItem(TRANSCRIBE_STORAGE_KEYS.key, key);
    return true;
  } catch {
    return false;
  }
}

export function clearTranscribeConfig(storage: StorageLike | null = defaultStorage()) {
  if (!storage) return;
  try {
    storage.removeItem(TRANSCRIBE_STORAGE_KEYS.provider);
    storage.removeItem(TRANSCRIBE_STORAGE_KEYS.key);
  } catch {
    // Depolama erişilemiyorsa silinecek bir şey de yoktur.
  }
}

/** Sıra: kullanıcı seçimi > Workers AI > yok. */
export function pickTranscribeSource(
  config: TranscribeConfig | null,
  workersAiAvailable: boolean,
): TranscribeSource {
  if (config) return 'user';
  return workersAiAvailable ? 'workers' : 'none';
}

function statusError(status: number): TranscribeError {
  if (status === 401 || status === 403 || status === 400)
    return new TranscribeError('invalid_key', 'Anahtar reddedildi; Ayarlar\'dan kontrol et.');
  if (status === 429) return new TranscribeError('quota', 'Sağlayıcının kota sınırı doldu.');
  if (status === 413) return new TranscribeError('too_large', 'Ses dosyası çok büyük.');
  return new TranscribeError('failed', 'Yazıya dökme başarısız oldu.');
}

async function send(fetchFn: FetchLike, url: string, init: RequestInit): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchFn(url, init);
  } catch {
    throw new TranscribeError('network', 'Sağlayıcıya ulaşılamadı.');
  }
  if (!response.ok) throw statusError(response.status);
  try {
    return await response.json();
  } catch {
    throw new TranscribeError('failed', 'Sağlayıcı yanıtı okunamadı.');
  }
}

async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

export function parseSummaryLines(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim())
    .filter(Boolean)
    .slice(0, 3)
    .map((line) => line.slice(0, 300));
}

function summaryInstruction(lang: TranscribeLang) {
  return lang === 'en'
    ? 'Summarize the transcript in 2-3 short bullet points in English. Output only the bullets, one per line.'
    : 'Transkripti 2-3 kısa maddeyle Türkçe özetle. Yalnızca maddeleri, her satıra bir tane yaz.';
}

async function viaGemini(blob: Blob, key: string, lang: TranscribeLang, fetchFn: FetchLike) {
  if (blob.size > GEMINI_MAX_AUDIO_BYTES)
    throw new TranscribeError('too_large', 'Gemini için ses dosyası çok büyük (en fazla ~14 MB).');
  const prompt =
    lang === 'en'
      ? 'Transcribe this audio verbatim, then summarize it in 2-3 short bullets in English.'
      : 'Bu sesi kelimesi kelimesine yazıya dök, sonra 2-3 kısa maddeyle Türkçe özetle.';
  const data = (await send(fetchFn, GEMINI_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { text: prompt },
            { inline_data: { mime_type: blob.type.split(';')[0] || 'audio/webm', data: await toBase64(blob) } },
          ],
        },
      ],
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: {
            transcript: { type: 'STRING' },
            summary: { type: 'ARRAY', items: { type: 'STRING' } },
          },
          required: ['transcript', 'summary'],
        },
      },
    }),
  })) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
  const raw = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
  let parsed: { transcript?: unknown; summary?: unknown };
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new TranscribeError('failed', 'Sağlayıcı yanıtı okunamadı.');
  }
  const transcript = typeof parsed.transcript === 'string' ? parsed.transcript.trim() : '';
  const summary = Array.isArray(parsed.summary)
    ? parsed.summary.filter((s): s is string => typeof s === 'string' && !!s.trim()).slice(0, 3)
    : [];
  return { transcript: transcript.slice(0, 50000), summary: summary.map((s) => s.trim().slice(0, 300)) };
}

async function viaGroq(blob: Blob, key: string, lang: TranscribeLang, fetchFn: FetchLike) {
  if (blob.size > GROQ_MAX_AUDIO_BYTES)
    throw new TranscribeError('too_large', 'Ses dosyası çok büyük (en fazla 25 MB).');
  const auth = { Authorization: `Bearer ${key}` };
  const form = new FormData();
  form.append('file', blob, 'audio');
  form.append('model', GROQ_STT_MODEL);
  form.append('language', lang);
  form.append('response_format', 'json');
  const stt = (await send(fetchFn, GROQ_STT_URL, { method: 'POST', headers: auth, body: form })) as {
    text?: string;
  };
  const transcript = (stt.text ?? '').trim().slice(0, 50000);
  let summary: string[] = [];
  if (transcript) {
    try {
      const chat = (await send(fetchFn, GROQ_CHAT_URL, {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: GROQ_CHAT_MODEL,
          messages: [
            { role: 'system', content: summaryInstruction(lang) },
            { role: 'user', content: transcript.slice(0, 12000) },
          ],
        }),
      })) as { choices?: { message?: { content?: string } }[] };
      summary = parseSummaryLines(chat.choices?.[0]?.message?.content ?? '');
    } catch {
      // Özet başarısızsa yazıya dökme sonucu yine de döner.
    }
  }
  return { transcript, summary };
}

export async function transcribeWithKey(
  blob: Blob,
  config: TranscribeConfig,
  options: { lang?: TranscribeLang; fetch?: FetchLike } = {},
): Promise<TranscribeResult> {
  const lang = options.lang ?? 'tr';
  const fetchFn: FetchLike = options.fetch ?? ((input, init) => fetch(input, init));
  return config.provider === 'gemini'
    ? viaGemini(blob, config.key, lang, fetchFn)
    : viaGroq(blob, config.key, lang, fetchFn);
}
