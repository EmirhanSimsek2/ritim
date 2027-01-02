import type { z } from 'zod';
import { CONFIG_MAX_BYTES, jsonBytes } from '../src/lib/limits.ts';
import { dateSchema, today } from '../src/lib/model.ts';
import { configSchema } from '../src/lib/patch.ts';
import { loadMeta, saveConfigAtomic, type McpEnv } from './mcp.ts';

// Shared helpers for the MCP edit / delete tools (mcp-school, mcp-projects, mcp-records, mcp-delete): partial updates,
// validation with the app's own schemas and the same revision lock as `PUT /api/state`.

export type Args = Record<string, unknown>;
export type Config = Awaited<ReturnType<typeof loadMeta>>['config'];

const ATTEMPTS = 3;
export const CONFLICT = 'Eşzamanlı güncelleme oldu; tekrar dene.';

/** Only the sent fields. `null` means "not sent", except for `nullable` keys, where it clears the value. */
export function pickArgs(args: Args, keys: readonly string[], nullable: readonly string[] = []): Args {
  return Object.fromEntries(
    [...keys, ...nullable]
      .filter((key) => args[key] !== undefined && (args[key] !== null || nullable.includes(key)))
      .map((key) => [key, args[key]]),
  );
}

export function requireChange(changes: Args) {
  if (!Object.keys(changes).length) throw Error('Değiştirilecek en az bir alan gönder.');
}

export function idArg(args: Args, key: string, listTool: string): string {
  const value = args[key];
  if (typeof value !== 'string' || !value) throw Error(`${key} gerekli; ${listTool} ile bul.`);
  return value;
}

/** A day that may hold records: a valid date, not in the future. */
export function pastOrToday(raw: unknown): string {
  const date = raw === undefined || raw === null || raw === '' ? today() : raw;
  const parsed = dateSchema.safeParse(date);
  if (!parsed.success) throw Error('Geçerli bir tarih gir (YYYY-MM-DD).');
  if (parsed.data > today()) throw Error('Gelecek bir güne kayıt eklenemez.');
  return parsed.data;
}

export function check<S extends z.ZodType>(schema: S, value: unknown): z.infer<S> {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  const field = issue?.path.filter((part) => typeof part === 'string').at(-1);
  throw Error(`${field ? `${String(field)}: ` : ''}${issue?.message ?? 'Kaydı kontrol et.'}`);
}

/** Validates the changed settings and refuses a size the app itself could no longer save. */
export function mergeConfig(config: Config, patch: Partial<Config>): Config {
  const shape = configSchema.shape as Record<string, z.ZodType>;
  const valid = Object.fromEntries(Object.entries(patch).map(([key, value]) => [key, check(shape[key], value)]));
  const next = { ...config, ...valid } as Config;
  const size = jsonBytes(next);
  if (size > CONFIG_MAX_BYTES && size > jsonBytes(config)) throw Error('Ayar verisi sınırına ulaşıldı; önce eski kayıtları sil.');
  return next;
}

/** Read-change-write of the settings under the revision lock. `edit` may run again on fresh data, so keep it pure. */
export async function editConfig<T>(
  env: McpEnv,
  edit: (config: Config) => { patch: Partial<Config>; result: T },
): Promise<T> {
  for (let i = 0; i < ATTEMPTS; i++) {
    const { revision, config } = await loadMeta(env);
    const { patch, result } = edit(config);
    if (await saveConfigAtomic(env, revision, mergeConfig(config, patch))) return result;
  }
  throw Error(CONFLICT);
}

/** Read-change-write of one versioned row (`notes`, `inventory`) under its own version lock. */
export async function editVersionedRow<T extends { version: number; updatedAt: number }>(
  env: McpEnv,
  table: 'notes' | 'inventory',
  id: string,
  missing: string,
  edit: (record: T) => T,
): Promise<T> {
  const isNote = table === 'notes';
  for (let i = 0; i < ATTEMPTS; i++) {
    const row = await env.DB.prepare(`SELECT payload,version,updated_at${isNote ? ',archived' : ''} FROM ${table} WHERE id=?`)
      .bind(id)
      .first<{ payload: string; version: number; updated_at: number; archived?: number }>();
    if (!row) throw Error(missing);
    // The columns are the source of truth; the copies inside the payload follow them.
    const current = {
      ...JSON.parse(row.payload),
      version: row.version,
      updatedAt: row.updated_at,
      ...(isNote ? { archived: !!row.archived } : {}),
    } as T;
    const next = { ...edit(current), version: row.version + 1, updatedAt: Date.now() };
    const archived = isNote ? [(next as { archived?: boolean }).archived ? 1 : 0] : [];
    const res = await env.DB.prepare(
      `UPDATE ${table} SET version=?,updated_at=?,payload=?${isNote ? ',archived=?' : ''} WHERE id=? AND version=?`,
    )
      .bind(next.version, next.updatedAt, JSON.stringify(next), ...archived, id, row.version)
      .run();
    if (res.meta.changes) return next;
  }
  throw Error(CONFLICT);
}
