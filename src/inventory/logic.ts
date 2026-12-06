import {
  DEFAULT_CATEGORIES,
  MAX_QUANTITY,
  matchesInventory,
  type InventoryItem,
} from '../lib/inventory.ts';
import type { MessageKey } from '../i18n/index.ts';
import { isIntegratedCircuit } from './bulk.ts';

// Envanter arayüzünün saf mantığı (§9.2): filtre, kategoriye gruplama ve hızlı dokunuş birleştirme.
export type InventoryGroup = { category: string; items: InventoryItem[] };

const collator = new Intl.Collator('tr');

// Varsayılan kategoriler Türkçe adla saklanır; gösterimde i18n anahtarına çevrilir. Özel kategoriler olduğu gibi gösterilir.
const CATEGORY_KEYS: Record<string, MessageKey> = {
  Mikrodenetleyici: 'inv.cat.micro',
  Sensör: 'inv.cat.sensor',
  'Transistör / MOSFET': 'inv.cat.transistor',
  Direnç: 'inv.cat.resistor',
  Kondansatör: 'inv.cat.capacitor',
  LED: 'inv.cat.led',
  Modül: 'inv.cat.module',
  'Kablo / Konnektör': 'inv.cat.cable',
  Entegre: 'inv.cat.ic',
  Diğer: 'inv.cat.other',
};

export function categoryLabel(category: string, t: (key: MessageKey) => string): string {
  const key = Object.hasOwn(CATEGORY_KEYS, category) ? CATEGORY_KEYS[category] : undefined;
  return key ? t(key) : category;
}
const defaultOrder = new Map<string, number>(DEFAULT_CATEGORIES.map((name, index) => [name, index]));

// Varsayılan kategoriler kendi sırasıyla, kullanıcı kategorileri Türkçe alfabetik sırayla sonra gelir.
export function compareCategories(a: string, b: string): number {
  const ia = defaultOrder.get(a);
  const ib = defaultOrder.get(b);
  if (ia !== undefined && ib !== undefined) return ia - ib;
  if (ia !== undefined) return -1;
  if (ib !== undefined) return 1;
  return collator.compare(a, b);
}

export function clampQuantity(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(MAX_QUANTITY, Math.max(0, Math.trunc(value)));
}

// Kategori seçicisi: varsayılanlar + parçalarda geçen özel kategoriler (+ düzenlenen parçanın kategorisi).
export function categoryChoices(items: readonly InventoryItem[], extra?: string): string[] {
  const set = new Set<string>(DEFAULT_CATEGORIES);
  for (const item of items) set.add(item.category);
  if (extra?.trim()) set.add(extra.trim());
  return Array.from(set).sort(compareCategories);
}

export const IC_CATEGORY = 'Entegre';

// "Entegre" kategorisi eklenmeden önce başka kategoriye kaydedilmiş çipler (LM555 → Diğer, L7805 → Modül…).
// Otomatik taşınmaz; kullanıcı öneriyi gözden geçirip onaylar.
export function integratedCandidates(items: readonly InventoryItem[], dismissed: ReadonlySet<string> = new Set()): InventoryItem[] {
  return items.filter(
    (item) => item.category !== IC_CATEGORY && !dismissed.has(item.id) && isIntegratedCircuit(`${item.name} ${item.spec}`),
  );
}

// Kategori filtresi: yalnızca parçası olan kategoriler, parça sayısıyla.
export function categoryCounts(items: readonly InventoryItem[]): { category: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(item.category, (counts.get(item.category) ?? 0) + 1);
  return Array.from(counts, ([category, count]) => ({ category, count })).sort((a, b) =>
    compareCategories(a.category, b.category),
  );
}

export function filterInventory(
  items: readonly InventoryItem[],
  query: string,
  category: string | null,
): InventoryItem[] {
  return items.filter(
    (item) => (category === null || item.category === category) && matchesInventory(item, query),
  );
}

export function groupInventory(items: readonly InventoryItem[]): InventoryGroup[] {
  const groups = new Map<string, InventoryItem[]>();
  for (const item of items) {
    const list = groups.get(item.category);
    if (list) list.push(item);
    else groups.set(item.category, [item]);
  }
  return Array.from(groups, ([category, list]) => ({
    category,
    items: list.slice().sort((a, b) => collator.compare(a.name, b.name) || a.id.localeCompare(b.id)),
  })).sort((a, b) => compareCategories(a.category, b.category));
}

export type QuantityBatcher = {
  tap(id: string, quantity: number): void;
  flush(id?: string): Promise<void>;
  hasPending(id: string): boolean;
};

type Slot = {
  pending: number | undefined;
  timer: ReturnType<typeof setTimeout> | null;
  running: Promise<void> | null;
};

// − / + hızlı dokunuşlarını birleştirir: her parça için gecikme dolunca yalnızca SON değer gönderilir.
// Bir gönderim sürerken yeni dokunuş gelirse gönderim bitince son değer ayrıca gönderilir; böylece
// aynı sürümle iki istek yarışmaz (art arda 409 üretmez). Gönderimler parça başına sıralıdır.
export function createQuantityBatcher(options: {
  delayMs: number;
  send: (id: string, quantity: number) => Promise<void>;
}): QuantityBatcher {
  const slots = new Map<string, Slot>();

  const slotOf = (id: string): Slot => {
    let slot = slots.get(id);
    if (!slot) {
      slot = { pending: undefined, timer: null, running: null };
      slots.set(id, slot);
    }
    return slot;
  };

  function run(id: string): Promise<void> {
    const slot = slotOf(id);
    if (slot.running) return slot.running;
    if (slot.timer !== null) {
      clearTimeout(slot.timer);
      slot.timer = null;
    }
    slot.running = (async () => {
      try {
        while (slot.pending !== undefined) {
          const quantity = slot.pending;
          slot.pending = undefined;
          try {
            await options.send(id, quantity);
          } catch {
            // Hata bildirimi send içinde yapılır; döngü yeni dokunuşlar için devam eder.
          }
        }
      } finally {
        slot.running = null;
      }
    })();
    return slot.running;
  }

  return {
    tap(id, quantity) {
      const slot = slotOf(id);
      slot.pending = quantity;
      if (slot.timer !== null) clearTimeout(slot.timer);
      slot.timer = setTimeout(() => {
        slot.timer = null;
        void run(id);
      }, options.delayMs);
    },
    async flush(id) {
      const ids = id === undefined ? Array.from(slots.keys()) : [id];
      await Promise.all(
        ids.map((key) => {
          const slot = slots.get(key);
          if (!slot) return Promise.resolve();
          return slot.pending !== undefined || slot.running ? run(key) : Promise.resolve();
        }),
      );
    },
    hasPending(id) {
      const slot = slots.get(id);
      return !!slot && (slot.pending !== undefined || slot.running !== null);
    },
  };
}
