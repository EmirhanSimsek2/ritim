import { Download, X } from 'lucide-react';
import { useT } from '../i18n/index.ts';
import { backupAgeDays } from '../lib/backup-reminder.ts';
import '../backup-reminder.css';

// §11.4: Ayarlar → Veriler kartındaki "son yedek" satırı.
export function BackupStatusLine({
  lastAt,
  stale,
  now = Date.now(),
}: {
  lastAt: number | null;
  stale: boolean;
  now?: number;
}) {
  const t = useT();
  const days = backupAgeDays(lastAt, now);
  const text =
    days === null
      ? t('backup.never')
      : days === 0
        ? t('backup.today')
        : t('backup.daysAgo', { count: days });
  return (
    <p
      className={`helper backup-status ${stale ? 'backup-stale' : ''}`}
      data-testid="backup-status"
    >
      {text}
    </p>
  );
}

// §11.4: Bugün ekranında nazik hatırlatma; "Sonra" 7 gün erteler.
export default function BackupReminder({
  lastAt,
  now = Date.now(),
  busy = false,
  onBackup,
  onSnooze,
}: {
  lastAt: number | null;
  now?: number;
  busy?: boolean;
  onBackup: () => void;
  onSnooze: () => void;
}) {
  const t = useT();
  const days = backupAgeDays(lastAt, now);
  return (
    <section className="backup-reminder" role="status" data-testid="backup-reminder">
      <div>
        <strong>{days === null ? t('backup.remindNever') : t('backup.remindDays', { count: days })}</strong>
        <p>{t('backup.remindBody')}</p>
      </div>
      <button type="button" className="button secondary" disabled={busy} onClick={onBackup}>
        <Download size={16} aria-hidden="true" />
        {t('backup.now')}
      </button>
      <button type="button" className="icon-button" aria-label={t('backup.later')} title={t('backup.later')} onClick={onSnooze}>
        <X size={16} aria-hidden="true" />
      </button>
    </section>
  );
}
