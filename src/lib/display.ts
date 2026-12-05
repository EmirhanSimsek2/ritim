import { COURSES } from './model';
import type { MessageKey, Params } from '../i18n/index.ts';

export const course = (id: string) => COURSES.find((c) => c.id === id);

export const subjectName = (e: { kind: string; subject: string }) =>
  e.kind === 'study' ? (course(e.subject)?.name ?? e.subject) : e.subject;

/** Ondalık sayı; `locale` verilmezse mevcut davranış (tr-TR) korunur. */
export const decimal = (n: number, locale = 'tr-TR') =>
  n.toLocaleString(locale, { maximumFractionDigits: 1 });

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
