import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useT } from '../i18n/index.ts';
import type { FlushResult, SyncEngine } from '../lib/sync.ts';

type Props = {
  disabled?: boolean;
  reload: (silent?: boolean, force?: boolean, restart?: boolean) => Promise<boolean>;
  engine?: Pick<SyncEngine, 'flush'>;
};

const RESULT_KEYS = {
  ok: 'settings.syncCheckOk',
  sent: 'settings.syncCheckSent',
  waiting: 'settings.syncCheckWaiting',
  failed: 'settings.syncCheckFailed',
} as const;

type Result = { kind: keyof typeof RESULT_KEYS; count?: number };

/** The background poll goes on, so an old answer must not stay on screen. */
const RESULT_MS = 8000;

function flushOutcome({ sent, remaining, stoppedBy }: FlushResult): Result {
  if (remaining > 0) return { kind: 'waiting', count: remaining };
  if (stoppedBy) return { kind: 'failed' };
  return sent > 0 ? { kind: 'sent', count: sent } : { kind: 'ok' };
}

/** Settings › Sync: loads the records again, sends the queued changes and says how it went. */
export default function SyncCheckButton({ disabled = false, reload, engine }: Props) {
  const t = useT();
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<Result | null>(null);

  useEffect(() => {
    if (!result) return;
    const timeoutId = setTimeout(() => setResult(null), RESULT_MS);
    return () => clearTimeout(timeoutId);
  }, [result]);

  async function check() {
    setChecking(true);
    setResult(null);
    try {
      // The queue goes second: without a connection a forced flush would only lengthen the retry delay of its jobs.
      if (!(await reload(true, false, true))) setResult({ kind: 'failed' });
      else setResult(engine ? flushOutcome(await engine.flush({ force: true })) : { kind: 'ok' });
    } catch {
      setResult({ kind: 'failed' });
    } finally {
      setChecking(false);
    }
  }

  const message = result && t(RESULT_KEYS[result.kind], { count: result.count ?? 0 });

  return (
    <>
      <button
        className="button secondary"
        disabled={disabled || checking}
        aria-busy={checking || undefined}
        onClick={() => void check()}
      >
        <RefreshCw size={16} className={checking ? 'spin' : undefined} />
        {t(checking ? 'settings.syncChecking' : 'settings.syncCheck')}
      </button>
      {/* Always in the page, so screen readers announce the text when it arrives. */}
      <div role="status" data-testid="sync-check-result">
        {message && <p className="helper">{message}</p>}
      </div>
    </>
  );
}
