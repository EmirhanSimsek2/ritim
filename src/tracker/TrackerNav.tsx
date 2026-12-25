import { Fragment } from 'react';
import { Bell, CloudAlert, CloudCheck, CloudOff, LoaderCircle, Menu, RefreshCw } from 'lucide-react';
import { useT } from '../i18n/index.ts';
import BrandMark from '../components/BrandMark';
import { isSchoolTab, type NavItem } from './nav';

/** Sol gezinme çubuğu (mobilde alt çubuk + "Diğer"). */
export function TrackerSidebar({
  demo,
  navItems,
  mainTabs,
  tab,
  timerActive,
  onNavigate,
  onOpenMore,
}: {
  demo: boolean;
  navItems: NavItem[];
  /** Tabs shown directly in the bottom bar and the floating menu; the rest sit under "More". */
  mainTabs: readonly string[];
  tab: string;
  /** Odak oturumu sürüyorsa "Odaklan" öğesinde canlı nokta görünür. */
  timerActive: boolean;
  onNavigate: (tab: string) => void;
  onOpenMore: () => void;
}) {
  const t = useT();
  const isActive = (id: string) => tab === id || (id === 'courses' && isSchoolTab(tab));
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
              aria-current={isActive(n.id) ? 'page' : undefined}
              className={`nav-item ${isActive(n.id) ? 'active' : ''} ${mainTabs.includes(n.id) ? '' : 'secondary-nav'} ${n.id === 'courses' ? 'wide-nav' : ''}`}
              onClick={() => onNavigate(n.id)}
            >
              <n.icon size={19} />
              <span>{n.shortLabel ?? n.label}</span>
              {n.id === 'focus' && timerActive && <i className="live-dot" />}
            </button>
          </Fragment>
        ))}
        <button
          className="nav-item mobile-more"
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
  return (
    <header className="topbar">
      <span>
        {t('shell.topbar')}{' '}
        <span className="crumb">
          / {tabLabel}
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
          className={`sync-status ${!isOffline && syncError ? 'sync-failed' : ''}`}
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
            {syncLabel}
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
