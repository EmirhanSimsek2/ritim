// Browser errors, reported to the Worker log so a crash on the phone can be diagnosed. Only the error class and code
// locations are sent: messages may quote notes or other personal text.

const MAX_PER_SESSION = 5;
const sent = new Set<string>();
let enabled = false;

/** The app was updated or the connection dropped while a screen's code was being loaded. */
export function isChunkLoadError(error: unknown): boolean {
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  return /dynamically imported module|Importing a module script failed|ChunkLoadError|Unable to preload CSS/i.test(text);
}

export function errorReport(error: unknown, where: string) {
  const known = error instanceof Error ? error : null;
  const stack = (known?.stack ?? '')
    .split('\n')
    .filter((line) => /:\d+:\d+\)?$/.test(line.trim()))
    .slice(0, 8)
    .join('\n');
  return { name: isChunkLoadError(error) ? 'ChunkLoadError' : (known?.name ?? 'UnknownError'), where, stack };
}

export function reportError(error: unknown, where: string): void {
  if (!enabled || !navigator.onLine) return;
  const report = errorReport(error, where);
  const key = JSON.stringify(report);
  if (sent.has(key) || sent.size >= MAX_PER_SESSION) return;
  sent.add(key);
  void fetch('/api/client-errors', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: key,
    keepalive: true,
  }).catch(() => {});
}

/** Off until this is called (production build, not the demo). */
export function installErrorReporting(): void {
  enabled = true;
  window.addEventListener('error', (event) => {
    if (event.error) reportError(event.error, 'window');
  });
  window.addEventListener('unhandledrejection', (event) => {
    if ((event.reason as { name?: string } | null)?.name !== 'AbortError') reportError(event.reason, 'promise');
  });
}
