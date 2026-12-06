import { CloudOff, RefreshCw } from 'lucide-react';
import { formatSyncTime } from '../lib/state-cache';
import { INTL_LOCALES, useLocale, useT } from '../i18n/index.ts';
import '../offline-banner.css';

type Props = {
  syncedAt: number | null;
  checking?: boolean;
  onRetry?: () => void;
  /** Tarayıcı çevrimiçi ama sunucu yanıt vermiyor (5xx / zaman aşımı): "Çevrimdışı" yerine bunu söyler. */
  serverDown?: boolean;
};

export default function OfflineBanner({ syncedAt, checking = false, onRetry, serverDown = false }: Props) {
  const t = useT();
  const { locale } = useLocale();
  const time = formatSyncTime(syncedAt, Date.now(), INTL_LOCALES[locale]);
  const title = serverDown
    ? time
      ? t('offline.serverDownSince', { time })
      : t('offline.serverDownReadOnly')
    : time
      ? t('offline.titleSince', { time })
      : t('offline.titleReadOnly');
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
        <p>{t('offline.readOnlyHint')}</p>
      </div>
      {onRetry && (
        <button
          type="button"
          className="button secondary offline-banner-retry"
          disabled={checking}
          onClick={onRetry}
        >
          <RefreshCw size={15} className={checking ? 'spin' : undefined} aria-hidden="true" />
          {checking ? t('offline.retrying') : t('offline.retry')}
        </button>
      )}
    </section>
  );
}
