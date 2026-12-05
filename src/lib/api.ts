import { readLocale, translate } from '../i18n/index.ts';
import type { Locale } from '../i18n/index.ts';
import { errorKeyFor, serverErrorMessage } from './server-error.ts';

type ApiData<T> = T & { error?: string; code?: string };

function responseError(status: number, fallback: string, locale: Locale) {
  if (status === 401) return translate(locale, 'api.http401');
  if (status === 409) return translate(locale, 'api.http409');
  if (status === 413) return `${fallback} ${translate(locale, 'api.http413')}`;
  if (status === 429) return translate(locale, 'api.http429');
  if (status >= 500) return `${fallback} ${translate(locale, 'api.http5xx')}`;
  return fallback;
}

// Keep HTTP status available: a rejected save must still follow the 409 recovery path.
export async function fetchJson<T extends object>(
  path: string,
  options: RequestInit,
  fallback: string,
  timeoutMs?: number,
): Promise<{ response: Response; data: ApiData<T> }> {
  const hasTimeout = timeoutMs !== undefined && timeoutMs > 0;
  const external = options.signal;
  const controller = external || hasTimeout ? new AbortController() : null;
  const onAbort = () => controller?.abort();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  if (controller) {
    if (external?.aborted) controller.abort();
    else external?.addEventListener('abort', onAbort, { once: true });
    if (hasTimeout) {
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);
    }
  }
  const locale = readLocale();
  const timeoutMessage = `${fallback} ${translate(locale, 'api.timeout')}`;
  const networkMessage = `${fallback} ${translate(locale, 'api.network')}`;
  const invalidMessage = `${fallback} ${translate(locale, 'api.invalidResponse')}`;
  try {
    let response: Response;
    try {
      response = await fetch(
        path,
        controller ? { ...options, signal: controller.signal } : options,
      );
    } catch {
      throw Error(timedOut ? timeoutMessage : networkMessage);
    }
    let parsed: unknown;
    try {
      parsed = await response.json();
    } catch {
      if (timedOut) throw Error(timeoutMessage);
      if (external?.aborted) throw Error(networkMessage);
      if (response.ok) throw Error(invalidMessage);
    }
    const object = parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed);
    if (!response.ok) {
      const body = object ? (parsed as { error?: unknown; code?: unknown }) : {};
      const { error, code } = body;
      const known = errorKeyFor(code) !== null;
      // `en` iken Türkçe sunucu metni gösterilmez: bilinen kod çevrilir, yoksa HTTP durumuna/fallback'e düşülür.
      const message =
        locale === 'en'
          ? known
            ? serverErrorMessage(code, undefined, 'en')
            : responseError(response.status, fallback, 'en')
          : typeof error === 'string' && error.trim()
            ? error
            : responseError(response.status, fallback, 'tr');
      return {
        response,
        data: {
          error: message,
          ...(typeof code === 'string' ? { code } : {}),
        } as ApiData<T>,
      };
    }
    if (!object) throw Error(invalidMessage);
    return { response, data: parsed as ApiData<T> };
  } finally {
    if (timer !== null) clearTimeout(timer);
    external?.removeEventListener('abort', onAbort);
  }
}
