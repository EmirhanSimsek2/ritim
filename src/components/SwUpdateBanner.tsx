import { useEffect, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { registerServiceWorker } from '../lib/sw-register';

const COPY = {
  regionLabel: 'Uygulama güncellemesi',
  title: 'Yeni sürüm hazır',
  hint: 'Değişikliklerin hazırsa şimdi yenileyebilirsin.',
  refresh: 'Yenile',
  dismiss: 'Sonra',
  dismissLabel: 'Güncelleme bildirimini kapat',
} as const;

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
      aria-label={COPY.regionLabel}
    >
      <div className="sw-update-text">
        <strong>{COPY.title}</strong>
        <span>{COPY.hint}</span>
      </div>
      <div className="sw-update-actions">
        <button
          type="button"
          className="button primary sw-update-btn"
          onClick={() => applyUpdate()}
        >
          <RefreshCw size={14} aria-hidden="true" />
          {COPY.refresh}
        </button>
        <button
          type="button"
          className="button secondary sw-update-btn"
          onClick={() => setDismissed(true)}
          aria-label={COPY.dismissLabel}
        >
          <X size={14} aria-hidden="true" />
          {COPY.dismiss}
        </button>
      </div>
    </aside>
  );
}
