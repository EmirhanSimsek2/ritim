import { z } from 'zod';
import { entrySchema, daySchema, habitDaySchema, dateSchema, getSleepError, today } from '../src/lib/model.ts';
import { configSchema } from '../src/lib/patch.ts';
import { storedNoteSchema } from '../src/lib/notes.ts';
import { inventoryItemSchema, MAX_INVENTORY_ITEMS } from '../src/lib/inventory.ts';

const beginSchema = z.object({
  revision: z.number().int().min(0),
  config: configSchema,
  entries: z.number().int().min(0).max(50000),
  days: z.number().int().min(0).max(50000),
  habitDays: z.number().int().min(0).max(50000).default(0),
  // Eski istemciler `notes` göndermez → 0 ve canlı notlara dokunulmaz.
  notes: z.number().int().min(0).max(5000).default(0),
  // Envanteri olmayan eski yedekler `inventory` göndermez → 0 ve canlı envantere dokunulmaz.
  inventory: z.number().int().min(0).max(MAX_INVENTORY_ITEMS).default(0),
  // Yedekte `inventory` alanı varsa (boş dahil) true: canlı envanter 0 parçada da temizlenir.
  inventoryPresent: z.boolean().default(false),
});
const noteRecordSchema = z.object({
  note: storedNoteSchema,
  scene: z.record(z.string(), z.unknown()).nullable(),
});

type StagedError = {
  code: 'too_large' | 'import_changed' | 'invalid_backup' | 'sleep_invalid' | 'future_plan_only' | 'future_log' | 'future_learnings';
  error: string;
};

function futureDayError(day: z.infer<typeof daySchema>, date: string, currentDay: string): StagedError | null {
  if (date <= currentDay) return null;
  if (day.blocks.some((b) => b.status !== 'planned')) {
    return { code: 'future_plan_only', error: 'Gelecek bir gün için yalnızca plan ekleyebilirsin.' };
  }
  if (day.learnings.length > 0) {
    return { code: 'future_learnings', error: 'Gelecek bir günün öğrenme maddelerini değiştiremezsin.' };
  }
  const hasLog =
    !!day.bedtime ||
    !!day.wake ||
    !!day.sleepDate ||
    day.pages !== null ||
    !!day.book ||
    day.amEnergy !== null ||
    day.amMood !== null ||
    day.pmEnergy !== null ||
    day.pmMood !== null ||
    !!day.notes ||
    !!day.sleepStages ||
    !!day.sleepQuality ||
    !!day.sleepTrouble;
  if (hasLog) {
    return { code: 'future_log', error: 'Gelecek bir güne günlük veya okuma kaydı ekleyemezsin.' };
  }
  return null;
}

// Recheck jobs staged by an older Worker before replacing any tracking data.
async function stagedSleepError(db: D1Database, id: string): Promise<StagedError | null> {
  let after = '';
  // Metadata is small; fetch full payloads only up to 1 MB per page. Even a
  // pathological job stops before the Free plan's 50-call invocation limit.
  for (let page = 0; page < 20; page++) {
    const sizes = await db.prepare(
      'SELECT day,length(CAST(payload AS BLOB)) AS bytes FROM import_days WHERE job=? AND day>? ORDER BY day LIMIT 5000',
    ).bind(id, after).all<{ day: string; bytes: number }>();
    if (!sizes.results.length) return null;
    let bytes = 0, count = 0, through = after;
    for (const row of sizes.results) {
      if (row.bytes > 250000)
        return { code: 'too_large', error: 'Yedekteki günlük kayıtlarından biri aktarım sınırını aşıyor.' };
      if (count && bytes + row.bytes > 1000000) break;
      bytes += row.bytes;
      count++;
      through = row.day;
    }
    const rows = await db.prepare(
      'SELECT day,payload FROM import_days WHERE job=? AND day>? AND day<=? ORDER BY day LIMIT 5000',
    ).bind(id, after, through).all<{ day: string; payload: string }>();
    if (rows.results.length !== count)
      return { code: 'import_changed', error: 'Aktarım kayıtları doğrulama sırasında değişti. Dosyayı yeniden seç.' };
    for (const row of rows.results) {
      let raw: unknown;
      try { raw = JSON.parse(row.payload); }
      catch { return { code: 'invalid_backup', error: 'Yedekteki günlük kayıtları geçerli değil.' }; }
      // Includes learnings validation; old backups default the missing list to [].
      const parsed = daySchema.safeParse(raw);
      if (!dateSchema.safeParse(row.day).success || !parsed.success)
        return { code: 'invalid_backup', error: 'Yedekteki günlük kayıtları geçerli değil.' };
      const error = getSleepError(parsed.data, row.day);
      if (error) return { code: 'sleep_invalid', error: `Yedekte ${row.day} gününün uyku kaydı geçersiz. ${error}` };
      const futureError = futureDayError(parsed.data, row.day, today());
      if (futureError) return futureError;
    }
    after = through;
    if (count === sizes.results.length && count < 5000) return null;
  }
  return { code: 'too_large', error: 'Yedek doğrulama sınırını aşıyor. Mevcut kayıtların değiştirilmedi.' };
}

// Notes and inventory have their own versions, so `tracker_meta.revision` does not see their edits. `begin` returns this
// fingerprint and `commit` replaces the data only while it still matches.
const fingerprint = (table: 'notes' | 'inventory') =>
  `(SELECT COUNT(*)||':'||COALESCE(SUM(version),0)||':'||COALESCE(MAX(updated_at),0) FROM ${table})`;
const guardSchema = z.object({ guard: z.object({ notes: z.string().max(80), inventory: z.string().max(80) }).optional() });

export async function importRequest(path: string, payload: unknown, db: D1Database, media?: R2Bucket) {
  if (path === '/api/import/begin') {
    const parsed = beginSchema.safeParse(payload);
    if (!parsed.success) return { status: 400, code: 'invalid_backup', error: 'Yedek bilgilerini kontrol et.' };
    const data = parsed.data, id = crypto.randomUUID();
    await db.batch([
      db.prepare('DELETE FROM import_jobs WHERE created_at<?').bind(Date.now() - 86400000),
      db.prepare('INSERT INTO import_jobs(id,base_revision,config,entries_count,days_count,habit_days_count,notes_count,inventory_count,inventory_present,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
        .bind(id, data.revision, JSON.stringify(data.config), data.entries, data.days, data.habitDays, data.notes, data.inventory, data.inventoryPresent || data.inventory > 0 ? 1 : 0, Date.now()),
    ]);
    const guard = await db.prepare(`SELECT ${fingerprint('notes')} AS notes, ${fingerprint('inventory')} AS inventory`)
      .first<{ notes: string; inventory: string }>();
    return { status: 200, id, guard };
  }
  const match = path.match(/^\/api\/import\/([a-f0-9-]{36})\/(entries|days|habit-days|notes|inventory|commit)$/);
  if (!match) return { status: 404, code: 'import_not_found', error: 'İçe aktarma işlemi bulunamadı.' };
  const [, id, action] = match;
  const job = await db.prepare(
    'SELECT base_revision,entries_count,days_count,habit_days_count,notes_count,inventory_count,inventory_present FROM import_jobs WHERE id=? AND created_at>?',
  ).bind(id, Date.now() - 86400000).first<{
    base_revision: number; entries_count: number; days_count: number; habit_days_count: number; notes_count: number;
    inventory_count: number; inventory_present: number;
  }>();
  if (!job) return { status: 404, code: 'import_expired', error: 'İçe aktarma süresi dolmuş. Yeniden dosya seç.' };
  if (action === 'entries') {
    const parsed = z.array(entrySchema).min(1).max(20).safeParse(payload);
    if (!parsed.success) return { status: 400, code: 'invalid_backup', error: 'Oturum kayıtları geçerli değil.' };
    const currentDay = today();
    if (parsed.data.some((entry) => entry.date > currentDay))
      return { status: 400, code: 'future_date', error: 'Gelecek bir güne oturum kaydı ekleyemezsin.' };
    await db.batch(parsed.data.map((entry) => db.prepare(
      'INSERT INTO import_entries(job,id,payload) VALUES(?,?,?) ON CONFLICT(job,id) DO UPDATE SET payload=excluded.payload',
    ).bind(id, entry.id, JSON.stringify(entry))));
    return { status: 200, ok: true };
  }
  if (action === 'days') {
    const parsed = z.array(z.object({ date: dateSchema, data: daySchema })).min(1).max(20).safeParse(payload);
    if (!parsed.success) return { status: 400, code: 'invalid_backup', error: 'Günlük kayıtları geçerli değil.' };
    const currentDay = today();
    for (const day of parsed.data) {
      const error = getSleepError(day.data, day.date);
      if (error) return { status: 400, code: 'sleep_invalid', error: `Yedekte ${day.date} gününün uyku kaydı geçersiz. ${error}` };
      const futureError = futureDayError(day.data, day.date, currentDay);
      if (futureError) return { status: 400, ...futureError };
    }
    await db.batch(parsed.data.map((day) => db.prepare(
      'INSERT INTO import_days(job,day,payload) VALUES(?,?,?) ON CONFLICT(job,day) DO UPDATE SET payload=excluded.payload',
    ).bind(id, day.date, JSON.stringify(day.data))));
    return { status: 200, ok: true };
  }
  if (action === 'habit-days') {
    const parsed = z.array(z.object({ date: dateSchema, data: habitDaySchema })).min(1).max(20).safeParse(payload);
    if (!parsed.success) return { status: 400, code: 'invalid_backup', error: 'Alışkanlık kayıtları geçerli değil.' };
    const currentDay = today();
    if (parsed.data.some((day) => day.date > currentDay))
      return { status: 400, code: 'future_date', error: 'Gelecek bir güne alışkanlık kaydı ekleyemezsin.' };
    await db.batch(parsed.data.map((day) => db.prepare(
      'INSERT INTO import_habit_days(job,day,payload) VALUES(?,?,?) ON CONFLICT(job,day) DO UPDATE SET payload=excluded.payload',
    ).bind(id, day.date, JSON.stringify(day.data))));
    return { status: 200, ok: true };
  }
  if (action === 'notes') {
    const parsed = z.array(noteRecordSchema).min(1).max(20).safeParse(payload);
    if (!parsed.success) return { status: 400, code: 'invalid_backup', error: 'Notlar geçerli değil.' };
    await db.batch(parsed.data.map(({ note, scene }) => db.prepare(
      'INSERT INTO import_notes(job,id,payload,scene) VALUES(?,?,?,?) ON CONFLICT(job,id) DO UPDATE SET payload=excluded.payload,scene=excluded.scene',
    ).bind(id, note.id, JSON.stringify(note), scene === null ? null : JSON.stringify(scene))));
    return { status: 200, ok: true };
  }
  if (action === 'inventory') {
    const parsed = z.array(inventoryItemSchema).min(1).max(20).safeParse(payload);
    if (!parsed.success) return { status: 400, code: 'invalid_backup', error: 'Envanter kayıtları geçerli değil.' };
    await db.batch(parsed.data.map((item) => db.prepare(
      'INSERT INTO import_inventory(job,id,payload) VALUES(?,?,?) ON CONFLICT(job,id) DO UPDATE SET payload=excluded.payload',
    ).bind(id, item.id, JSON.stringify(item))));
    return { status: 200, ok: true };
  }
  const stagedError = await stagedSleepError(db, id);
  if (stagedError) return { status: 400, ...stagedError };
  const guard = guardSchema.safeParse(payload).data?.guard;
  const replacesInventory = job.inventory_present || job.inventory_count > 0;
  const guards: string[] = [], guardValues: string[] = [];
  if (guard && job.notes_count > 0) { guards.push(` AND ${fingerprint('notes')}=?`); guardValues.push(guard.notes); }
  if (guard && replacesInventory) { guards.push(` AND ${fingerprint('inventory')}=?`); guardValues.push(guard.inventory); }
  const results = await db.batch([
    db.prepare("UPDATE tracker_meta SET revision=revision+1,config=(SELECT config FROM import_jobs WHERE id=?),last_mutation=? WHERE id='owner' AND revision=? AND (SELECT COUNT(*) FROM import_entries WHERE job=?)=? AND (SELECT COUNT(*) FROM import_days WHERE job=?)=? AND (SELECT COUNT(*) FROM import_habit_days WHERE job=?)=? AND (SELECT COUNT(*) FROM import_notes WHERE job=?)=? AND (SELECT COUNT(*) FROM import_inventory WHERE job=?)=?" + guards.join('')).bind(id,id,job.base_revision,id,job.entries_count,id,job.days_count,id,job.habit_days_count,id,job.notes_count,id,job.inventory_count,...guardValues),
    db.prepare("DELETE FROM tracker_entries WHERE EXISTS(SELECT 1 FROM tracker_meta WHERE id='owner' AND last_mutation=?)").bind(id),
    db.prepare("INSERT INTO tracker_entries(id,payload) SELECT id,payload FROM import_entries WHERE job=? AND EXISTS(SELECT 1 FROM tracker_meta WHERE id='owner' AND last_mutation=?)").bind(id,id),
    db.prepare("DELETE FROM tracker_days WHERE EXISTS(SELECT 1 FROM tracker_meta WHERE id='owner' AND last_mutation=?)").bind(id),
    db.prepare("INSERT INTO tracker_days(day,payload) SELECT day,payload FROM import_days WHERE job=? AND EXISTS(SELECT 1 FROM tracker_meta WHERE id='owner' AND last_mutation=?)").bind(id,id),
    db.prepare("DELETE FROM tracker_habit_days WHERE EXISTS(SELECT 1 FROM tracker_meta WHERE id='owner' AND last_mutation=?)").bind(id),
    db.prepare("INSERT INTO tracker_habit_days(day,payload) SELECT day,payload FROM import_habit_days WHERE job=? AND EXISTS(SELECT 1 FROM tracker_meta WHERE id='owner' AND last_mutation=?)").bind(id,id),
    // Notlar aynı atomik batch içinde değişir; notsuz (eski) yedekte notes_count=0 olduğundan canlı notlara dokunulmaz.
    // updated_at onay anıdır: `GET /api/notes?since` ile eşitlenen diğer cihazlar geri yüklenen notları görür.
    db.prepare("DELETE FROM notes WHERE ?>0 AND EXISTS(SELECT 1 FROM tracker_meta WHERE id='owner' AND last_mutation=?)").bind(job.notes_count,id),
    db.prepare("INSERT INTO notes(id,version,updated_at,archived,payload,scene) SELECT id,json_extract(payload,'$.version'),?,json_extract(payload,'$.archived'),payload,scene FROM import_notes WHERE job=? AND EXISTS(SELECT 1 FROM tracker_meta WHERE id='owner' AND last_mutation=?)").bind(Date.now(),id,id),
    // Notlar değiştirildiyse artık olmayan notlara ait yetim medya satırları da temizlenir (9 GB kota sızıntısı önlenir).
    db.prepare("DELETE FROM media WHERE ?>0 AND note_id NOT IN (SELECT id FROM notes) AND EXISTS(SELECT 1 FROM tracker_meta WHERE id='owner' AND last_mutation=?) RETURNING id").bind(job.notes_count,id),
    // Envanter de aynı atomik batch içinde. Yedekte `inventory` alanı varsa (boş dahil) canlı envanter silinir;
    // alan yoksa (eski yedek) inventory_present=0 olduğundan canlı envantere dokunulmaz.
    db.prepare("DELETE FROM inventory WHERE ?=1 AND EXISTS(SELECT 1 FROM tracker_meta WHERE id='owner' AND last_mutation=?)").bind(replacesInventory ? 1 : 0,id),
    db.prepare("INSERT INTO inventory(id,version,updated_at,payload) SELECT id,json_extract(payload,'$.version'),json_extract(payload,'$.updatedAt'),payload FROM import_inventory WHERE job=? AND EXISTS(SELECT 1 FROM tracker_meta WHERE id='owner' AND last_mutation=?)").bind(id,id),
    db.prepare('DELETE FROM import_jobs WHERE id=?').bind(id),
  ]);
  if (!results[0].meta.changes)
    return { status: 409, code: 'revision_conflict', error: 'Kayıtlar başka bir cihazda değişti veya yedek eksik. Mevcut verilerin korunuyor; sayfayı yenileyip yeniden dene.' };
  const orphanMedia = ((results[9].results ?? []) as { id: string }[]).map((row) => row.id);
  if (media && orphanMedia.length) {
    try {
      for (let i = 0; i < orphanMedia.length; i += 1000) {
        await media.delete(orphanMedia.slice(i, i + 1000));
      }
    } catch {
      // D1 commit tamamlandı; geçici R2 silme hatası başarılı içe aktarımı bozmaz.
    }
  }
  return { status: 200, revision: job.base_revision + 1 };
}
