import { useRef, type ReactNode } from 'react';
import {
  Bell, CloudAlert, CloudCheck, CloudOff, GraduationCap, ListChecks, LoaderCircle, Menu, RefreshCw, Search,
} from 'lucide-react';
import { useT } from '../i18n/index.ts';
import BrandMark from '../components/BrandMark';
import { SCHOOL_TABS, SECONDARY_TABS, SHORT_NAV_KEYS, type NavItem } from './nav';
import { SCHOOL_PLACES, type SchoolPlace } from './school-place';
import { useNavFit } from './useNavFit';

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

/**
 * Main navigation: a row at the top from 721px, the bottom bar with "More" on phones (glass.css). The top row also
 * holds the bell / search / sync buttons (`children`), so the two can never overlap.
 */
export function TrackerSidebar({
  demo,
  navItems,
  tab,
  timerActive,
  onNavigate,
  onOpenSchool,
  onOpenMore,
  children,
}: {
  demo: boolean;
  navItems: NavItem[];
  tab: string;
  /** Odak oturumu sürüyorsa "Odaklan" öğesinde canlı nokta görünür. */
  timerActive: boolean;
  onNavigate: (tab: string) => void;
  /** "Okul": reopens the school page used last. */
  onOpenSchool?: () => void;
  /** `hidden`: tabs without a visible name in the top menu; null for the phone list. */
  onOpenMore: (hidden: string[] | null) => void;
  children?: ReactNode;
}) {
  const t = useT();
  const barRef = useRef<HTMLElement | null>(null);
  const inSchool = SCHOOL_TABS.includes(tab);
  const active = inSchool ? 'school' : tab;
  // `children` is part of the key: the buttons beside the menu appear when the window crosses 721px.
  const fit = useNavFit(barRef, active, `${navItems.map((n) => n.label).join('|')}|${Boolean(children)}`);
  const hidden = fit?.hidden ?? [];
  const hiddenTabs = hidden.flatMap((id) => (id === 'school' ? SCHOOL_TABS : [id]));
  // "More" shows that one of the tabs behind it is open.
  const inMore = fit ? hiddenTabs.includes(tab) : SECONDARY_TABS.includes(tab);
  const itemClass = (id: string, isActive: boolean) =>
    `nav-item ${isActive ? 'active' : ''} ${SECONDARY_TABS.includes(id) || id === 'school' ? 'secondary-nav' : ''} ${
      SCHOOL_TABS.includes(id) ? 'school-part' : ''
    } ${hidden.includes(id) ? 'nav-hidden' : ''}`;
  return (
    <aside className="sidebar" ref={barRef}>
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
      <nav aria-label={t('nav.mainMenu')} className={fit?.icons ? 'nav-icons' : undefined}>
        {navItems.flatMap((n) => {
          const button = (
            <button
              key={n.id}
              data-nav={SCHOOL_TABS.includes(n.id) ? undefined : n.id}
              aria-label={n.label}
              title={n.label}
              aria-current={tab === n.id ? 'page' : undefined}
              className={itemClass(n.id, tab === n.id)}
              onClick={() => onNavigate(n.id)}
            >
              <n.icon size={19} />
              <span>
                <NavLabel item={n} />
              </span>
              {n.id === 'focus' && timerActive && <i className="live-dot" />}
            </button>
          );
          if (n.id !== SCHOOL_TABS[0]) return [button];
          return [
            <button
              key="school"
              data-nav="school"
              aria-current={inSchool ? 'page' : undefined}
              className={itemClass('school', inSchool)}
              onClick={onOpenSchool}
            >
              <GraduationCap size={19} />
              <span>{t('nav.school')}</span>
            </button>,
            button,
          ];
        })}
        <button
          className={`nav-item mobile-more ${inMore ? 'active' : ''} ${hidden.length > 0 ? 'nav-more-on' : ''}`}
          aria-current={inMore ? 'true' : undefined}
          aria-haspopup="dialog"
          aria-label={t('nav.moreSections')}
          onClick={() => onOpenMore(fit ? hiddenTabs : null)}
        >
          <Menu size={19} />
          <span>{t('nav.more')}</span>
        </button>
      </nav>
      {children}
    </aside>
  );
}

type SyncPillProps = {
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
};

/** Bell and sync status, in the top menu row or in the phone top bar. */
export function SyncPill({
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
  onOpenSearch,
  after,
}: SyncPillProps & {
  /** Top menu only: opens the command palette. */
  onOpenSearch?: () => void;
  after?: ReactNode;
}) {
  const t = useT();
  const syncOk = !saving && !isOffline && !syncError;
  return (
    <div className="sync">
      {onOpenSearch && (
        <button
          type="button"
          className="icon-button"
          aria-haspopup="dialog"
          aria-keyshortcuts="Control+K"
          aria-label={t('cmd.searchLabel')}
          title={`${t('cmd.searchLabel')} · Ctrl K`}
          onClick={onOpenSearch}
        >
          <Search size={17} />
        </button>
      )}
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
      {after}
    </div>
  );
}

/** Phones: the open tab's name, bell, sync status and refresh above the page. */
export function TrackerTopbar({
  demo,
  tabLabel,
  onRefresh,
  ...pill
}: SyncPillProps & {
  demo: boolean;
  tabLabel: string | undefined;
  onRefresh: () => void;
}) {
  const t = useT();
  return (
    <header className="topbar">
      <span>
        <span className="topbar-prefix">{t('shell.topbar')} </span>
        <span className="crumb">
          <span className="topbar-prefix">/ </span>
          {tabLabel}
        </span>
      </span>
      <SyncPill
        {...pill}
        after={
          !demo && (
            <button
              className="icon-button"
              disabled={pill.saving}
              aria-label={t('shell.refresh')}
              onClick={onRefresh}
            >
              <RefreshCw size={16} />
            </button>
          )
        }
      />
    </header>
  );
}

/**
 * Switches between the school pages; the syllabus is a section of the grades tab. Phones open it with the
 * switch inside that tab, so their row keeps three buttons.
 */
export function SchoolHub({
  place,
  navItems,
  phone = false,
  onOpen,
}: {
  place: string;
  navItems: NavItem[];
  phone?: boolean;
  onOpen: (place: SchoolPlace) => void;
}) {
  const t = useT();
  const current = phone && place === 'syllabus' ? 'grades' : place;
  return (
    <nav className="school-hub-nav" aria-label={t('nav.schoolHubAria')} data-testid="school-hub-nav">
      {SCHOOL_PLACES.filter((id) => !phone || id !== 'syllabus').map((id) => {
        const item = navItems.find((n) => n.id === id);
        const Icon = item?.icon ?? ListChecks;
        return (
          <button
            key={id}
            type="button"
            aria-current={current === id ? 'page' : undefined}
            className={current === id ? 'active' : undefined}
            onClick={() => onOpen(id)}
          >
            <Icon size={15} aria-hidden="true" />
            <span>{item?.label ?? t('nav.syllabus')}</span>
          </button>
        );
      })}
    </nav>
  );
}
