import type { RefObject } from 'react';
import type { TrackerState } from '../lib/model';

/** Son bilinen sunucu durumu; render beklemeden okunur (eşzamanlı kayıtlar ve 409 kilidi için). */
export type LatestState = { data: TrackerState | null; revision: number };
export type LatestRef = RefObject<LatestState>;

/** `PUT /api/state` ile durumu kaydeder; başarıda `true`, çakışma (409) / hata / meşgulde `false`. */
export type SaveState = (next: TrackerState, message?: string) => Promise<boolean>;

/** Toast ya da hata bandı metnini ayarlar (boş metin kapatır). */
export type Notify = (message: string) => void;

export type GradesSection = 'grades' | 'syllabus';

/**
 * Called after a delete was saved. `restore` gets the latest state when the user presses Undo and returns only
 * the top-level fields to put back.
 */
export type UndoableNotice = (message: string, restore: (latest: TrackerState) => Partial<TrackerState>) => void;
export type UndoableItem = { id: number; message: string; restore: (latest: TrackerState) => Partial<TrackerState> };
