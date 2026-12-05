import { readLocale, translate } from '../i18n/index.ts';
import type { Locale, MessageKey } from '../i18n/index.ts';

// §6.3: Worker `{ error: <Türkçe metin>, code }` döndürür. Türkçe arayüzde sunucu metni aynen
// gösterilir (mevcut davranış); `en` iken `code` çevrilir, bilinmeyen/eksik kodda genel çeviriye düşülür.
const KEY_PREFIX = 'err.';

export function errorKeyFor(code: unknown): MessageKey | null {
  if (typeof code !== 'string' || !/^[a-z0-9_]+$/.test(code) || code === 'generic') return null;
  const key = (KEY_PREFIX + code) as MessageKey;
  const text = translate('en', key);
  // `translate` bulunamayan anahtarda anahtarın kendisini döndürür.
  return text === key ? null : key;
}

export function serverErrorMessage(
  code: unknown,
  serverText: string | undefined,
  locale: Locale = readLocale(),
): string {
  if (locale === 'tr') return serverText?.trim() ? serverText : translate('tr', 'err.generic');
  const key = errorKeyFor(code);
  return translate(locale, key ?? 'err.generic');
}
