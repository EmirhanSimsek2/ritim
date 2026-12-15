// Persistent client-side cache for Canvas grades (stale-while-revalidate).
// Stored in IndexedDB's existing `state-cache` store under `canvas-grades` and mirrored in memory
// so switching tabs or reopening the app shows the latest Canvas grades immediately while refreshing.
import { localDelete, localGet, localPut } from './local-db.ts';
import { CANVAS_GRADES_CACHE_KEY } from './state-cache.ts';
import type { CanvasGradesPayload } from './grades.ts';

export const CANVAS_GRADES_REFRESH_MS = 15 * 60_000;

export interface CachedCanvasGrades {
  data: CanvasGradesPayload;
  fetchedAt: number;
}

interface StoredCanvasGradesRecord {
  key: string;
  data: CanvasGradesPayload;
  fetchedAt: number;
}

let memoryCache: CachedCanvasGrades | null = null;

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('ritim-session-expired', () => {
    memoryCache = null;
  });
}

function isValidPayload(raw: unknown): raw is CanvasGradesPayload {
  if (!raw || typeof raw !== 'object') return false;
  const o = raw as Record<string, unknown>;
  return (
    typeof o.configured === 'boolean' &&
    Array.isArray(o.courses) &&
    typeof o.partial === 'boolean' &&
    Array.isArray(o.errors)
  );
}

/** Synchronous in-memory peek for zero-flicker initial state when returning to the Grades tab. */
export function peekCanvasGradesCache(): CachedCanvasGrades | null {
  return memoryCache;
}

export function isCanvasGradesStale(fetchedAt: number | null, now = Date.now()): boolean {
  if (fetchedAt === null || !Number.isFinite(fetchedAt) || fetchedAt <= 0) return true;
  return now - fetchedAt >= CANVAS_GRADES_REFRESH_MS;
}

export async function readCanvasGradesCache(): Promise<CachedCanvasGrades | null> {
  try {
    const rec = await localGet<Record<string, unknown>>('state-cache', CANVAS_GRADES_CACHE_KEY);
    if (!rec || typeof rec !== 'object') return memoryCache;
    const fetchedAt = rec.fetchedAt;
    if (typeof fetchedAt !== 'number' || !Number.isFinite(fetchedAt) || fetchedAt <= 0) return null;
    if (!isValidPayload(rec.data)) return null;
    const cached: CachedCanvasGrades = { data: rec.data, fetchedAt };
    memoryCache = cached;
    return cached;
  } catch {
    return memoryCache;
  }
}

export async function writeCanvasGradesCache(
  data: CanvasGradesPayload,
  fetchedAt = Date.now(),
): Promise<boolean> {
  if (!Number.isFinite(fetchedAt) || fetchedAt <= 0 || !isValidPayload(data)) return false;
  const cached: CachedCanvasGrades = { data, fetchedAt };
  memoryCache = cached;
  try {
    const record: StoredCanvasGradesRecord = {
      key: CANVAS_GRADES_CACHE_KEY,
      data,
      fetchedAt,
    };
    await localPut('state-cache', record as unknown as Record<string, unknown>);
    return true;
  } catch {
    return false;
  }
}

export async function clearCanvasGradesCache(): Promise<void> {
  memoryCache = null;
  try {
    await localDelete('state-cache', CANVAS_GRADES_CACHE_KEY);
  } catch {
    // Clearing cache never interrupts app flow.
  }
}

/** Test helper: resets the in-memory mirror without touching IndexedDB. */
export function resetCanvasGradesMemoryCacheForTests(): void {
  memoryCache = null;
}
