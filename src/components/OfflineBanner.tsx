import { CloudOff, RefreshCw } from 'lucide-react';
import { formatOfflineBannerTitle } from '../lib/state-cache';
import '../offline-banner.css';

const TEXT = {
  readOnlyHint: 'Mevcut sekmeler yalnızca okunur. Notlar ve Envanter çevrimdışı düzenlenebilir.',
  retry: 'Yeniden dene',
  retrying: 'Kontrol ediliyor…',
};

type Props = {
  syncedAt: number | null;
  checking?: boolean;
  onRetry?: () => void;
};

export default function OfflineBanner({ syncedAt, checking = false, onRetry }: Props) {
  const title = formatOfflineBannerTitle(syncedAt);
  return (
    <section
      className="offline-banner"
      data-testid="offline-banner"
      role="status"
      aria-live="polite"
    >
      <span className="offline-banner-icon" aria-hidden="true">
        <CloudOff size={18} />
      </span>
      <div className="offline-banner-body">
        <strong>{title}</strong>
        <p>{TEXT.readOnlyHint}</p>
      </div>
      {onRetry && (
        <button
          type="button"
          className="button secondary offline-banner-retry"
          disabled={checking}
          onClick={onRetry}
        >
          <RefreshCw size={15} className={checking ? 'spin' : undefined} aria-hidden="true" />
          {checking ? TEXT.retrying : TEXT.retry}
        </button>
      )}
    </section>
  );
}
