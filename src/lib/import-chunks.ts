import { IMPORT_CHUNK_BYTES, jsonBytes } from './limits.ts';

/**
 * Splits records into request-sized batches (at most 20 records / `maxBytes`).
 * With `singleMaxBytes`, one record above `maxBytes` travels alone instead of blocking the whole restore.
 */
export function importChunks<T>(
  records: T[],
  maxBytes = IMPORT_CHUNK_BYTES,
  singleMaxBytes = maxBytes,
): T[][] {
  const chunks: T[][] = [];
  let batch: T[] = [], size = 2;
  for (const record of records) {
    const bytes = jsonBytes(record);
    if (bytes + 2 > singleMaxBytes)
      throw Error('Yedekte tek bir kayıt aktarım sınırını aşıyor. Mevcut kayıtların korunuyor.');
    if (batch.length && (batch.length === 20 || size + bytes + 1 > maxBytes)) {
      chunks.push(batch);
      batch = [];
      size = 2;
    }
    batch.push(record);
    size += bytes + (batch.length > 1 ? 1 : 0);
  }
  if (batch.length) chunks.push(batch);
  return chunks;
}
