import { createContext, createElement, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import tr from './tr.ts';
import en from './en.ts';

export type Locale = 'tr' | 'en';
export type MessageKey = keyof typeof tr;
export type Params = Record<string, string | number>;

export const LOCALES: readonly Locale[] = ['tr', 'en'];
export const DEFAULT_LOCALE: Locale = 'tr';
export const LOCALE_STORAGE_KEY = 'ritim-locale';
export const LOCALE_NAMES: Record<Locale, string> = { tr: 'Türkçe', en: 'English' };
// Intl için tam yerel ayar etiketi (formatDate'in `locale` parametresine verilir).
export const INTL_LOCALES: Record<Locale, string> = { tr: 'tr-TR', en: 'en-US' };

const MESSAGES: Record<Locale, Record<MessageKey, string>> = { tr, en };

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value);
}

export function readLocale(): Locale {
  try {
    const value = localStorage.getItem(LOCALE_STORAGE_KEY);
    return isLocale(value) ? value : DEFAULT_LOCALE;
  } catch {
    return DEFAULT_LOCALE;
  }
}

/** `<html lang>` ve tercihi uygular (localStorage engelliyse yalnızca lang). */
export function applyLocale(locale: Locale) {
  if (typeof document !== 'undefined') document.documentElement.lang = locale;
  try {
    localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {}
}

export function translate(locale: Locale, key: MessageKey, params?: Params): string {
  const template = MESSAGES[locale]?.[key] ?? tr[key] ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match,
  );
}

type LocaleContextValue = { locale: Locale; setLocale: (locale: Locale) => void };
const LocaleContext = createContext<LocaleContextValue>({
  locale: DEFAULT_LOCALE,
  setLocale: () => {},
});

export function LocaleProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(readLocale);
  const setLocale = useCallback((next: Locale) => {
    if (isLocale(next)) setLocaleState(next);
  }, []);
  useEffect(() => {
    applyLocale(locale);
  }, [locale]);
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === LOCALE_STORAGE_KEY || event.key === null) setLocaleState(readLocale());
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);
  const value = useMemo(() => ({ locale, setLocale }), [locale, setLocale]);
  return createElement(LocaleContext.Provider, { value }, children);
}

export function useLocale() {
  return useContext(LocaleContext);
}

export function useT() {
  const { locale } = useContext(LocaleContext);
  return useCallback((key: MessageKey, params?: Params) => translate(locale, key, params), [locale]);
}

/** Sağlayıcı dışında da çalışan, varsayılanı `tr` olan `t`. */
export function t(key: MessageKey, params?: Params, locale: Locale = DEFAULT_LOCALE) {
  return translate(locale, key, params);
}
