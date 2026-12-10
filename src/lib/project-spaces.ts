import {
  projectSpaceSchema,
  type ProjectSpace,
  type TrackerState,
} from './model.ts';
import {
  createProject,
  defaultCreateStatus,
  linkProjectToSpace,
  projectsSchema,
  type Project,
} from './projects.ts';

const MAX_PROJECT_SPACES = 100;

// 7 palet × açık/koyu temada nokta vurgusu olarak okunabilir sabit renk seçenekleri (§0.4 / §4.2).
export const PROJECT_SPACE_COLORS = [
  { hex: '#3c8c6c', label: 'Adaçayı' },
  { hex: '#22c55e', label: 'Zümrüt' },
  { hex: '#389789', label: 'Turkuaz' },
  { hex: '#06b6d4', label: 'Camgöbeği' },
  { hex: '#6b9eca', label: 'Gök' },
  { hex: '#3b82f6', label: 'Kobalt' },
  { hex: '#6c7be4', label: 'Çivit' },
  { hex: '#8b5cf6', label: 'Menekşe' },
  { hex: '#ae77bd', label: 'Lavanta' },
  { hex: '#d946ef', label: 'Orkide' },
  { hex: '#c96b7b', label: 'Gül' },
  { hex: '#ef4444', label: 'Kızıl' },
  { hex: '#f97316', label: 'Mercan' },
  { hex: '#c98056', label: 'Tarçın' },
  { hex: '#ceab45', label: 'Hardal' },
  { hex: '#94a3b8', label: 'Gümüş' },
] as const;

export const DEFAULT_PROJECT_SPACE_COLOR = PROJECT_SPACE_COLORS[0].hex;

// Bağ seçenekleri (Proje ↔ Alan 1:1, tek gerçek kaynak `Project.spaceId`):
// - `linkedProjectId`: `undefined` bağa dokunmaz, `null` alanın bağını koparır, `string` o projeye 1:1 bağlar.
// - `createProject`: alan adıyla (WIP limitine uygun durumda) yeni proje oluşturup alana bağlar.
// Hepsi tek `TrackerState` güncellemesi → tek atomik `save(...)`.
type SpaceLinkOptions = {
  linkedProjectId?: string | null;
  createProject?: boolean;
  /** Testlerde belirleyici kimlik için; verilmezse rastgele üretilir. */
  newProjectId?: string;
};

export type ProjectSpaceAction =
  | ({ type: 'create'; name: string; code: string; color: string; id?: string } & SpaceLinkOptions)
  | ({ type: 'edit'; id: string; name: string; code: string; color: string } & SpaceLinkOptions)
  | { type: 'archive'; id: string; archived: boolean };

const randomId = (prefix: string) =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? `${prefix}${crypto.randomUUID()}`
    : `${prefix}${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

const MAX_DERIVED_CODE = 12;

/**
 * Proje adından 1–12 karakterlik okunaklı kısa kod üretir (Türkçe büyük harf kuralıyla: i → İ).
 * Çok kelimede baş harfler (rakam içeren kelime olduğu gibi kalır: "EE204 Dönem Projesi" → "EE204DP"),
 * tek kelimede 6 harfe kadar tamamı, daha uzunsa ilk 4 harf. Hiç harf/rakam yoksa "PRJ".
 */
export function deriveSpaceCode(name: string): string {
  const words = name
    .normalize('NFC')
    .toLocaleUpperCase('tr-TR')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  if (words.length === 0) return 'PRJ';
  let code: string;
  if (words.length === 1) {
    const chars = Array.from(words[0]);
    code = chars.length <= 6 ? words[0] : chars.slice(0, 4).join('');
  } else {
    code = words.map((word) => (/\p{N}/u.test(word) ? word : Array.from(word)[0])).join('');
  }
  return Array.from(code).slice(0, MAX_DERIVED_CODE).join('') || 'PRJ';
}

/** Aktif alanlarda kullanılmayan ilk palet rengi; hepsi kullanılıyorsa aktif alan sayısına göre sırayla döner. */
export function pickNextSpaceColor(existing: readonly ProjectSpace[]): string {
  const active = existing.filter((space) => !space.archived);
  const used = new Set(active.map((space) => space.color.toLowerCase()));
  const free = PROJECT_SPACE_COLORS.find((swatch) => !used.has(swatch.hex.toLowerCase()));
  return free ? free.hex : PROJECT_SPACE_COLORS[active.length % PROJECT_SPACE_COLORS.length].hex;
}

function validateProjects(projects: Project[]): Project[] {
  const parsed = projectsSchema.safeParse(projects);
  if (parsed.success) return parsed.data;
  throw Error(parsed.error.issues[0]?.message ?? 'Proje bilgilerini kontrol et.');
}

/**
 * Projeden tek tıkla not alanı: proje adı + türetilmiş kod/renkle alan oluşturur ve projeye 1:1 bağlar.
 * Saf işlev; çağıran `projects` + `projectSpaces`'i tek atomik kayıtla gönderir.
 */
export function createSpaceForProject(
  projects: readonly Project[],
  spaces: readonly ProjectSpace[],
  projectId: string,
  now: number,
  spaceId?: string,
): { projects: Project[]; projectSpaces: ProjectSpace[]; space: ProjectSpace } {
  const project = projects.find((item) => item.id === projectId);
  if (!project) throw Error('Bu proje artık mevcut değil.');
  if (spaces.length >= MAX_PROJECT_SPACES) {
    throw Error(`En fazla ${MAX_PROJECT_SPACES} proje alanı ekleyebilirsin.`);
  }
  const id = spaceId ?? randomId('space-');
  if (spaces.some((space) => space.id === id)) throw Error('Bu proje alanı zaten mevcut.');
  const space = validateProjectSpace({
    id,
    name: project.name.trim(),
    code: deriveSpaceCode(project.name),
    color: pickNextSpaceColor(spaces),
    archived: false,
  });
  return {
    projects: validateProjects(linkProjectToSpace(projects, projectId, id, now)),
    projectSpaces: [...spaces, space],
    space,
  };
}

function applySpaceLink(
  state: TrackerState,
  spaceId: string,
  spaceName: string,
  options: SpaceLinkOptions,
  now: number,
): TrackerState {
  const projects = state.projects ?? [];
  if (options.createProject) {
    const status = defaultCreateStatus(projects, state.projectWipLimit);
    const created = createProject(spaceName, now, options.newProjectId ?? randomId(''), { status });
    if (projects.some((project) => project.id === created.id)) throw Error('Bu proje zaten mevcut.');
    const next = linkProjectToSpace([created, ...projects], created.id, spaceId, now);
    return { ...state, projects: validateProjects(next) };
  }
  if (options.linkedProjectId === undefined) return state;
  if (options.linkedProjectId !== null && !projects.some((p) => p.id === options.linkedProjectId)) {
    throw Error('Bağlanacak proje artık mevcut değil.');
  }
  const next = linkProjectToSpace(projects, options.linkedProjectId, spaceId, now);
  return next === projects ? state : { ...state, projects: validateProjects(next) };
}

function validateProjectSpace(candidate: unknown): ProjectSpace {
  const parsed = projectSpaceSchema.safeParse(candidate);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  const field = issue?.path[0];
  if (field === 'name') throw Error('Proje alanı adı 1–60 karakter olmalı.');
  if (field === 'code') throw Error('Kısa kod 1–12 karakter olmalı.');
  if (field === 'color') throw Error('Geçerli bir renk seç.');
  throw Error('Proje alanı bilgilerini kontrol et.');
}

// Son güncel durumla çağrılır; diğer durum alanlarını korur (§1.2).
export function updateProjectSpaces(
  state: TrackerState,
  action: ProjectSpaceAction,
  now: number = Date.now(),
): TrackerState {
  const current = state.projectSpaces ?? [];

  if (action.type === 'create') {
    if (current.length >= MAX_PROJECT_SPACES) {
      throw Error(`En fazla ${MAX_PROJECT_SPACES} proje alanı ekleyebilirsin.`);
    }
    const id = action.id ?? `space-${crypto.randomUUID()}`;
    if (current.some((space) => space.id === id)) {
      throw Error('Bu proje alanı zaten mevcut.');
    }
    const created = validateProjectSpace({
      id,
      name: action.name.trim(),
      code: action.code.trim(),
      color: action.color,
      archived: false,
    });
    return applySpaceLink(
      { ...state, projectSpaces: [...current, created] },
      created.id,
      created.name,
      action,
      now,
    );
  }

  const existing = current.find((space) => space.id === action.id);
  if (!existing) {
    throw Error('Bu proje alanı artık mevcut değil. Güncel listeyi kontrol et.');
  }

  const updated =
    action.type === 'archive'
      ? validateProjectSpace({ ...existing, archived: action.archived })
      : validateProjectSpace({
          ...existing,
          name: action.name.trim(),
          code: action.code.trim(),
          color: action.color,
        });

  // Arşivleme yaşam döngüsü bağımsızdır: bağlı proje etkilenmez.
  const nextState = {
    ...state,
    projectSpaces: current.map((space) => (space.id === updated.id ? updated : space)),
  };
  return action.type === 'archive'
    ? nextState
    : applySpaceLink(nextState, updated.id, updated.name, action, now);
}
