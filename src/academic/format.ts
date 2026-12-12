import { useCallback } from 'react';
import { INTL_LOCALES, useLocale } from '../i18n/index.ts';

/** Number formatter in the selected UI language (2,50 in Turkish, 2.50 in English). */
export function useFormatNumber() {
  const locale = INTL_LOCALES[useLocale().locale];
  return useCallback(
    (n: number | null, digits = 0) =>
      n === null
        ? '—'
        : new Intl.NumberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: Math.max(digits, 2) }).format(n),
    [locale],
  );
}
