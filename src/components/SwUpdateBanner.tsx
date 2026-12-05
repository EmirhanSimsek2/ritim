import { useEffect, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { registerServiceWorker } from '../lib/sw-register';
import { useT } from '../i18n/index.ts';

export interface SwUpdateBannerProps {
  /** Yalnızca üretim derlemesinde kayıt yapılır (§7.1). */
  isProd?: boolean;
  /** Yalnızca testler için: bildirimi doğrudan açık başlatır. */
  initialReady?: boolean;
  /** Yalnızca testler için: Yenile düğmesi geri çağırımı. */
  onRefresh?: () => void;
}

export default function SwUpdateBanner({
  isProd = false,
  initialReady = false,
  onRefresh,
}: SwUpdateBannerProps) {
  const t = useT();
  const [applyUpdate, setApplyUpdate] = useState<(() => void) | null>(() =>
    initialReady ? (onRefresh ?? (() => {})) : null,
  );
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (initialReady) return;
    return registerServiceWorker({
      isProd,
      onUpdateReady(apply) {
        setDismissed(false);
        setApplyUpdate(() => apply);
      },
    });
  }, [initialReady, isProd]);

  if (!applyUpdate || dismissed) return null;

  return (
    <aside
      className="sw-update-banner"
      role="status"
      aria-live="polite"
      aria-label={t('swUpdate.region')}
    >
      <div className="sw-update-text">
        <strong>{t('swUpdate.title')}</strong>
        <span>{t('swUpdate.hint')}</span>
      </div>
      <div className="sw-update-actions">
        <button
          type="button"
          className="button primary sw-update-btn"
          onClick={() => applyUpdate()}
        >
          <RefreshCw size={14} aria-hidden="true" />
          {t('swUpdate.refresh')}
        </button>
        <button
          type="button"
          className="button secondary sw-update-btn"
          onClick={() => setDismissed(true)}
          aria-label={t('swUpdate.dismissLabel')}
        >
          <X size={14} aria-hidden="true" />
          {t('swUpdate.dismiss')}
        </button>
      </div>
    </aside>
  );
}
