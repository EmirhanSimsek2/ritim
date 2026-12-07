import {
  projectSpaceSchema,
  type ProjectSpace,
  type TrackerState,
} from './model.ts';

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

export type ProjectSpaceAction =
  | { type: 'create'; name: string; code: string; color: string; id?: string }
  | { type: 'edit'; id: string; name: string; code: string; color: string }
  | { type: 'archive'; id: string; archived: boolean };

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
    return { ...state, projectSpaces: [...current, created] };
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

  return {
    ...state,
    projectSpaces: current.map((space) => (space.id === updated.id ? updated : space)),
  };
}
