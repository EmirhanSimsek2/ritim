// Ücretsiz kota koruması: Cloudflare R2 ve Workers AI'da "şu tutarı geçince dur" diye bir harcama sınırı yok.
// Bu yüzden ücretli olabilecek her çağrıdan ÖNCE sayaçtan pay ayrılır; sınır doluysa Cloudflare'e hiç gidilmez.
// Sınırlar ücretsiz kotanın güvenli payla altındadır (R2: 10 GB, A sınıfı 1M/ay, B sınıfı 10M/ay; AI: 10 000 neuron/gün).
// R2 silme işlemleri ücretsizdir ve hiçbir zaman engellenmez (kullanıcı her zaman yer açabilmeli).

export const USAGE_BUDGET = {
  storageBytes: 9 * 1024 * 1024 * 1024, // 10 GB'ın %90'ı (kullanıcı kararı); 1 GB pay sayılmayan yetim nesneler için
  r2ClassAPerMonth: 500_000, // PutObject (yükleme); ücretsiz 1M/ay'ın yarısı
  r2ClassBPerMonth: 5_000_000, // GetObject (görüntüleme, yazıya dökme okuması); ücretsiz 10M/ay'ın yarısı
  aiNeuronsPerDay: 8_000, // ücretsiz 10 000/gün'ün %80'i
  mailAiNeuronsPerDay: 3_000, // aiNeuronsPerDay içinden AGÜ mail ayrıştırmasına en çok bu kadarı (~20 mail/gün)
  canvasAiNeuronsPerDay: 1_500, // Canvas duyuru taraması (~10 duyuru/gün; gerçek hacim ~2/gün)
  canvasOcrNeuronsPerDay: 2_500, // Canvas taranmış PDF OCR alt tavanı (~12 sayfa/gün, temkinli 200 nöron/sayfa)
} as const;

// Whisper large-v3-turbo ≈ 47 neuron/dakika (Cloudflare fiyat tablosu). Süre bilinmediği için kötümser tahmin:
// ses en düşük 16 kbit/s (2 000 bayt/s) kabul edilir → gerçek tüketimden fazla sayılır, asla eksik değil.
const WHISPER_NEURONS_PER_MINUTE = 47;
const ASSUMED_MIN_BYTES_PER_SECOND = 2_000;
// Text model (`TEXT_MODEL`, Llama 3.3 70B fp8-fast): 26,668 neurons per 1M input tokens, 204,805 per 1M output tokens
// (Cloudflare pricing page, 2026-12-29). Recalculate both shares below when the model changes.
// Voice summary: ≤12,000 characters in (~4,000 tokens, ~107 neurons) + max_tokens 400 (~82) ≈ 190.
const SUMMARY_NEURONS = 300;
// One mail or announcement: ≤4,000 characters plus the instructions (~2,500 tokens, ~67 neurons) and a short JSON answer
// (~250 tokens, ~51) ≈ 120. An answer that fills max_tokens 512 costs ~170; the daily limits leave 20% of the free
// quota unused for that.
export const MAIL_AI_NEURONS = 150;
// Conservative per-page reservation for Workers AI vision OCR (@cf/moondream/moondream3.1-9B-A2B):
// worst case with max_tokens=1500 is ~1,500 * 90,909/1M (~136 neurons output) + ~2,000 * 27,273/1M (~55 neurons input)
// ~= 191 neurons/page, safely covered by the 200-neuron reservation.
export const CANVAS_OCR_NEURONS_PER_PAGE = 200;

export function estimateTranscribeNeurons(audioBytes: number): number {
  const minutes = Math.max(1, Math.ceil(audioBytes / ASSUMED_MIN_BYTES_PER_SECOND / 60));
  return minutes * WHISPER_NEURONS_PER_MINUTE + SUMMARY_NEURONS;
}

const monthKey = (now: number) => new Date(now).toISOString().slice(0, 7);
const dayKey = (now: number) => new Date(now).toISOString().slice(0, 10);

/** Sayaçtan `amount` kadar pay ayırır; toplam `limit`i aşacaksa hiçbir şey yazmaz ve false döner (tek atomik SQL). */
export async function reserveUsage(db: D1Database, key: string, amount: number, limit: number): Promise<boolean> {
  if (amount > limit) return false;
  const row = await db
    .prepare(
      'INSERT INTO usage_counters(key,amount) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET amount=amount+?2 WHERE amount+?2<=?3 RETURNING amount',
    )
    .bind(key, amount, limit)
    .first<{ amount: number }>();
  return row !== null;
}

/** Başarısız olan (Cloudflare'e ulaşmayan) çağrının payını geri verir. */
export async function releaseUsage(db: D1Database, key: string, amount: number): Promise<void> {
  await db.prepare('UPDATE usage_counters SET amount=MAX(amount-?2,0) WHERE key=?1').bind(key, amount).run();
}

export const r2ClassAKey = (now = Date.now()) => `r2a:${monthKey(now)}`;
export const r2ClassBKey = (now = Date.now()) => `r2b:${monthKey(now)}`;
export const aiKey = (now = Date.now()) => `ai:${dayKey(now)}`;
/** AGÜ mail ayrıştırmasının günlük alt tavan sayacı (ortak `ai:` sayacına ek olarak tutulur). */
export const mailAiKey = (now = Date.now()) => `mai:${dayKey(now)}`;
/** Canvas announcement scan's daily sub-cap counter (on top of the shared `ai:` counter). */
export const canvasAiKey = (now = Date.now()) => `cai:${dayKey(now)}`;
/** Canvas PDF OCR's daily sub-cap counter (on top of the shared `ai:` counter). */
export const ocrAiKey = (now = Date.now()) => `ocr:${dayKey(now)}`;

export const reserveR2ClassA = (db: D1Database, now = Date.now()) =>
  reserveUsage(db, r2ClassAKey(now), 1, USAGE_BUDGET.r2ClassAPerMonth);
export const reserveR2ClassB = (db: D1Database, now = Date.now()) =>
  reserveUsage(db, r2ClassBKey(now), 1, USAGE_BUDGET.r2ClassBPerMonth);

/** Yeni dosya eklenince toplam depolama 9 GB'ı aşar mı? (media tablosundaki kayıtlı boyutların toplamı) */
export async function storageAllows(db: D1Database, extraBytes: number): Promise<boolean> {
  const row = await db.prepare('SELECT COALESCE(SUM(bytes),0) AS total FROM media').first<{ total: number }>();
  return Number(row?.total ?? 0) + extraBytes <= USAGE_BUDGET.storageBytes;
}
