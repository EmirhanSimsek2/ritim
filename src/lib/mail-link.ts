// Öneri kartından orijinal maili Gmail'de açmak için arama bağlantısı. Sunucu mail gövdesini
// saklamadığından kullanıcı ayrıntıyı Gmail'de okur; bağlantı gönderen + konu aramasıdır.
export const MAIL_ACCOUNT_STORAGE_KEY = 'ritim.mailGmailAccount';

const EMAIL_RE = /^[^\s@/#?]+@[^\s@/#?]+\.[^\s@/#?]+$/;

export function isValidMailAccount(value: string): boolean {
  return EMAIL_RE.test(value.trim());
}

/**
 * Gmail arama URL'si. `account` verilirse `?authuser=<e-posta>` ile o hesap açılır (tarayıcıda
 * birden çok Google hesabı varken `u/0` başka bir gelen kutusuna düşebilir).
 */
export function gmailSearchUrl(sender: string, subject: string, account = ''): string | null {
  const address = (/<([^>]+)>/.exec(sender)?.[1] ?? sender).trim();
  const cleanSubject = subject
    .replace(/^(?:(?:re|fwd|fw|ynt|ilt)\s*:\s*)+/i, '')
    .replace(/["\s]+/g, ' ')
    .trim();
  const terms: string[] = [];
  if (EMAIL_RE.test(address)) terms.push(`from:${address}`);
  if (cleanSubject) terms.push(`subject:"${cleanSubject}"`);
  if (terms.length === 0) return null;
  const hash = `#search/${encodeURIComponent(terms.join(' '))}`;
  // Gmail `/mail/u/<e-posta>/` biçimini 404 ile reddediyor; `?authuser=` doğru hesaba yönlendirir.
  return isValidMailAccount(account)
    ? `https://mail.google.com/mail/?authuser=${encodeURIComponent(account.trim())}${hash}`
    : `https://mail.google.com/mail/u/0/${hash}`;
}

export function readMailAccount(): string {
  try {
    return globalThis.localStorage?.getItem(MAIL_ACCOUNT_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

export function writeMailAccount(value: string): void {
  try {
    const trimmed = value.trim();
    if (trimmed) globalThis.localStorage?.setItem(MAIL_ACCOUNT_STORAGE_KEY, trimmed);
    else globalThis.localStorage?.removeItem(MAIL_ACCOUNT_STORAGE_KEY);
  } catch {
    // Gizli modda depolama kapalı olabilir; bağlantı u/0 ile çalışmaya devam eder.
  }
}
