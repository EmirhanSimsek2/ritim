import { useMemo } from 'react';
import { INTL_LOCALES, useLocale, type MessageKey } from '../i18n/index.ts';
import type { CalendarKind } from '../lib/academic-calendar-schema';

// Shared by the Courses-tab calendar card and the Today strip (kept tiny so the strip chunk stays small).

export const KIND_KEYS: Record<CalendarKind, MessageKey> = {
  term: 'cal.kind.term',
  holiday: 'cal.kind.holiday',
  break: 'cal.kind.break',
  exam: 'cal.kind.exam',
  registration: 'cal.kind.registration',
  deadline: 'cal.kind.deadline',
  grades: 'cal.kind.grades',
  makeup: 'cal.kind.makeup',
  event: 'cal.kind.event',
};

export function useDateRange() {
  const intl = INTL_LOCALES[useLocale().locale];
  return useMemo(() => {
    const fmt = new Intl.DateTimeFormat(intl, { day: 'numeric', month: 'short', weekday: 'short', timeZone: 'UTC' });
    const one = (d: string) => fmt.format(new Date(d + 'T12:00:00Z'));
    return (start: string, end: string) => (start === end ? one(start) : `${one(start)} – ${one(end)}`);
  }, [intl]);
}

