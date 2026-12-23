import { Fragment } from 'react';
import { Bell, CloudAlert, CloudCheck, CloudOff, LoaderCircle, Menu, RefreshCw } from 'lucide-react';
import { useT } from '../i18n/index.ts';
import BrandMark from '../components/BrandMark';
import { SECONDARY_TABS, SHORT_NAV_KEYS, type NavItem } from './nav';

/** Full name, plus a short one that CSS swaps in on phones (workspace.css). */
function NavLabel({ item }: { item: NavItem }) {
  const t = useT();
  const shortKey = SHORT_NAV_KEYS[item.id];
  if (!shortKey) return item.label;
  return (
    <>
      <span className="nav-full">{item.label}</span>
      <span className="nav-short">{t(shortKey)}</span>
    </>
  );
}

/** Sol gezinme çubuğu (mobilde alt çubuk + "Diğer"). */
export function TrackerSidebar({
  demo,
  navItems,
  tab,
  timerActive,
  onNavigate,
  onOpenMore,
}: {
  demo: boolean;
  navItems: NavItem[];
  tab: string;
  /** Odak oturumu sürüyorsa "Odaklan" öğesinde canlı nokta görünür. */
  timerActive: boolean;
  onNavigate: (tab: string) => void;
  onOpenMore: () => void;
}) {
  const t = useT();
  // Tabs behind "More" are hidden from the phone bar, so "More" shows that one of them is open.
  const inMore = SECONDARY_TABS.includes(tab);
  return (
    <aside className="sidebar">
      <a
        className="brand"
        href={demo ? '/onizleme' : '/'}
        aria-label={t('shell.homeAria')}
      >
        <BrandMark />
        <span>
          ritim<small>{t('shell.tagline')}</small>
        </span>
      </a>
      <span className="nav-label">{t('nav.groupDaily')}</span>
      <nav aria-label={t('nav.mainMenu')}>
        {navItems.map((n, index) => (
          <Fragment key={n.id}>
            {n.group === 'workshop' && navItems[index - 1]?.group !== 'workshop' && (
              <span className="nav-group-label" aria-hidden="true">
                {t('nav.groupWorkshop')}
              </span>
            )}
            <button
              aria-label={n.label}
              title={n.label}
              aria-current={tab === n.id ? 'page' : undefined}
              className={`nav-item ${tab === n.id ? 'active' : ''} ${SECONDARY_TABS.includes(n.id) ? 'secondary-nav' : ''}`}
              onClick={() => onNavigate(n.id)}
            >
              <n.icon size={19} />
              <span>
                <NavLabel item={n} />
              </span>
              {n.id === 'focus' && timerActive && <i className="live-dot" />}
            </button>
          </Fragment>
        ))}
        <button
          className={`nav-item mobile-more ${inMore ? 'active' : ''}`}
          aria-current={inMore ? 'true' : undefined}
          aria-haspopup="dialog"
          aria-label={t('nav.moreSections')}
          onClick={onOpenMore}
        >
          <Menu size={19} />
          <span>{t('nav.more')}</span>
        </button>
      </nav>
    </aside>
  );
}

/** Üst çubuk: konum, bildirim zili, senkron durumu ve yenile. */
export function TrackerTopbar({
  demo,
  tabLabel,
  showNotifications,
  notifOpen,
  notifCount,
  notifUrgent,
  saving,
  isOffline,
  syncError,
  syncLabel,
  onToggleNotifications,
  onOpenSettings,
  onRefresh,
}: {
  demo: boolean;
  tabLabel: string | undefined;
  showNotifications: boolean;
  notifOpen: boolean;
  notifCount: number;
  notifUrgent: boolean;
  saving: boolean;
  isOffline: boolean;
  syncError: string;
  syncLabel: string;
  onToggleNotifications: () => void;
  onOpenSettings: () => void;
  onRefresh: () => void;
}) {
  const t = useT();
  const syncOk = !saving && !isOffline && !syncError;
  return (
    <header className="topbar">
      <span>
        <span className="topbar-prefix">{t('shell.topbar')} </span>
        <span className="crumb">
          <span className="topbar-prefix">/ </span>
          {tabLabel}
        </span>
      </span>
      <div className="sync">
        {showNotifications && (
          <button
            type="button"
            className="icon-button notif-bell"
            data-testid="notif-bell"
            aria-haspopup="dialog"
            aria-expanded={notifOpen}
            aria-label={
              notifCount
                ? t('notif.bellAria', { count: notifCount })
                : t('notif.bellAriaEmpty')
            }
            title={t('notif.title')}
            onClick={onToggleNotifications}
          >
            <Bell size={17} />
            {notifCount > 0 && (
              <span className="notif-badge" data-urgent={notifUrgent ? '1' : '0'} aria-hidden="true">
                {notifCount > 9 ? '9+' : notifCount}
              </span>
            )}
          </button>
        )}
        <button
          className={`sync-status ${!isOffline && syncError ? 'sync-failed' : ''} ${syncOk ? 'sync-ok' : ''}`}
          onClick={onOpenSettings}
          aria-label={t('sync.ariaSuffix', { label: syncLabel })}
        >
          <span role="status" aria-live="polite">
            {saving ? (
              <LoaderCircle size={15} className="spin" />
            ) : isOffline ? (
              <CloudOff size={15} />
            ) : syncError ? (
              <CloudAlert size={15} />
            ) : (
              <CloudCheck size={15} />
            )}{' '}
            <span className="sync-label">{syncLabel}</span>
          </span>
        </button>
        {!demo && (
          <button
            className="icon-button"
            disabled={saving}
            aria-label={t('shell.refresh')}
            onClick={onRefresh}
          >
            <RefreshCw size={16} />
          </button>
        )}
      </div>
    </header>
  );
}
