import { useRef, useState } from 'react';
import { BellOff, CheckCheck, ChevronDown, X } from 'lucide-react';
import { useT } from '../i18n/index.ts';
import type { MessageKey } from '../i18n/index.ts';
import {
  NOTIFICATION_CATEGORIES,
  type AppNotification,
  type CategoryPrefs,
  type NotificationAction,
  type NotificationCategory,
} from '../lib/notifications.ts';
import { useDialogTrap } from './useDialogTrap';
import '../notifications.css';

type Props = {
  notifications: AppNotification[];
  categories: CategoryPrefs;
  onToggleCategory: (category: NotificationCategory, enabled: boolean) => void;
  onAction: (action: NotificationAction) => void;
  onDismiss: (id: string) => void;
  onDismissAll: () => void;
  onHideSection: () => void;
  onClose: () => void;
};

const CATEGORY_KEYS: Record<NotificationCategory, MessageKey> = {
  mail: 'notif.cat.mail',
  exams: 'notif.cat.exams',
  reading: 'notif.cat.reading',
  backup: 'notif.cat.backup',
  sync: 'notif.cat.sync',
  workshop: 'notif.cat.workshop',
};

/** v3.1 Paket 2: açılır Bildirim Merkezi paneli (tembel yüklenir; zil düğmesi Tracker'da). */
export default function NotificationCenter({
  notifications,
  categories,
  onToggleCategory,
  onAction,
  onDismiss,
  onDismissAll,
  onHideSection,
  onClose,
}: Props) {
  const t = useT();
  const dialogRef = useRef<HTMLDivElement>(null);
  const [showCategories, setShowCategories] = useState(false);
  useDialogTrap({ active: true, dialogRef, onClose });

  return (
    <div className="notif-layer" onClick={onClose}>
      <div
        ref={dialogRef}
        className="notif-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="notif-title"
        data-testid="notification-center"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="notif-head">
          <h2 id="notif-title">{t('notif.title')}</h2>
          <button type="button" className="icon-button" aria-label={t('notif.close')} title={t('notif.close')} onClick={onClose}>
            <X size={17} />
          </button>
        </header>
        <div className="notif-toolbar">
          <button
            type="button"
            className="text-button"
            disabled={notifications.length === 0}
            onClick={onDismissAll}
            data-testid="notif-mark-all"
          >
            <CheckCheck size={15} /> {t('notif.markAllRead')}
          </button>
          <button type="button" className="text-button notif-hide" onClick={onHideSection} data-testid="notif-hide-section">
            <BellOff size={15} /> {t('notif.hideSection')}
          </button>
        </div>

        {notifications.length === 0 ? (
          <p className="notif-empty">{t('notif.empty')}</p>
        ) : (
          <ul className="notif-list">
            {notifications.map((n) => (
              <li key={n.id} className="notif-item" data-level={n.level} data-notif-id={n.id}>
                <span className="notif-dot" aria-hidden="true" />
                <div className="notif-body">
                  <strong>{t(n.title.key, n.title.params)}</strong>
                  {n.detail && <small>{n.detail}</small>}
                  {n.actions.length > 0 && (
                    <div className="notif-actions">
                      {n.actions.map((a) => (
                        <button key={a.label} type="button" className="text-button" onClick={() => onAction(a.action)}>
                          {t(a.label)}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  className="icon-button notif-dismiss"
                  aria-label={t('notif.dismiss')}
                  title={t('notif.dismiss')}
                  onClick={() => onDismiss(n.id)}
                >
                  <X size={15} />
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="notif-categories">
          <button
            type="button"
            className="text-button"
            aria-expanded={showCategories}
            aria-controls="notif-category-list"
            onClick={() => setShowCategories((v) => !v)}
          >
            {t('notif.categories')} <ChevronDown size={14} className={showCategories ? 'notif-chevron open' : 'notif-chevron'} />
          </button>
          {showCategories && (
            <div id="notif-category-list" className="notif-category-list">
              {NOTIFICATION_CATEGORIES.map((c) => (
                <label key={c} className="settings-toggle">
                  <input
                    type="checkbox"
                    checked={categories[c]}
                    data-notif-category={c}
                    onChange={(event) => onToggleCategory(c, event.target.checked)}
                  />
                  <span>{t(CATEGORY_KEYS[c])}</span>
                </label>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
