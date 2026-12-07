import { COURSES, type Course } from './model';
import type { MessageKey, Params } from '../i18n/index.ts';

export const course = (id: string, courses: readonly Course[] = COURSES) =>
  courses.find((c) => c.id === id);

export const subjectName = (
  e: { kind: string; subject: string },
  courses: readonly Course[] = COURSES,
) => (e.kind === 'study' ? (course(e.subject, courses)?.name ?? e.subject) : e.subject);

/** Ondalık sayı; `locale` verilmezse mevcut davranış (tr-TR) korunur. */
export const decimal = (n: number, locale = 'tr-TR') =>
  n.toLocaleString(locale, { maximumFractionDigits: 1 });

// Varsayılan faaliyetler Türkçe adla kaydedilir (state.activities, kayıtların `subject` alanı); yalnızca
// görünen ad çevrilir. Kullanıcının kendi eklediği faaliyet adı olduğu gibi kalır.
const ACTIVITY_KEYS: Record<string, MessageKey> = {
  Spor: 'activity.sport',
  Sosyalleşme: 'activity.social',
  Oyun: 'activity.games',
  'Sosyal medya': 'activity.socialMedia',
  'Kişisel proje': 'activity.project',
  Dinlenme: 'activity.rest',
  Diğer: 'activity.other',
};

export function activityLabel(name: string, t: (key: MessageKey, params?: Params) => string) {
  const key = ACTIVITY_KEYS[name];
  return key ? t(key) : name;
}

export function localizedSubject(
  e: { kind: string; subject: string },
  t: (key: MessageKey, params?: Params) => string,
  courses: readonly Course[] = COURSES,
) {
  return e.kind === 'study' ? subjectName(e, courses) : activityLabel(e.subject, t);
}

/** `duration()` (model.ts) ile aynı mantık; birimleri aktif dilin `t` işlevinden alır. */
export function localizedDuration(
  seconds: number,
  t: (key: MessageKey, params?: Params) => string,
) {
  if (seconds > 0 && seconds < 60) return t('plan.durSec', { n: Math.round(seconds) });
  const m = Math.round(seconds / 60);
  return m >= 60
    ? t(m % 60 ? 'plan.durHourMin' : 'plan.durHour', { h: Math.floor(m / 60), m: m % 60 })
    : t('plan.durMin', { m });
}
