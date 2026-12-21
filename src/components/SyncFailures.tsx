import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Trash2 } from 'lucide-react';
import { useT, LocalText } from '../i18n/index.ts';
import type { NoteConflict, SyncEngine, SyncFailure } from '../lib/sync.ts';
import '../sync-failures.css';

// Kalıcı hata alan veya çakışmada bekleyen kuyruk işleri: Ayarlar'da görünür ve kullanıcı seçimiyle çözülür.
type Engine = Pick<
  SyncEngine,
  'failures' | 'noteConflicts' | 'retryFailed' | 'discardFailed' | 'resolveConflict' | 'flush' | 'subscribe'
>;

type Props = {
  engine: Engine;
  disabled?: boolean;
  initial?: SyncFailure[];
  initialConflicts?: NoteConflict[];
};

const KIND_KEYS = {
  'note-put': 'syncFail.kind.note',
  'note-delete': 'syncFail.kind.noteDelete',
  'media-put': 'syncFail.kind.media',
  'media-delete': 'syncFail.kind.mediaDelete',
  'inventory-put': 'syncFail.kind.inventory',
  'inventory-delete': 'syncFail.kind.inventoryDelete',
} as const;

export default function SyncFailures({ engine, disabled = false, initial = [], initialConflicts = [] }: Props) {
  const t = useT();
  const [items, setItems] = useState<SyncFailure[]>(initial);
  const [conflicts, setConflicts] = useState<NoteConflict[]>(initialConflicts);
  const [confirm, setConfirm] = useState<{ kind: 'discard' | 'server'; seq: number } | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(() => {
    void engine.failures().then(setItems, () => undefined);
    void engine.noteConflicts().then(setConflicts, () => undefined);
  }, [engine]);

  useEffect(() => {
    refresh();
    return engine.subscribe(() => refresh());
  }, [engine, refresh]);

  if (items.length === 0 && conflicts.length === 0) return null;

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

  async function resolve(seq: number, choice: 'server' | 'copy') {
    setBusy(true);
    try {
      const ok = await engine.resolveConflict(seq, choice);
      if (ok && choice === 'copy') await engine.flush({ force: true });
    } finally {
      setBusy(false);
      setConfirm(null);
      refresh();
    }
  }

  return (
    <div className="sync-failures" role="alert" data-testid="sync-failures">
      {conflicts.length > 0 && (
        <div className="sync-failures-section" data-testid="sync-note-conflicts">
          <p className="sync-failures-title">{t('syncFail.conflictTitle', { count: conflicts.length })}</p>
          <ul>
            {conflicts.map((c) => {
              const kindKey = KIND_KEYS[c.kind];
              const localText = c.localTitle || t('syncFail.untitledNote');
              const serverText =
                c.serverTitle === null
                  ? t('syncFail.conflictServerDeleted')
                  : t('syncFail.conflictServerLabel', { title: c.serverTitle || t('syncFail.untitledNote') });
              return (
                <li key={c.seq}>
                  <div>
                    <strong>{t(kindKey)}</strong>
                    {c.kind === 'note-put' ? (
                      <span className="sync-failures-label">
                        {' '}
                        · {t('syncFail.conflictLocalLabel', { title: localText })} · {serverText}
                      </span>
                    ) : (
                      <span className="sync-failures-label"> · {serverText}</span>
                    )}
                    {c.error && (
                      <span className="sync-failures-error">
                        <LocalText text={c.error} />
                      </span>
                    )}
                  </div>
                  <div className="sync-failures-actions">
                    {confirm?.kind === 'server' && confirm.seq === c.seq ? (
                      <span className="sync-failures-confirm">
                        {t('syncFail.useServerConfirm')}{' '}
                        <button
                          type="button"
                          className="text-button"
                          disabled={busy || disabled}
                          onClick={() => void resolve(c.seq, 'server')}
                        >
                          {t('syncFail.useServerYes')}
                        </button>{' '}
                        <button type="button" className="text-button" disabled={busy} onClick={() => setConfirm(null)}>
                          {t('syncFail.no')}
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="button secondary"
                        disabled={busy || disabled}
                        data-conflict-server={c.seq}
                        onClick={() => setConfirm({ kind: 'server', seq: c.seq })}
                      >
                        {t('syncFail.useServer')}
                      </button>
                    )}
                    {c.kind === 'note-put' && (
                      <button
                        type="button"
                        className="button secondary"
                        disabled={busy || disabled}
                        data-conflict-copy={c.seq}
                        onClick={() => void resolve(c.seq, 'copy')}
                      >
                        {t('syncFail.keepCopy')}
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="helper">{t('syncFail.conflictHelp')}</p>
        </div>
      )}

      {items.length > 0 && (
        <div className="sync-failures-section">
          <p className="sync-failures-title">{t('syncFail.title', { count: items.length })}</p>
          <ul>
            {items.map((item) => {
              const kindKey = KIND_KEYS[item.kind as keyof typeof KIND_KEYS];
              return (
                <li key={item.seq}>
                  <div>
                    <strong>{kindKey ? t(kindKey) : item.kind}</strong>
                    {item.label && <span className="sync-failures-label"> · {item.label}</span>}
                    {item.error && (
                      <span className="sync-failures-error">
                        <LocalText text={item.error} />
                      </span>
                    )}
                  </div>
                  {item.discardable &&
                    (confirm?.kind === 'discard' && confirm.seq === item.seq ? (
                      <span className="sync-failures-confirm">
                        {t('syncFail.discardConfirm')}{' '}
                        <button type="button" className="text-button" disabled={busy} onClick={() => void discard(item.seq)}>
                          {t('syncFail.yes')}
                        </button>{' '}
                        <button type="button" className="text-button" disabled={busy} onClick={() => setConfirm(null)}>
                          {t('syncFail.no')}
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="text-button"
                        disabled={busy || disabled}
                        onClick={() => setConfirm({ kind: 'discard', seq: item.seq })}
                      >
                        <Trash2 size={14} /> {t('syncFail.discard')}
                      </button>
                    ))}
                </li>
              );
            })}
          </ul>
          <p className="helper">{t('syncFail.help')}</p>
          <button type="button" className="button secondary" disabled={busy || disabled} onClick={() => void retry()}>
            <RefreshCw size={16} />
            {t('syncFail.retry')}
          </button>
        </div>
      )}
    </div>
  );
}
