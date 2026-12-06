import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Trash2 } from 'lucide-react';
import { useT, LocalText } from '../i18n/index.ts';
import type { SyncEngine, SyncFailure } from '../lib/sync.ts';
import '../sync-failures.css';

// Kalıcı hata alan kuyruk işleri: sessizce beklemek yerine Ayarlar'da görünür, yeniden denenir;
// yalnızca ekler atılabilir (not/envanter değişikliği kaybolmasın).
type Engine = Pick<SyncEngine, 'failures' | 'retryFailed' | 'discardFailed' | 'subscribe'>;

type Props = {
  engine: Engine;
  disabled?: boolean;
  initial?: SyncFailure[];
};

const KIND_KEYS = {
  'note-put': 'syncFail.kind.note',
  'note-delete': 'syncFail.kind.noteDelete',
  'media-put': 'syncFail.kind.media',
  'media-delete': 'syncFail.kind.mediaDelete',
  'inventory-put': 'syncFail.kind.inventory',
  'inventory-delete': 'syncFail.kind.inventoryDelete',
} as const;

export default function SyncFailures({ engine, disabled = false, initial = [] }: Props) {
  const t = useT();
  const [items, setItems] = useState<SyncFailure[]>(initial);
  const [confirm, setConfirm] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(() => {
    void engine.failures().then(setItems, () => undefined);
  }, [engine]);

  useEffect(() => {
    refresh();
    return engine.subscribe(() => refresh());
  }, [engine, refresh]);

  if (items.length === 0) return null;

  async function retry() {
    setBusy(true);
    try {
      await engine.retryFailed();
    } finally {
      setBusy(false);
      refresh();
    }
  }

  async function discard(seq: number) {
    setBusy(true);
    try {
      await engine.discardFailed(seq);
    } finally {
      setBusy(false);
      setConfirm(null);
      refresh();
    }
  }

  return (
    <div className="sync-failures" role="alert" data-testid="sync-failures">
      <p className="sync-failures-title">{t('syncFail.title', { count: items.length })}</p>
      <ul>
        {items.map((item) => {
          const kindKey = KIND_KEYS[item.kind as keyof typeof KIND_KEYS];
          return (
            <li key={item.seq}>
              <div>
                <strong>{kindKey ? t(kindKey) : item.kind}</strong>
                {item.label && <span className="sync-failures-label"> · {item.label}</span>}
                {item.error && <span className="sync-failures-error"><LocalText text={item.error} /></span>}
              </div>
              {item.discardable &&
                (confirm === item.seq ? (
                  <span className="sync-failures-confirm">
                    {t('syncFail.discardConfirm')}{' '}
                    <button className="text-button" disabled={busy} onClick={() => void discard(item.seq)}>
                      {t('syncFail.yes')}
                    </button>{' '}
                    <button className="text-button" disabled={busy} onClick={() => setConfirm(null)}>
                      {t('syncFail.no')}
                    </button>
                  </span>
                ) : (
                  <button className="text-button" disabled={busy || disabled} onClick={() => setConfirm(item.seq)}>
                    <Trash2 size={14} /> {t('syncFail.discard')}
                  </button>
                ))}
            </li>
          );
        })}
      </ul>
      <p className="helper">{t('syncFail.help')}</p>
      <button className="button secondary" disabled={busy || disabled} onClick={() => void retry()}>
        <RefreshCw size={16} />
        {t('syncFail.retry')}
      </button>
    </div>
  );
}
