import { foldTr } from './search.ts';

// The message text the other mail modules work on, and the keys that recognise the same message sent twice.

export const MAX_MAIL_BODY_CHARS = 4_000;

/** Ham mail gövdesinden alıntıları, fazla boşlukları temizler ve güvenli uzunluğa keser. */
export function cleanEmailBody(raw: string): string {
  const lines = raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('>'));
  return lines
    .join('\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_MAIL_BODY_CHARS);
}

/**
 * Aynı duyurunun farklı message-id ile tekrar gönderilmesini yakalamak için anahtar:
 * gönderenin adresi (görünen ad yok sayılır) + Re:/Fwd: ve noktalama/boşluk farkı atılmış konu.
 * Konu boşsa tekrar sayılmaz (null).
 */
export function mailDuplicateKey(sender: string, subject: string): string | null {
  const address = (/<([^>]+)>/.exec(sender)?.[1] ?? sender).trim().toLowerCase();
  const normalizedSubject = foldTr(
    subject.replace(/^(?:(?:re|fwd|fw|ynt|ilt)\s*:\s*)+/i, ''),
  ).replace(/[^a-z0-9]+/g, '');
  if (!normalizedSubject) return null;
  return `${address}|${normalizedSubject}`;
}

/**
 * Message text reduced to its letters and digits, for telling a copy (same text) from a correction sent under the
 * same subject. Attachment names count: a new schedule may arrive only as a file.
 */
export function mailContentKey(body: string, attachments: readonly string[] = []): string {
  return foldTr([cleanEmailBody(body), ...attachments].join(' ')).replace(/[^\p{L}\p{N}]+/gu, '');
}
