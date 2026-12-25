// Size limits shared by the client and the Worker. Keep them here only: the save, backup and restore paths must agree,
// otherwise a record that can be saved cannot be restored from a backup.

/** `PUT /api/state`: the whole settings object (`config`) travels in every request that changes it. */
export const STATE_BODY_MAX_BYTES = 500_000;
/** Settings size is shown as a warning from this share of the limit. */
export const CONFIG_WARN_RATIO = 0.7;
/** The request also carries the revision and up to 35 records, so the settings alone must stay below the body limit. */
export const CONFIG_MAX_BYTES = 450_000;

/** `PUT /api/notes/:id` body (note + drawing scene). */
export const NOTE_BODY_MAX_BYTES = 1_800_000;
export const NOTE_SCENE_MAX_BYTES = 1_500_000;

/** Restore: one batch of records. A single larger note travels alone, up to `NOTE_BODY_MAX_BYTES`. */
export const IMPORT_CHUNK_BYTES = 220_000;
/** Restore: every other import request (`begin` carries the settings). */
export const IMPORT_BODY_MAX_BYTES = STATE_BODY_MAX_BYTES;

const encoder = new TextEncoder();
export const jsonBytes = (value: unknown): number => encoder.encode(JSON.stringify(value) ?? '').byteLength;
