import { useRef, useState } from 'react';
import { Upload, LoaderCircle } from 'lucide-react';
import { stateSchema, type TrackerState } from './lib/model';
import { prepareImport, parseBackupNotes, parseBackupInventory } from './lib/import-backup';
import { clearLocalSyncedData } from './lib/outbox.ts';
import { fetchJson } from './lib/api';
import { useLocalizeText, useT } from './i18n/index.ts';

class ImportRequestError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

type ImportBegin = ReturnType<typeof prepareImport>['begin'];

/**
 * Geri yükleme onay metni. Yedekte not varsa sunucu (`worker/import.ts` commit) yedekte olmayan notların
 * R2 eklerini kalıcı olarak siler; JSON yedeği medya içermediği için bu uyarı metnin başına konur.
 */
export function importConfirmText(
  t: ReturnType<typeof useT>,
  begin: ImportBegin,
  incoming: Pick<TrackerState, 'days' | 'habits'>,
) {
  const blockCount = Object.values(incoming.days).reduce((sum, day) => sum + day.blocks.length, 0);
  const summary = t('import.confirmBase', {
    entries: begin.entries,
    days: begin.days,
    blocks: blockCount,
    habits: incoming.habits.length,
    habitDays: begin.habitDays,
  })
    + (begin.notes ? t('import.confirmNotes', { count: begin.notes }) : '')
    + (begin.inventory
      ? t('import.confirmInventory', { count: begin.inventory })
      : begin.inventoryPresent ? t('import.confirmInventoryEmpty') : '')
    + t('import.confirmTail');
  return begin.notes ? `${t('import.confirmMediaWarning')}\n\n${summary}` : summary;
}

export default function ImportControl({ revision, disabled = false, onImported }: {
  data: TrackerState;
  revision: number;
  disabled?: boolean;
  onImported: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const restoring = useRef(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const t = useT();
  const lt = useLocalizeText();

  async function post(path: string, payload: unknown) {
    const { response, data } = await fetchJson<{ id?: string; guard?: unknown }>(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }, t('import.failed'));
    if (!response.ok) throw new ImportRequestError(data.error || t('import.failed'), response.status);
    return data;
  }

  async function upload(path: string, batches: unknown[][], label: string, total: number) {
    let sent = 0;
    for (const batch of batches) {
      setMessage(t('import.progress', { label, sent, total }));
      await post(path, batch);
      sent += batch.length;
    }
    if (total) setMessage(t('import.progress', { label, sent, total }));
  }

  async function restore(file: File) {
    if (disabled || restoring.current) return;
    restoring.current = true;
    setBusy(true);
    setFailed(false);
    setMessage('');
    let commitSent = false;
    try {
      if (file.size > 50_000_000) throw Error(t('import.tooBig'));
      let raw: unknown;
      try { raw = JSON.parse(await file.text()); }
      catch { throw Error(t('import.unreadable')); }
      const source = raw !== null && typeof raw === 'object' && 'data' in raw
        ? raw.data
        : raw;
      const parsed = stateSchema.safeParse(source);
      if (!parsed.success) throw Error(t('import.invalid'));
      const incoming = parsed.data;
      const backupNotes = parseBackupNotes(raw !== null && typeof raw === 'object' && 'notes' in raw ? raw.notes : undefined);
      const backupInventory = parseBackupInventory(raw !== null && typeof raw === 'object' && 'inventory' in raw ? raw.inventory : undefined);
      const hasInventoryField = raw !== null && typeof raw === 'object' && 'inventory' in raw && raw.inventory !== undefined;
      const prepared = prepareImport(incoming, revision, backupNotes, backupInventory, hasInventoryField);
      if (!confirm(importConfirmText(t, prepared.begin, incoming))) return;
      setBusy(true);
      setMessage(t('import.preparing'));
      const started = await post('/api/import/begin', prepared.begin);
      if (!started.id || !/^[a-f0-9-]{36}$/.test(started.id))
        throw Error(t('import.startFailed'));
      const base = `/api/import/${started.id}`;
      await upload(base + '/entries', prepared.entries, t('import.lblEntries'), prepared.begin.entries);
      await upload(base + '/days', prepared.days, t('import.lblDays'), prepared.begin.days);
      await upload(base + '/habit-days', prepared.habitDays, t('import.lblHabitDays'), prepared.begin.habitDays);
      await upload(base + '/notes', prepared.notes, t('import.lblNotes'), prepared.begin.notes);
      await upload(base + '/inventory', prepared.inventory, t('import.lblInventory'), prepared.begin.inventory);
      commitSent = true;
      setMessage(t('import.verifying'));
      await post(base + '/commit', started.guard ? { guard: started.guard } : {});
      // Büyük sahneler commit'ten sonra, notun geri yüklenen sürümü üzerinden ayrı yazılır.
      const report: string[] = [];
      if (prepared.skippedScenes.length)
        report.push(t('import.scenesSkipped', { count: prepared.skippedScenes.length }));
      for (const { note, scene } of prepared.deferredScenes) {
        let written = false;
        try {
          const { response } = await fetchJson(`/api/notes/${encodeURIComponent(note.id)}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ baseVersion: note.version, note, scene }),
          }, t('import.sceneWriteFailed'));
          written = response.ok;
        } catch { /* rapora yazılır */ }
        if (!written) report.push(t('import.sceneFailed', { title: note.title || t('import.untitled') }));
      }
      await clearLocalSyncedData();
      setMessage([t('import.done'), ...report].join(' '));
      onImported();
    } catch (cause) {
      setFailed(true);
      const error = cause instanceof Error ? lt(cause.message) : t('import.failed');
      const rejected = cause instanceof ImportRequestError && [400, 401, 403, 404, 409, 413, 429].includes(cause.status);
      setMessage(error + (commitSent && !rejected
        ? t('import.commitUnknown')
        : t('import.unchanged')));
    } finally {
      restoring.current = false;
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  return (
    <div className="import-control">
      <input
        ref={input}
        type="file"
        accept=".json,application/json"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          if (event.target.files?.[0]) restore(event.target.files[0]);
        }}
      />
      <button className="text-button" disabled={busy || disabled} onClick={() => input.current?.click()}>
        {busy ? <LoaderCircle size={14} className="spin" /> : <Upload size={14} />}
        {t('import.button')}
      </button>
      {message && <p role={failed ? 'alert' : 'status'} className={failed ? 'import-error' : 'import-status'}>{message}</p>}
    </div>
  );
}
