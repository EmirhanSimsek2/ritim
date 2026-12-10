import { z } from 'zod';
import { COURSE_ID_RE } from './academics.ts';
import type { InventoryItem } from './inventory.ts';
import { foldTr } from './search.ts';
import { matchesInventory } from './inventory.ts';
import type { TimeBlock } from './timeline.ts';

// Projeler sekmesi: odak/WIP kontrollü proje merkezi + donanım projeleri için gerekli parçalar.
// Küçük olduğu için durum yapılandırmasında tutulur (PUT /api/state + 409 kilidi); tüm yapılandırma her
// kayıtta gönderildiğinden (Worker gövde sınırı 250 kB) toplam parça ve adım sayısı sınırlıdır.
export const MAX_PROJECTS = 40;
export const MAX_PARTS_PER_PROJECT = 80;
export const MAX_TOTAL_PARTS = 600;
export const MAX_PART_QUANTITY = 100_000;
export const MAX_STEPS_PER_PROJECT = 30;
export const MAX_TOTAL_STEPS = 400;
export const DEFAULT_PROJECT_WIP_LIMIT = 2;
export const MIN_PROJECT_WIP_LIMIT = 1;
export const MAX_PROJECT_WIP_LIMIT = 5;
export const STALE_ACTIVE_DAYS = 7;
export const UPCOMING_EXAM_WARN_DAYS = 7;
export const MIN_DUE_YEAR = 2000;
export const MAX_DUE_YEAR = 2100;

export const PROJECT_STATUSES = ['active', 'parked', 'idea', 'done', 'archived'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const PROJECT_KINDS = ['school', 'hardware', 'software', 'other'] as const;
export type ProjectKind = (typeof PROJECT_KINDS)[number];

const idSchema = z.string().min(1).max(100);
const timestamp = z.number().finite().nonnegative();
const courseIdSchema = z.string().regex(COURSE_ID_RE, 'Geçersiz ders kimliği.');
const dueDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Geçerli bir hedef tarihi gir.')
  .refine((value) => {
    const year = Number(value.slice(0, 4));
    if (year < MIN_DUE_YEAR || year > MAX_DUE_YEAR) return false;
    const parsed = new Date(value + 'T12:00:00Z');
    return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
  }, 'Geçerli bir hedef tarihi gir.');

export const projectWipLimitSchema = z
  .number()
  .int()
  .min(MIN_PROJECT_WIP_LIMIT)
  .max(MAX_PROJECT_WIP_LIMIT);

export const projectStepSchema = z.object({
  id: idSchema,
  text: z.string().trim().min(1, 'Adım boş olamaz.').max(160),
  done: z.boolean(),
});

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
  // Tür, ders bağlantısı, teslim tarihi, konum, park notu ve adımlar (eski kayıtlarda opsiyonel).
  kind: z.enum(PROJECT_KINDS).optional(),
  courseId: courseIdSchema.optional(),
  dueDate: dueDateSchema.optional(),
  location: z.string().trim().max(240).optional(),
  parkNote: z.string().trim().max(300).optional(),
  steps: z
    .array(projectStepSchema)
    .max(MAX_STEPS_PER_PROJECT, `Bir projede en fazla ${MAX_STEPS_PER_PROJECT} adım olabilir.`)
    .refine((steps) => new Set(steps.map((s) => s.id)).size === steps.length, 'Adım kimlikleri tekrarlanamaz.')
    .optional(),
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
  )
  .refine(
    (projects) => projects.reduce((sum, p) => sum + (p.steps?.length ?? 0), 0) <= MAX_TOTAL_STEPS,
    `Tüm projelerde en fazla ${MAX_TOTAL_STEPS} adım olabilir.`,
  );

export type ProjectStep = z.infer<typeof projectStepSchema>;
export type ProjectPart = z.infer<typeof projectPartSchema>;
export type Project = z.infer<typeof projectSchema>;

export function createProject(
  name: string,
  now: number,
  id: string,
  options?: { status?: ProjectStatus; kind?: ProjectKind },
): Project {
  const project: Project = {
    id,
    name: name.trim(),
    note: '',
    status: options?.status ?? 'active',
    parts: [],
    createdAt: now,
    updatedAt: now,
  };
  if (options?.kind) project.kind = options.kind;
  return project;
}

export function createStep(text: string, id: string): ProjectStep {
  return { id, text: text.trim(), done: false };
}

export function resolveProjectWipLimit(limit?: number): number {
  if (typeof limit !== 'number' || !Number.isInteger(limit)) return DEFAULT_PROJECT_WIP_LIMIT;
  return Math.max(MIN_PROJECT_WIP_LIMIT, Math.min(MAX_PROJECT_WIP_LIMIT, limit));
}

export function activeProjects(projects: readonly Project[] | undefined): Project[] {
  if (!projects?.length) return [];
  return projects
    .filter((p) => p.status === 'active')
    .sort((a, b) => {
      if (a.dueDate && b.dueDate && a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate);
      if (a.dueDate && !b.dueDate) return -1;
      if (!a.dueDate && b.dueDate) return 1;
      return b.updatedAt - a.updatedAt;
    });
}

/** WIP limiti doluysa yeni kayıt varsayılan "Fikir" olarak açılır; aktif işe bölünme olmaz. */
export function defaultCreateStatus(projects: readonly Project[], wipLimit?: number): ProjectStatus {
  const limit = resolveProjectWipLimit(wipLimit);
  return projects.filter((p) => p.status === 'active').length >= limit ? 'idea' : 'active';
}

export function needsWipSwap(
  projects: readonly Project[],
  targetId: string,
  nextStatus: ProjectStatus,
  wipLimit?: number,
): boolean {
  if (nextStatus !== 'active') return false;
  const target = projects.find((p) => p.id === targetId);
  if (target?.status === 'active') return false;
  const limit = resolveProjectWipLimit(wipLimit);
  return projects.filter((p) => p.status === 'active').length >= limit;
}

/** Bir aktif projeyi park notuyla Parkta'ya alıp hedef projeyi Aktif yapar. */
export function swapActiveProject(
  projects: readonly Project[],
  activateId: string,
  parkId: string,
  parkNote: string,
  now: number,
): Project[] {
  const trimmedNote = parkNote.trim();
  return projects.map((project) => {
    if (project.id === parkId) {
      return {
        ...project,
        status: 'parked',
        parkNote: trimmedNote || project.parkNote,
        updatedAt: now,
      };
    }
    if (project.id === activateId) {
      return { ...project, status: 'active', updatedAt: now };
    }
    return project;
  });
}

export function nextProjectStep(project: Pick<Project, 'steps'>): ProjectStep | null {
  return project.steps?.find((step) => !step.done) ?? null;
}

export function stepProgress(project: Pick<Project, 'steps'>): { done: number; total: number } {
  const steps = project.steps ?? [];
  return { done: steps.filter((step) => step.done).length, total: steps.length };
}

export function addProjectStep(project: Project, text: string, stepId: string, now: number): Project {
  const step = createStep(text, stepId);
  return { ...project, steps: [...(project.steps ?? []), step], updatedAt: now };
}

export function toggleProjectStep(project: Project, stepId: string, now: number): Project {
  const steps = project.steps ?? [];
  if (!steps.some((step) => step.id === stepId)) return project;
  return {
    ...project,
    steps: steps.map((step) => (step.id === stepId ? { ...step, done: !step.done } : step)),
    updatedAt: now,
  };
}

/** Günüm kartından tek tıkla tamamlama: zaten tamamlandıysa yeniden açmaz (idempotent). */
export function markProjectStepDone(project: Project, stepId: string, now: number): Project {
  const steps = project.steps ?? [];
  const target = steps.find((step) => step.id === stepId);
  if (!target || target.done) return project;
  return {
    ...project,
    steps: steps.map((step) => (step.id === stepId ? { ...step, done: true } : step)),
    updatedAt: now,
  };
}

export function removeProjectStep(project: Project, stepId: string, now: number): Project {
  const steps = project.steps ?? [];
  if (!steps.some((step) => step.id === stepId)) return project;
  return {
    ...project,
    steps: steps.filter((step) => step.id !== stepId),
    updatedAt: now,
  };
}

/** 7+ gündür güncellenmeyen aktif projeleri tespit eder. */
export function staleActiveDays(project: Pick<Project, 'status' | 'updatedAt'>, now: number): number | null {
  if (project.status !== 'active') return null;
  const days = Math.floor((now - project.updatedAt) / 86_400_000);
  return days >= STALE_ACTIVE_DAYS ? days : null;
}

/** İki YYYY-MM-DD tarihi arasındaki gün farkı (dueDate - todayIso). */
export function daysUntilDate(dueDate: string, todayIso: string): number {
  const target = Date.parse(dueDate + 'T12:00:00Z');
  const base = Date.parse(todayIso + 'T12:00:00Z');
  if (!Number.isFinite(target) || !Number.isFinite(base)) return 0;
  return Math.round((target - base) / 86_400_000);
}

export type ExamLike = { id: string; course: string; label: string; start: string };

/** Önümüzdeki `days` gün içindeki sınavları tarihe göre sıralı döndürür. */
export function upcomingExamsWithin<T extends ExamLike>(
  exams: readonly T[],
  todayIso: string,
  days = UPCOMING_EXAM_WARN_DAYS,
): (T & { daysLeft: number })[] {
  return exams
    .filter((exam) => Boolean(exam.start))
    .map((exam) => ({ ...exam, daysLeft: daysUntilDate(exam.start, todayIso) }))
    .filter((exam) => exam.daysLeft >= 0 && exam.daysLeft <= days)
    .sort((a, b) => a.daysLeft - b.daysLeft || a.start.localeCompare(b.start));
}

export function isBomExpandedByDefault(project: Pick<Project, 'kind' | 'parts'>): boolean {
  return project.kind === 'hardware' || project.parts.length > 0;
}

/** Aktif bir projeyi (sıradaki adımıyla birlikte) bugünkü Gün Planına esnek blok olarak hazırlar. */
export function buildProjectPlanBlock(
  project: Project,
  id: string,
  options: { validCourseIds?: readonly string[]; fallbackActivity?: string } = {},
): TimeBlock {
  const next = nextProjectStep(project);
  const rawTitle = next ? `${project.name}: ${next.text}` : project.name;
  const title = rawTitle.length > 100 ? rawTitle.slice(0, 99).trimEnd() + '…' : rawTitle;
  const isSchoolCourse =
    project.kind === 'school' &&
    Boolean(project.courseId) &&
    (!options.validCourseIds || options.validCourseIds.includes(project.courseId!));
  const notes = (project.parkNote || project.note || '').slice(0, 1000);
  return {
    id,
    lane: 'activity',
    title,
    start: 0,
    end: 45,
    flexible: true,
    category: isSchoolCourse ? 'study' : 'personal',
    subject: isSchoolCourse ? project.courseId : (options.fallbackActivity ?? 'Kişisel proje'),
    status: 'planned',
    approximate: false,
    notes,
  };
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
  const order: Record<ProjectStatus, number> = { active: 0, parked: 1, idea: 2, done: 3, archived: 4 };
  return [...projects].sort((a, b) => order[a.status] - order[b.status] || b.updatedAt - a.updatedAt);
}

// ── Proje ↔ Not alanı 1:1 bağı ──────────────────────────────────────────────────────────
// Tek gerçek kaynak `Project.spaceId`'dir (ek migrasyon yok). Bir alan en çok bir projeye bağlanır.

/**
 * `spaceId` alanını `projectId` projesine 1:1 bağlar: aynı alana bağlı diğer projelerin bağı düşer.
 * `projectId === null` ise yalnızca alanın bütün bağları kopar. Değişiklik yoksa aynı dizi döner.
 */
export function linkProjectToSpace(
  projects: readonly Project[],
  projectId: string | null,
  spaceId: string,
  now: number,
): Project[] {
  let changed = false;
  const next = projects.map((project) => {
    if (projectId !== null && project.id === projectId) {
      if (project.spaceId === spaceId) return project;
      changed = true;
      return { ...project, spaceId, updatedAt: now };
    }
    if (project.spaceId === spaceId) {
      changed = true;
      const { spaceId: _dropped, ...rest } = project;
      return { ...rest, updatedAt: now };
    }
    return project;
  });
  return changed ? next : (projects as Project[]);
}

/** Alana bağlı projeyi bulur; eski verideki çoklu bağda arşivli olmayan ve en son güncellenen kazanır. */
export function findProjectForSpace(projects: readonly Project[], spaceId: string): Project | null {
  let best: Project | null = null;
  for (const project of projects) {
    if (project.spaceId !== spaceId) continue;
    if (!best) {
      best = project;
      continue;
    }
    const bestArchived = best.status === 'archived';
    const archived = project.status === 'archived';
    if (bestArchived !== archived ? bestArchived : project.updatedAt > best.updatedAt) best = project;
  }
  return best;
}
