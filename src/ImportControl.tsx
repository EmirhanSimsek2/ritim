import { useRef, useState } from 'react';
import { Upload, LoaderCircle } from 'lucide-react';
import { stateSchema, type TrackerState } from './lib/model';
import { prepareImport, parseBackupNotes, parseBackupInventory } from './lib/import-backup';
import { fetchJson } from './lib/api';

class ImportRequestError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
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

  async function post(path: string, payload: unknown) {
    const { response, data } = await fetchJson<{ id?: string }>(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }, 'Aktarım tamamlanamadı.');
    if (!response.ok) throw new ImportRequestError(data.error || 'Aktarım tamamlanamadı.', response.status);
    return data;
  }

  async function upload(path: string, batches: unknown[][], label: string, total: number) {
    let sent = 0;
    for (const batch of batches) {
      setMessage(`${label} · ${sent}/${total}`);
      await post(path, batch);
      sent += batch.length;
    }
    if (total) setMessage(`${label} · ${sent}/${total}`);
  }

  async function restore(file: File) {
    if (disabled || restoring.current) return;
    restoring.current = true;
    setBusy(true);
    setFailed(false);
    setMessage('');
    let commitSent = false;
    try {
      if (file.size > 10000000) throw Error('Yedek dosyası 10 MB sınırını aşıyor.');
      let raw: unknown;
      try { raw = JSON.parse(await file.text()); }
      catch { throw Error('Yedek dosyası okunamadı. Geçerli bir Ritim JSON yedeği seç.'); }
      const source = raw !== null && typeof raw === 'object' && 'data' in raw
        ? raw.data
        : raw;
      const parsed = stateSchema.safeParse(source);
      if (!parsed.success) throw Error('Bu dosya geçerli bir Ritim yedeği değil.');
      const incoming = parsed.data;
      const backupNotes = parseBackupNotes(raw !== null && typeof raw === 'object' && 'notes' in raw ? raw.notes : undefined);
      const backupInventory = parseBackupInventory(raw !== null && typeof raw === 'object' && 'inventory' in raw ? raw.inventory : undefined);
      const hasInventoryField = raw !== null && typeof raw === 'object' && 'inventory' in raw && raw.inventory !== undefined;
      const prepared = prepareImport(incoming, revision, backupNotes, backupInventory, hasInventoryField);
      const blockCount = Object.values(incoming.days).reduce((sum, day) => sum + day.blocks.length, 0);
      if (!confirm(`${prepared.begin.entries} oturum, ${prepared.begin.days} günlük, ${blockCount} zaman bloğu, ${incoming.habits.length} alışkanlık ve ${prepared.begin.habitDays} gün alışkanlık kaydı${prepared.begin.notes ? ` ve ${prepared.begin.notes} not` : ''}${prepared.begin.inventory ? ` ve ${prepared.begin.inventory} envanter parçası` : prepared.begin.inventoryPresent ? ' (envanter boş: mevcut envanter temizlenecek)' : ''} geri yüklenecek. Mevcut kayıtların ve alışkanlık planlarının tamamının yerini bu yedek alacak. Önce kendi yedeğini indirdiğinden emin ol. Devam edilsin mi?`)) return;
      setBusy(true);
      setMessage('Yedek hazırlanıyor…');
      const started = await post('/api/import/begin', prepared.begin);
      if (!started.id || !/^[a-f0-9-]{36}$/.test(started.id))
        throw Error('Aktarım başlatılamadı. Sunucudan geçerli bir yanıt alınamadı.');
      const base = `/api/import/${started.id}`;
      await upload(base + '/entries', prepared.entries, 'Oturumlar aktarılıyor', prepared.begin.entries);
      await upload(base + '/days', prepared.days, 'Günlükler aktarılıyor', prepared.begin.days);
      await upload(base + '/habit-days', prepared.habitDays, 'Alışkanlık kayıtları aktarılıyor', prepared.begin.habitDays);
      await upload(base + '/notes', prepared.notes, 'Notlar aktarılıyor', prepared.begin.notes);
      await upload(base + '/inventory', prepared.inventory, 'Envanter aktarılıyor', prepared.begin.inventory);
      commitSent = true;
      setMessage('Yedek doğrulanıyor…');
      await post(base + '/commit', {});
      // Büyük sahneler commit'ten sonra, notun geri yüklenen sürümü üzerinden ayrı yazılır.
      const report: string[] = [];
      if (prepared.skippedScenes.length)
        report.push(`${prepared.skippedScenes.length} notun çizimi çok büyük olduğu için geri yüklenemedi.`);
      for (const { note, scene } of prepared.deferredScenes) {
        let written = false;
        try {
          const { response } = await fetchJson(`/api/notes/${encodeURIComponent(note.id)}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ baseVersion: note.version, note, scene }),
          }, 'Çizim yazılamadı.');
          written = response.ok;
        } catch { /* rapora yazılır */ }
        if (!written) report.push(`“${note.title || 'Başlıksız not'}” notunun çizimi yazılamadı.`);
      }
      setMessage(['Yedek geri yüklendi.', ...report].join(' '));
      onImported();
    } catch (cause) {
      setFailed(true);
      const error = cause instanceof Error ? cause.message : 'Aktarım tamamlanamadı.';
      const rejected = cause instanceof ImportRequestError && [400, 401, 403, 404, 409, 413, 429].includes(cause.status);
      setMessage(error + (commitSent && !rejected
        ? ' Son onayın sonucu doğrulanamadı. Yeniden aktarmadan önce kayıtlarını yenileyip kontrol et.'
        : ' Mevcut kayıtların değiştirilmedi.'));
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
        onChange={(event) => {
          if (event.target.files?.[0]) restore(event.target.files[0]);
        }}
      />
      <button className="text-button" disabled={busy || disabled} onClick={() => input.current?.click()}>
        {busy ? <LoaderCircle size={14} className="spin" /> : <Upload size={14} />}
        Yedekten geri yükle
      </button>
      {message && <p role={failed ? 'alert' : 'status'} className={failed ? 'import-error' : 'import-status'}>{message}</p>}
    </div>
  );
}
