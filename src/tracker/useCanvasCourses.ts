import { useEffect, useState } from 'react';
import { fetchJson } from '../lib/api';
import {
  isCanvasGradesStale,
  peekCanvasGradesCache,
  readCanvasGradesCache,
  writeCanvasGradesCache,
} from '../lib/canvas-grades-cache';
import type { CanvasGradeCourse, CanvasGradesPayload } from '../lib/grades';

/**
 * Canvas courses with their assignments, for the deadlines on My day. Reads this device's copy first; an old one is
 * replaced by the snapshot the cron keeps on the server (one D1 read, no Canvas request).
 */
export function useCanvasCourses({ demo, readOnly }: { demo: boolean; readOnly: boolean }): CanvasGradeCourse[] {
  const [courses, setCourses] = useState<CanvasGradeCourse[]>(() => (demo ? [] : (peekCanvasGradesCache()?.data.courses ?? [])));
  useEffect(() => {
    if (demo) return;
    let alive = true;
    const load = async () => {
      const cached = await readCanvasGradesCache();
      if (alive && cached) setCourses(cached.data.courses);
      if (!alive || readOnly || !isCanvasGradesStale(cached?.fetchedAt ?? null)) return;
      const { response, data } = await fetchJson<CanvasGradesPayload>('/api/canvas/grades?cached=1', { method: 'GET' }, '');
      if (!alive || !response.ok || !Array.isArray(data.courses) || !data.fetchedAt) return;
      if (data.fetchedAt <= (cached?.fetchedAt ?? 0)) return;
      void writeCanvasGradesCache(data, data.fetchedAt);
      setCourses(data.courses);
    };
    const refresh = () => void load().catch(() => {}); // The list on screen stays; the next visit tries again.
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    refresh();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [demo, readOnly]);
  return courses;
}
