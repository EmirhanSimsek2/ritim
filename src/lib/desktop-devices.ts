import { requestJson, type NotesFetcher } from './notes-api.ts';
import { serverErrorMessage } from './server-error.ts';

// §10: Masaüstü Hızlı Not yardımcısının bağlantı kodu ve cihaz uçları (oturum çereziyle).

export type DesktopDevice = {
  id: string;
  name: string;
  createdAt: number;
  lastUsedAt: number | null;
};

export type DesktopTheme = 'system' | 'light' | 'dark';
export type PairingInfo = { origin: string; token: string; palette: string; theme: DesktopTheme };

// theme.tsx ile aynı kimlikler ve varsayılanlar.
export const DESKTOP_PALETTES = ['forest', 'ocean', 'lavender', 'amber', 'vscode', 'youtube', 'night'] as const;
const THEMES: readonly DesktopTheme[] = ['system', 'light', 'dark'];
const DEFAULT_PALETTE = 'youtube';
const DEFAULT_THEME: DesktopTheme = 'dark';
const PAIRING_PREFIX = 'ritim1';
const TOKEN_RE = /^[a-f0-9]{64}$/;
const TIMEOUT_MS = 15_000;

/**
 * Bağlantı kodu: `ritim1|<origin>|<anahtar>|<palet>|<tema>`.
 * Düz metin ve `|` ayraçlı seçildi: C yardımcısı JSON/base64 çözümleyicisi olmadan ayrıştırabilsin.
 * Origin yalnızca şema + sunucu (+ port) içerir; `|` içeremez.
 */
export function buildPairingCode(info: PairingInfo): string {
  return [PAIRING_PREFIX, info.origin, info.token, info.palette, info.theme].join('|');
}

export function parsePairingCode(code: string): PairingInfo | null {
  const parts = code.trim().split('|');
  if (parts.length !== 5 || parts[0] !== PAIRING_PREFIX) return null;
  const [, origin, token, palette, theme] = parts;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return null;
  }
  if (url.origin !== origin) return null;
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return null;
  if (!TOKEN_RE.test(token)) return null;
  if (!(DESKTOP_PALETTES as readonly string[]).includes(palette)) return null;
  if (!(THEMES as readonly string[]).includes(theme)) return null;
  return { origin, token, palette, theme: theme as DesktopTheme };
}

/** Uygulamada seçili palet/tema; yardımcı ilk açılışta aynı görünümle başlar. */
export function readAppearance(storage?: Pick<Storage, 'getItem'> | null): {
  palette: string;
  theme: DesktopTheme;
} {
  const read = (key: string) => {
    try {
      return (storage ?? globalThis.localStorage)?.getItem(key) ?? null;
    } catch {
      return null;
    }
  };
  const palette = read('ritim-palette');
  const theme = read('ritim-theme');
  return {
    palette: palette && (DESKTOP_PALETTES as readonly string[]).includes(palette) ? palette : DEFAULT_PALETTE,
    theme: theme && (THEMES as readonly string[]).includes(theme) ? (theme as DesktopTheme) : DEFAULT_THEME,
  };
}

function parseDevice(value: unknown): DesktopDevice | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (typeof v.id !== 'string' || typeof v.name !== 'string' || typeof v.createdAt !== 'number') return null;
  const lastUsedAt = typeof v.lastUsedAt === 'number' ? v.lastUsedAt : null;
  return { id: v.id, name: v.name, createdAt: v.createdAt, lastUsedAt };
}

// §6.3: tr'de sunucu metni aynen, en'de makine kodu çevrilir.
const errorOf = (body: Record<string, unknown>) =>
  Error(serverErrorMessage(body.code, typeof body.error === 'string' ? body.error : undefined));

export type DevicesClient = {
  list(): Promise<DesktopDevice[]>;
  create(name: string): Promise<{ device: DesktopDevice; token: string }>;
  remove(id: string): Promise<void>;
};

export function createDevicesClient(
  fallback: { list: string; create: string; remove: string },
  fetcher: NotesFetcher = (input, init) => fetch(input, init),
): DevicesClient {
  return {
    async list() {
      const res = await requestJson(fetcher, '/api/devices', { method: 'GET' }, fallback.list, TIMEOUT_MS);
      if (!res.ok) throw errorOf(res.body);
      const raw = Array.isArray(res.body.devices) ? res.body.devices : [];
      return raw.map(parseDevice).filter((d): d is DesktopDevice => d !== null);
    },
    async create(name) {
      const res = await requestJson(
        fetcher,
        '/api/devices',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name }),
        },
        fallback.create,
        TIMEOUT_MS,
      );
      if (!res.ok) throw errorOf(res.body);
      const device = parseDevice(res.body.device);
      const token = res.body.token;
      if (!device || typeof token !== 'string' || !TOKEN_RE.test(token)) throw Error(fallback.create);
      return { device, token };
    },
    async remove(id) {
      const res = await requestJson(
        fetcher,
        `/api/devices/${encodeURIComponent(id)}`,
        { method: 'DELETE' },
        fallback.remove,
        TIMEOUT_MS,
      );
      // Zaten kaldırılmışsa (404) hedefe ulaşılmış sayılır.
      if (!res.ok && res.status !== 404) throw errorOf(res.body);
    },
  };
}
