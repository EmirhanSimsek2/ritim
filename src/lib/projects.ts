import { z } from 'zod';
import type { InventoryItem } from './inventory.ts';
import { foldTr } from './search.ts';
import { matchesInventory } from './inventory.ts';

// Projeler sekmesi: bir projenin gerekli parçaları ve envanterden aktarılanlar.
// Küçük olduğu için durum yapılandırmasında tutulur (PUT /api/state + 409 kilidi); tüm yapılandırma her
// kayıtta gönderildiğinden (Worker gövde sınırı 250 kB) toplam parça sayısı sınırlıdır.
export const MAX_PROJECTS = 40;
export const MAX_PARTS_PER_PROJECT = 80;
export const MAX_TOTAL_PARTS = 600;
export const MAX_PART_QUANTITY = 100_000;

export const PROJECT_STATUSES = ['active', 'done', 'archived'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

const idSchema = z.string().min(1).max(100);
const timestamp = z.number().finite().nonnegative();

export const projectPartSchema = z
  .object({
    id: idSchema,
    name: z.string().trim().min(1, 'Parça adı boş olamaz.').max(80),
    quantity: z.number().int().min(1).max(MAX_PART_QUANTITY),
    // Bağlı envanter parçası (aktarımda ya da önerinden seçilince kurulur). Silinmişse ada göre eşleşir.
    inventoryId: idSchema.nullable(),
    // Projeye ayrılan adet (eksilmeyen parçada stoktan düşmeden ayrılır).
    allocated: z.number().int().min(0).max(MAX_PART_QUANTITY),
    // Envanterden gerçekten düşülen adet; iade edilirken yalnızca bu kadar geri eklenir.
    taken: z.number().int().min(0).max(MAX_PART_QUANTITY),
  })
  .refine((part) => part.taken <= part.allocated, {
    message: 'Düşülen adet ayrılandan fazla olamaz.',
    path: ['taken'],
  });

export const projectSchema = z.object({
  id: idSchema,
  name: z.string().trim().min(1, 'Proje adı boş olamaz.').max(60),
  note: z.string().max(1000),
  status: z.enum(PROJECT_STATUSES),
  // Notlar & Fikirler'deki bağlı proje alanı (ProjectSpace.id); eski kayıtlarda yok.
  spaceId: idSchema.optional(),
  parts: z
    .array(projectPartSchema)
    .max(MAX_PARTS_PER_PROJECT)
    .refine((parts) => new Set(parts.map((p) => p.id)).size === parts.length, 'Parça kimlikleri tekrarlanamaz.'),
  createdAt: timestamp,
  updatedAt: timestamp,
});

export const projectsSchema = z
  .array(projectSchema)
  .max(MAX_PROJECTS)
  .refine((projects) => new Set(projects.map((p) => p.id)).size === projects.length, 'Proje kimlikleri tekrarlanamaz.')
  .refine(
    (projects) => projects.reduce((sum, p) => sum + p.parts.length, 0) <= MAX_TOTAL_PARTS,
    `Tüm projelerde en fazla ${MAX_TOTAL_PARTS} parça olabilir.`,
  );

export type ProjectPart = z.infer<typeof projectPartSchema>;
export type Project = z.infer<typeof projectSchema>;

export function createProject(name: string, now: number, id: string): Project {
  return { id, name: name.trim(), note: '', status: 'active', parts: [], createdAt: now, updatedAt: now };
}

export function createPart(
  name: string,
  quantity: number,
  id: string,
  inventoryId: string | null = null,
): ProjectPart {
  return { id, name: name.trim(), quantity, inventoryId, allocated: 0, taken: 0 };
}

function norm(text: string): string {
  return foldTr(text).replace(/\s+/g, ' ').trim();
}

function fullName(item: Pick<InventoryItem, 'name' | 'spec'>): string {
  return item.spec ? `${item.name} ${item.spec}` : item.name;
}

/** Yazılan parça adına göre envanter önerileri: tam eşleşme > başta geçen > içeren; sonra stok çok olan. */
export function suggestInventory(query: string, items: readonly InventoryItem[], limit = 5): InventoryItem[] {
  const q = norm(query);
  if (!q) return [];
  const rank = (item: InventoryItem) => {
    const name = norm(item.name);
    const full = norm(fullName(item));
    if (name === q || full === q) return 0;
    if (name.startsWith(q) || full.startsWith(q)) return 1;
    return 2;
  };
  return items
    .filter((item) => matchesInventory(item, query))
    .map((item) => ({ item, r: rank(item) }))
    .sort((a, b) => a.r - b.r || b.item.quantity - a.item.quantity || a.item.name.localeCompare(b.item.name, 'tr'))
    .slice(0, limit)
    .map((entry) => entry.item);
}

/** Parçanın envanterdeki karşılığı: bağlıysa o parça, değilse ada göre en iyi öneri. */
export function findInventoryMatch(
  part: Pick<ProjectPart, 'name' | 'inventoryId'>,
  items: readonly InventoryItem[],
): InventoryItem | null {
  if (part.inventoryId) {
    const linked = items.find((item) => item.id === part.inventoryId);
    if (linked) return linked;
  }
  return suggestInventory(part.name, items, 1)[0] ?? null;
}

export type PartStatus = 'ready' | 'available' | 'partial' | 'empty' | 'missing';

export function remainingQuantity(part: ProjectPart): number {
  return Math.max(0, part.quantity - part.allocated);
}

export function partStatus(part: ProjectPart, item: InventoryItem | null): PartStatus {
  if (remainingQuantity(part) === 0) return 'ready';
  if (!item) return 'missing';
  if (item.reusable) return 'available';
  if (item.quantity <= 0) return 'empty';
  return item.quantity >= remainingQuantity(part) ? 'available' : 'partial';
}

export type TransferPlan = { allocate: number; take: number };

/** Aktarım: eksilmeyen parça stoktan düşmez; diğerlerinde eldeki kadar düşülür. */
export function planTransfer(part: ProjectPart, item: InventoryItem | null): TransferPlan | null {
  const remaining = remainingQuantity(part);
  if (!item || remaining === 0) return null;
  if (item.reusable) return { allocate: remaining, take: 0 };
  const take = Math.min(remaining, item.quantity);
  return take > 0 ? { allocate: take, take } : null;
}

export function applyTransfer(
  project: Project,
  partId: string,
  inventoryId: string,
  plan: TransferPlan,
  now: number,
): Project {
  return {
    ...project,
    updatedAt: now,
    parts: project.parts.map((part) =>
      part.id === partId
        ? { ...part, inventoryId, allocated: part.allocated + plan.allocate, taken: part.taken + plan.take }
        : part,
    ),
  };
}

/** İade: ayrılan adet sıfırlanır; envantere yalnızca düşülen (taken) adet geri eklenir. */
export function applyReturn(project: Project, partId: string, now: number): Project {
  return {
    ...project,
    updatedAt: now,
    parts: project.parts.map((part) => (part.id === partId ? { ...part, allocated: 0, taken: 0 } : part)),
  };
}

export function projectProgress(project: Project): { ready: number; total: number } {
  const ready = project.parts.filter((part) => remainingQuantity(part) === 0).length;
  return { ready, total: project.parts.length };
}

export function upsertProject(projects: readonly Project[], project: Project): Project[] {
  return projects.some((p) => p.id === project.id)
    ? projects.map((p) => (p.id === project.id ? project : p))
    : [project, ...projects];
}

export function sortProjects(projects: readonly Project[]): Project[] {
  const order: Record<ProjectStatus, number> = { active: 0, done: 1, archived: 2 };
  return [...projects].sort((a, b) => order[a.status] - order[b.status] || b.updatedAt - a.updatedAt);
}
