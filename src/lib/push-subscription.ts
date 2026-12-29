// Keeps this device's Web Push subscription alive. Browsers replace or drop subscriptions silently, so the app checks
// on every start, not only when the settings card is opened. A small marker remembers that push is on here: without it
// a missing subscription means "never enabled" or "turned off", and nothing is subscribed.

const MARKER_KEY = 'ritim-push-device';
const RESYNC_MS = 24 * 3_600_000;

type Marker = { endpoint: string; at: number };

function readMarker(): Marker | null {
  try {
    const raw = JSON.parse(localStorage.getItem(MARKER_KEY) ?? 'null') as Partial<Marker> | null;
    return raw && typeof raw.endpoint === 'string' && typeof raw.at === 'number' ? { endpoint: raw.endpoint, at: raw.at } : null;
  } catch {
    return null;
  }
}

function writeMarker(marker: Marker): void {
  try {
    localStorage.setItem(MARKER_KEY, JSON.stringify(marker));
  } catch {
    // Storage blocked: the next start simply checks again.
  }
}

/** Call when the user turns push off here or signs out, so the next start does not subscribe again. */
export function forgetPushDevice(): void {
  try {
    localStorage.removeItem(MARKER_KEY);
  } catch {
    // Storage blocked: there is no marker either.
  }
}

export const isPushSupported = (): boolean =>
  typeof window !== 'undefined' &&
  typeof navigator !== 'undefined' &&
  'serviceWorker' in navigator &&
  'PushManager' in window &&
  'Notification' in window;

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const raw = atob((base64String + padding).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (ch) => ch.charCodeAt(0));
}

export const subscribeDevice = (manager: PushManager, publicKey: string): Promise<PushSubscription> =>
  manager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) as unknown as BufferSource });

const post = (path: string, body: unknown) =>
  fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

/** Records that the server knows this subscription, and removes the address it replaced. */
export async function rememberPushDevice(endpoint: string, now = Date.now()): Promise<void> {
  const previous = readMarker();
  writeMarker({ endpoint, at: now });
  if (previous && previous.endpoint !== endpoint) {
    await post('/api/push/unsubscribe', { endpoint: previous.endpoint }).catch(() => undefined);
  }
}

export type RenewResult = 'off' | 'fresh' | 'synced' | 'renewed' | 'failed';

/**
 * Tells the server about this device's current subscription (at most daily, or at once when it changed) and subscribes
 * again when the browser lost it although push was on here. Never asks for permission.
 */
export async function renewPushSubscription({ now = Date.now(), force = false } = {}): Promise<RenewResult> {
  if (!isPushSupported() || Notification.permission !== 'granted') return 'off';
  try {
    const manager = (await navigator.serviceWorker.ready).pushManager;
    const marker = readMarker();
    let subscription = await manager.getSubscription();
    const lost = !subscription;
    if (!subscription) {
      if (!marker) return 'off';
      const res = await fetch('/api/push/config', { credentials: 'same-origin' });
      const { publicKey } = res.ok ? ((await res.json()) as { publicKey?: string | null }) : {};
      if (!publicKey) return 'failed';
      subscription = await subscribeDevice(manager, publicKey);
    } else if (!force && marker?.endpoint === subscription.endpoint && now - marker.at < RESYNC_MS) {
      return 'fresh';
    }
    const saved = await post('/api/push/subscribe', subscription.toJSON());
    if (!saved.ok) return 'failed';
    await rememberPushDevice(subscription.endpoint, now);
    return lost ? 'renewed' : 'synced';
  } catch {
    return 'failed'; // Offline or refused by the browser: the next start tries again.
  }
}
