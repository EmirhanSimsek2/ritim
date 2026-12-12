import type { resolveCourses } from '../lib/academics';
import { localizedDuration } from '../lib/display';
import type { summarise } from '../lib/model';
import { INTL_LOCALES, useLocale, useT } from '../i18n/index.ts';

/** `summarise()` çıktısı (günlük / haftalık özet). */
export type Summary = ReturnType<typeof summarise>;
/** Etkin + arşivli tüm dersler (`resolveCourses()` çıktısı). */
export type ResolvedCourses = ReturnType<typeof resolveCourses>;

/** Tracker görünümlerinin ortak biçimlendiricileri: çeviri, tarih yereli ve dile göre süre. */
export function useTrackerFormat() {
  const t = useT();
  const { locale } = useLocale();
  const intl = INTL_LOCALES[locale];
  const dur = (seconds: number) => localizedDuration(seconds, t);
  return { t, intl, dur };
}
