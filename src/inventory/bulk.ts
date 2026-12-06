// Envantere toplu ekleme: alışveriş listesi / sepet metnini satırlara ayırır, adet + değer + kategori çıkarır.
// AI'sız ve deterministik çalışır; AI (fotoğraf) sonucu da aynı satır biçimine normalize edilir.
import { DEFAULT_CATEGORIES, MAX_QUANTITY, type InventoryItem } from '../lib/inventory.ts';
import { foldTr } from '../lib/search.ts';

export type BulkRow = { name: string; spec: string; category: string; quantity: number };
export type BulkPlanRow = BulkRow & { key: string; existing: InventoryItem | null };

export const MAX_BULK_ROWS = 100;

const UNIT_AFTER_NUMBER = /^(?:mm|cm|m|v|a|ma|w|k|kΩ|kohm|ohm|Ω|uf|µf|nf|pf|mah|mhz|ghz|pin|li|lü|lu|v'luk|x\d)\b/i;
const QTY_WORD = '(?:adet|ad\\.?|pcs|pc|tane|parça|parca|pieces|piece)';
const PRICE_RE = /(?:₺|\$|€|£)\s?\d[\d.,]*|\d[\d.,]*\s?(?:₺|TL|TRY|USD|EUR|\$|€)(?=\s|$|[),;])/gi;
const BULLET_RE = /^\s*(?:[-*•·▪◦–]|\d{1,3}[.)](?=\s)|\[\s?[xX✓ ]?\s?\])\s*/;

// Değer/özellik belirteçleri: direnç, kapasite, gerilim, akım, güç, boyut, frekans.
const SPEC_RES = [
  /\b\d+(?:[.,]\d+)?\s?(?:[kKmM]\s?(?:Ω|ohm)|Ω|ohm)(?=\s|$|[,;)])/g,
  /\b\d+(?:[.,]\d+)?[kKM](?=\s|$|[,;)])/g,
  /\b\d+(?:[.,]\d+)?\s?(?:[pnuµ]F)\b/gi,
  /\b\d+(?:[.,]\d+)?\s?(?:mAh|mA|V|A)\b/g,
  /(?:¼|½|\b1\/4|\b1\/2|\b\d+(?:[.,]\d+)?)\s?W\b/g,
  /\b\d+(?:[.,]\d+)?\s?(?:mm|cm)\b/gi,
  /\b\d+(?:[.,]\d+)?\s?(?:MHz|GHz|kHz)\b/gi,
];

// Tümleşik devre çipleri: zamanlayıcı, op-amp, lojik, regülatör, sürücü, optokuplör. Modül/kart/soket değilse.
const IC_RE =
  /entegre|\bic\b|op-?amp|\bop amp|\b(?:ne|lm|na)\d{3,4}|\b(?:l|lm|ka|mc|ua)?7[89](?:m|l)?(?:05|06|08|09|10|12|15|18|24)\w*|\bams1117|\b(?:sn)?74(?:hc|hct|ls|lvc|ac|act|f)\d{2,4}|\bcd4\d{3}|\buln\d{4}|\bl293|\bmax\d{3,5}|\bpc817|\b4n\d{2}\b|\btlp\d{3}|\btl\d{3}\b|\bua741|\bmcp\d{4}|\bpcf\d{4}|\bdip-?(?:8|14|16|18|20|28|40)\b|\bsoic/;
const NOT_IC_RE = /modul|module|\bkart|board|shield|soket|socket|adapt[oe]r/;

export function isIntegratedCircuit(text: string): boolean {
  const folded = foldTr(text);
  return IC_RE.test(folded) && !NOT_IC_RE.test(folded);
}

const CATEGORY_RULES: [string, RegExp][] = [
  ['Mikrodenetleyici', /arduino|esp32|esp8266|esp-?01|stm32|attiny|atmega|rp2040|raspberry|pico\b|teensy|xiao|nodemcu|wemos|mikrodenetleyici|microcontroller|gelistirme karti/],
  ['Sensör', /sensor|dht\d|hc-?sr0?4|bme\d|bmp\d|mpu-?\d|ldr|pir\b|ds18b20|ultrasonik|ivme|jiroskop|hall|nem olcer|load cell|yuk hucresi/],
  ['Transistör / MOSFET', /transistor|mosfet|bc5\d\d|2n2222|2n3904|2n3906|\birf\w*|irlz\w*|tip1[0-9]{2}|tip3\d/],
  ['Modül', /modul|module|surucu|driver|\brole\b|relay|l298|a4988|drv8825|tb6612|\blcd\b|oled|display|ekran|bluetooth|hc-?05|hc-?06|nrf24|lora|regulator|buck|boost|step.?down|step.?up|sd kart|rtc/],
  ['Kablo / Konnektör', /kablo|cable|jumper|konnektor|connector|header|\bjst\b|terminal|klemens|dupont|soket|socket|usb/],
  ['Kondansatör', /kondansator|kapasitor|capacitor|\d\s?(?:pf|nf|uf|µf)\b/],
  ['Direnç', /direnc|resistor|\bohm\b|Ω|potansiyometre|trimpot/],
  ['LED', /\bled\b|ledler|\brgb\b/],
];

// Sıra önemli: mikrodenetleyici ve sensör (ATtiny, LM35 sensörü) entegreden önce, entegre de transistör/modülden önce
// (L7805 regülatör "Modül" değil, "Entegre").
const EARLY_CATEGORIES = new Set(['Mikrodenetleyici', 'Sensör']);

export function guessCategory(text: string): string {
  const folded = foldTr(text);
  const matches = (re: RegExp) => re.test(folded) || re.test(text.toLowerCase());
  for (const [category, re] of CATEGORY_RULES) if (EARLY_CATEGORIES.has(category) && matches(re)) return category;
  if (isIntegratedCircuit(text)) return 'Entegre';
  for (const [category, re] of CATEGORY_RULES) if (!EARLY_CATEGORIES.has(category) && matches(re)) return category;
  // Yalnızca "10k" gibi bir değer varsa büyük olasılıkla dirençtir.
  if (/^\s*\d+(?:[.,]\d+)?\s?[kKM]?\s?(?:Ω|ohm)?\s*$/.test(text)) return 'Direnç';
  return 'Diğer';
}

function capitalize(text: string): string {
  return text ? text.charAt(0).toLocaleUpperCase('tr') + text.slice(1) : text;
}

function clampQty(n: number): number {
  return Math.max(1, Math.min(MAX_QUANTITY, Math.trunc(n)));
}

function extractQuantity(line: string): { rest: string; quantity: number } {
  const named = line.match(/(?:adet|miktar|qty|quantity)\s*[:=]\s*(\d{1,6})/i);
  if (named) return { rest: line.replace(named[0], ' '), quantity: Number(named[1]) };

  const lead = line.match(new RegExp(`^(\\d{1,6})\\s*(?:[x×*]|${QTY_WORD})?\\s+(.+)$`, 'i'));
  if (lead && !UNIT_AFTER_NUMBER.test(lead[2])) return { rest: lead[2], quantity: Number(lead[1]) };
  const leadX = line.match(/^(\d{1,6})\s*[x×]\s*(.+)$/i);
  if (leadX) return { rest: leadX[2], quantity: Number(leadX[1]) };

  const trail = line.match(
    new RegExp(
      `^(.+?)\\s*(?:[x×]\\s*(\\d{1,6})|(\\d{1,6})\\s*${QTY_WORD}\\.?|\\(\\s*(\\d{1,6})\\s*(?:${QTY_WORD})?\\s*\\)|[-–:]\\s*(\\d{1,6}))\\s*$`,
      'i',
    ),
  );
  if (trail) {
    const n = trail[2] ?? trail[3] ?? trail[4] ?? trail[5];
    return { rest: trail[1], quantity: Number(n) };
  }
  // "direnç 25": sonda çıplak sayı yalnızca küçük harf içeren bir kelimeden sonra adet sayılır
  // ("IRF 540", "LM 7805" gibi model numaraları adet sanılmaz).
  const bare = line.match(/^(.*\s)?(\S+)\s+(\d{1,3})$/u);
  if (bare && /\p{Ll}/u.test(bare[2]) && /^\p{L}+$/u.test(bare[2])) {
    return { rest: `${bare[1] ?? ''}${bare[2]}`, quantity: Number(bare[3]) };
  }
  return { rest: line, quantity: 1 };
}

function splitSpec(text: string): { name: string; spec: string } {
  const found: { index: number; value: string }[] = [];
  let rest = text;
  for (const re of SPEC_RES) {
    rest = rest.replace(re, (match, ...args) => {
      const index = args[args.length - 2] as number;
      found.push({ index, value: match.replace(/\s+/g, ' ').trim() });
      return ' ';
    });
  }
  const name = rest.replace(/\s{2,}/g, ' ').replace(/^[\s,;:/-]+|[\s,;:/-]+$/g, '').trim();
  const spec = found
    .sort((a, b) => a.index - b.index)
    .map((f) => f.value)
    .join(' ');
  // Ad tamamen değerden oluşuyorsa (ör. "10k") adı kategoriden üret.
  if (!name) return { name: '', spec };
  return { name, spec };
}

function cleanLine(raw: string): string {
  return raw
    .replace(BULLET_RE, '')
    .replace(PRICE_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseShoppingLine(raw: string): BulkRow | null {
  const line = cleanLine(raw);
  if (!line || !/[\p{L}\p{N}]/u.test(line)) return null;
  const { rest, quantity } = extractQuantity(line);
  const { name, spec } = splitSpec(rest.trim());
  const category = guessCategory(`${name} ${spec}`.trim() || rest);
  const finalName = capitalize((name || (category !== 'Diğer' ? category : rest)).slice(0, 120));
  if (!finalName) return null;
  return { name: finalName, spec: spec.slice(0, 200), category, quantity: clampQty(quantity || 1) };
}

/** Metni satırlara böler. Tek satırlık ve virgüllü metin ("2 Arduino, 5 LED") virgülden de bölünür. */
export function parseShoppingList(text: string): BulkRow[] {
  const lines = text
    .split(/\r?\n|;/)
    .map((line) => line.trim())
    .filter(Boolean);
  const parts = lines.length === 1 && lines[0].includes(',') ? lines[0].split(',') : lines;
  const rows: BulkRow[] = [];
  for (const part of parts) {
    const row = parseShoppingLine(part);
    if (row) rows.push(row);
    if (rows.length >= MAX_BULK_ROWS) break;
  }
  return mergeDuplicateRows(rows);
}

function rowKey(row: Pick<BulkRow, 'name' | 'spec'>): string {
  return `${foldTr(row.name).replace(/\s+/g, ' ').trim()}|${foldTr(row.spec).replace(/\s+/g, '')}`;
}

export function mergeDuplicateRows(rows: readonly BulkRow[]): BulkRow[] {
  const merged = new Map<string, BulkRow>();
  for (const row of rows) {
    const key = rowKey(row);
    const prev = merged.get(key);
    merged.set(key, prev ? { ...prev, quantity: clampQty(prev.quantity + row.quantity) } : { ...row });
  }
  return [...merged.values()];
}

/** AI ya da elle düzenlenmiş satırları güvenli hale getirir (boş ad atılır, kategori/adet sınırlanır). */
export function normalizeRows(input: unknown): BulkRow[] {
  if (!Array.isArray(input)) return [];
  const rows: BulkRow[] = [];
  const known = new Set<string>(DEFAULT_CATEGORIES);
  for (const entry of input.slice(0, MAX_BULK_ROWS)) {
    // AI kısa biçimi: [ad, özellik, kategori, adet]; nesne biçimi ({ name, spec, … }) de kabul edilir.
    const raw = Array.isArray(entry)
      ? { name: entry[0], spec: entry[1], category: entry[2], quantity: entry[3] }
      : entry;
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const name = typeof r.name === 'string' ? r.name.replace(/\s+/g, ' ').trim().slice(0, 120) : '';
    if (!name) continue;
    const spec = typeof r.spec === 'string' ? r.spec.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
    const qtyRaw = typeof r.quantity === 'number' ? r.quantity : Number(r.quantity);
    const quantity = Number.isFinite(qtyRaw) && qtyRaw >= 1 ? clampQty(qtyRaw) : 1;
    const cat = typeof r.category === 'string' ? r.category.trim() : '';
    const category = known.has(cat) ? cat : guessCategory(`${name} ${spec}`);
    rows.push({ name: capitalize(name), spec, category, quantity });
  }
  return mergeDuplicateRows(rows);
}

/** Her satır için envanterde aynı ad + değerde parça varsa adet artırılır, yoksa yeni parça eklenir. */
export function planBulkAdd(rows: readonly BulkRow[], items: readonly InventoryItem[]): BulkPlanRow[] {
  const byKey = new Map(items.map((item) => [rowKey(item), item]));
  return rows.map((row, index) => ({
    ...row,
    key: `${index}:${rowKey(row)}`,
    existing: byKey.get(rowKey(row)) ?? null,
  }));
}
