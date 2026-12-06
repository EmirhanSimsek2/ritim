import { z } from 'zod';
import { matchesQuery } from './search.ts';

// Envanter parçası (§9.2). İstemci ve Worker ortak kullanır.
export const MAX_INVENTORY_ITEMS = 5000;
export const MAX_QUANTITY = 1_000_000;

export const DEFAULT_CATEGORIES = [
  'Mikrodenetleyici',
  'Sensör',
  'Transistör / MOSFET',
  'Entegre',
  'Direnç',
  'Kondansatör',
  'LED',
  'Modül',
  'Kablo / Konnektör',
  'Diğer',
] as const;

export const inventoryItemSchema = z.object({
  // Worker rotası (`/api/inventory/:id`) ile aynı karakter kümesi: aksi halde PUT/DELETE 404 verir.
  id: z.string().min(1).max(100).regex(/^[A-Za-z0-9_-]+$/, 'Parça kimliği geçersiz.'),
  name: z.string().trim().min(1, 'Parça adı boş olamaz.').max(120),
  category: z.string().trim().min(1, 'Kategori boş olamaz.').max(40),
  spec: z.string().trim().max(200).default(''),
  quantity: z.number().int('Adet tam sayı olmalı.').min(0).max(MAX_QUANTITY),
  // Eksilmeyen parça (alet, breadboard, multimetre…): projeye aktarılınca stoktan düşmez. Eski kayıtlarda yok.
  reusable: z.boolean().optional(),
  // Azalma uyarısı: adet bu sayının altına düşünce parça "azalan" sayılır. Yoksa ya da 0 ise uyarı yok.
  minQuantity: z.number().int('Uyarı eşiği tam sayı olmalı.').min(0).max(MAX_QUANTITY).optional(),
  createdAt: z.number().finite().nonnegative(),
  updatedAt: z.number().finite().nonnegative(),
  version: z.number().int().min(1),
});

export type InventoryItem = z.infer<typeof inventoryItemSchema>;

// Ad + değer/özellik + kategori üzerinde Türkçe duyarsız arama (§1.3 ile aynı eşleştirici).
export function matchesInventory(item: Pick<InventoryItem, 'name' | 'spec' | 'category'>, query: string): boolean {
  return matchesQuery({ title: item.name, text: item.spec, tags: [item.category] }, query);
}

// ---- Azalma uyarısı ----

/** Eksilmeyen parçalar (alet vb.) stoktan düşmediği için azalma uyarısı almaz. */
export function isLowStock(item: Pick<InventoryItem, 'quantity' | 'minQuantity' | 'reusable'>): boolean {
  return !item.reusable && (item.minQuantity ?? 0) > 0 && item.quantity < (item.minQuantity ?? 0);
}

/** Eşiğe ulaşmak için alınması gereken adet (azalan değilse 0). */
export function lowStockShortage(item: Pick<InventoryItem, 'quantity' | 'minQuantity' | 'reusable'>): number {
  return isLowStock(item) ? (item.minQuantity ?? 0) - item.quantity : 0;
}

/** Azalan parçalar: en çok eksik olan önce, sonra ada göre. */
export function lowStockItems(items: readonly InventoryItem[]): InventoryItem[] {
  return items
    .filter(isLowStock)
    .sort((a, b) => lowStockShortage(b) - lowStockShortage(a) || a.name.localeCompare(b.name, 'tr'));
}

/** Alışveriş listesi satırları ("3 × Direnç 10k"); Hızlı ekle ayrıştırıcısıyla geri okunabilir. */
export function lowStockShoppingList(items: readonly InventoryItem[]): string[] {
  return lowStockItems(items).map(
    (item) => `${lowStockShortage(item)} × ${item.spec ? `${item.name} ${item.spec}` : item.name}`,
  );
}
