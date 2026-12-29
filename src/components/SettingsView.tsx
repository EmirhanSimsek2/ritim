import { Suspense, lazy, useEffect, useState } from 'react';
import {
  Pencil,
  Download,
  ArrowUpRight,
  LoaderCircle,
  CloudAlert,
  CloudCheck,
  CloudOff,
  RefreshCw,
} from 'lucide-react';
import type { TrackerState } from '../lib/model';
import ThemeControl from '../theme';
import LanguageControl from './LanguageControl';
import { INTL_LOCALES, LocalText, useLocale, useT } from '../i18n/index.ts';
import ImportControl from '../ImportControl';
import { formatSyncTime } from '../lib/state-cache';
import { usePhoneViewport } from '../lib/device';
import { clearSettingsGroup, peekSettingsGroup, type SettingsGroupId } from '../lib/settings-target';
import TranscribeSettings from './TranscribeSettings';
import SettingsGroup from './SettingsGroup';
import SyncFailures from './SyncFailures';
import ConfigSizeLine from './ConfigSizeLine';
import { BackupStatusLine } from './BackupReminder';
import type { SyncEngine } from '../lib/sync.ts';
import '../settings-phone.css';

// §10 + v3 Faz 3: Nadiren açılan bağlantı kartları ilk açılış paketine girmez.
const DesktopQuickNoteSettings = lazy(() => import('./DesktopQuickNoteSettings'));
const McpSettings = lazy(() => import('./McpSettings'));
const PushSettings = lazy(() => import('./PushSettings'));
const SleepSyncSettings = lazy(() => import('./SleepSyncSettings'));
const CalendarFeedSettings = lazy(() => import('./CalendarFeedSettings'));
const MailSyncSettings = lazy(() => import('./MailSyncSettings'));
const ThemeStudio = lazy(() => import('./ThemeStudio'));

type Props = {
  state: TrackerState;
  revision: number;
  demo: boolean;
  saving: boolean;
  readOnly?: boolean;
  lastSyncedAt?: number | null;
  syncError: string;
  syncLabel: string;
  exportData: () => void | Promise<void>;
  logout: () => void;
  onEditActivities: () => void;
  showHabits?: boolean;
  onToggleShowHabits?: (show: boolean) => void;
  showLowStock?: boolean;
  onToggleShowLowStock?: (show: boolean) => void;
  showNotifications?: boolean;
  onToggleShowNotifications?: (show: boolean) => void;
  /** v3.1 Paket 6: görünüm tercihleri hesapla eşitlenir (önizlemede yok). */
  onPushAppearance?: () => void;
  hasAppearanceBackup?: boolean;
  onRestoreAppearance?: () => void;
  reload: (silent?: boolean, force?: boolean, restart?: boolean) => Promise<boolean>;
  /** §11.1: Çevrimdışı kuyruk motoru (önizlemede yok). */
  sync?: Pick<
    SyncEngine,
    'failures' | 'noteConflicts' | 'retryFailed' | 'discardFailed' | 'resolveConflict' | 'flush' | 'subscribe'
  >;
  /** §11.4: Bu cihazdaki son yedek (önizlemede yok). */
  backup?: { lastAt: number | null; stale: boolean };
};

export default function SettingsView({
  state,
  revision,
  demo,
  saving,
  readOnly = false,
  lastSyncedAt = null,
  syncError,
  syncLabel,
  exportData,
  logout,
  onEditActivities,
  showHabits = false,
  onToggleShowHabits,
  showLowStock = true,
  onToggleShowLowStock,
  showNotifications = true,
  onToggleShowNotifications,
  onPushAppearance,
  hasAppearanceBackup = false,
  onRestoreAppearance,
  reload,
  sync,
  backup,
}: Props) {
  const t = useT();
  const { locale } = useLocale();
  const syncTime = formatSyncTime(lastSyncedAt, Date.now(), INTL_LOCALES[locale]);
  // The layout is fixed while Settings is open: switching it (tablet rotation) would remount the cards and drop typed text.
  const phoneViewport = usePhoneViewport();
  const [phone] = useState(phoneViewport);
  // On wider screens Appearance starts open, or only the group a link asked for (settings-target.ts).
  const [requested] = useState(peekSettingsGroup);
  useEffect(clearSettingsGroup, []);
  const startsOpen = (id: SettingsGroupId) => !phone && (requested ?? 'appearance') === id;
  // A group can hold a single lazy card; without this line it would look empty while loading.
  const cardLoading = (
    <p className="helper" role="status">
      {t('tabLoading.default')}
    </p>
  );

  const appearanceCard = (
    <section className="card">
      {/* No heading: the group button right above has the same title. */}
      <ThemeControl />
      {onToggleShowHabits && (
        <label className="settings-toggle">
          <input
            type="checkbox"
            checked={showHabits}
            onChange={(event) => onToggleShowHabits(event.target.checked)}
          />
          <span>{t('settings.showHabits')}</span>
        </label>
      )}
      {onToggleShowLowStock && (
        <label className="settings-toggle">
          <input
            type="checkbox"
            checked={showLowStock}
            data-testid="settings-toggle-low-stock"
            onChange={(event) => onToggleShowLowStock(event.target.checked)}
          />
          <span>{t('settings.showLowStock')}</span>
        </label>
      )}
      {onToggleShowNotifications && (
        <label className="settings-toggle">
          <input
            type="checkbox"
            checked={showNotifications}
            data-testid="settings-toggle-notifications"
            onChange={(event) => onToggleShowNotifications(event.target.checked)}
          />
          <span>{t('settings.showNotifications')}</span>
        </label>
      )}
      {onPushAppearance && (
        <div className="appearance-sync" data-testid="appearance-sync">
          <p className="helper">{t('appearance.syncHelp')}</p>
          <div className="appearance-sync-actions">
            <button type="button" className="button secondary" disabled={readOnly || saving} onClick={onPushAppearance}>
              {t('appearance.pushNow')}
            </button>
            {hasAppearanceBackup && onRestoreAppearance && (
              <button type="button" className="text-button" disabled={readOnly || saving} onClick={onRestoreAppearance}>
                {t('appearance.restore')}
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
  const languageCard = (
    <section className="card">
      <div className="card-heading">
        <div>
          <h2>{t('language.title')}</h2>
        </div>
      </div>
      <LanguageControl />
    </section>
  );
  const themeStudio = (
    <Suspense fallback={cardLoading}>
      <ThemeStudio />
    </Suspense>
  );
  const activitiesCard = (
    <section className="card">
      <div className="card-heading">
        <div>
          <h2>{t('settings.activities')}</h2>
        </div>
      </div>
      <button className="button secondary" disabled={readOnly || saving} onClick={onEditActivities}>
        <Pencil size={16} />
        {t('settings.editCategories')}
      </button>
    </section>
  );
  const dataCard = (
    <section className="card settings-data">
      <div className="card-heading">
        <div>
          <h2>{t('settings.data')}</h2>
        </div>
      </div>
      <button className="button secondary" disabled={readOnly && !demo} onClick={exportData}>
        <Download size={16} />
        {t('settings.download')}
      </button>
      {backup && <BackupStatusLine lastAt={backup.lastAt} stale={backup.stale} />}
      <p className="helper">{t('settings.exportMediaWarning')}</p>
      <ConfigSizeLine state={state} />
      {demo ? (
        <p className="helper">{t('settings.demoImport')}</p>
      ) : (
        <ImportControl
          data={state}
          revision={revision}
          disabled={readOnly}
          onImported={() => reload(false, true)}
        />
      )}
      {!demo && (
        <a className="text-button" href="/onizleme" target="_blank" rel="noreferrer">
          {t('settings.preview')} <ArrowUpRight size={16} />
        </a>
      )}
    </section>
  );
  const transcribeCard = <TranscribeSettings demo={demo} />;
  const desktopCard = (
    <Suspense fallback={null}>
      <DesktopQuickNoteSettings demo={demo} readOnly={readOnly} />
    </Suspense>
  );
  const mcpCard = (
    <Suspense fallback={null}>
      <McpSettings demo={demo} readOnly={readOnly} />
    </Suspense>
  );
  const pushCard = (
    <Suspense fallback={cardLoading}>
      <PushSettings demo={demo} readOnly={readOnly} />
    </Suspense>
  );
  const sleepCard = (
    <Suspense fallback={null}>
      <SleepSyncSettings demo={demo} readOnly={readOnly} />
    </Suspense>
  );
  const calendarCard = (
    <Suspense fallback={null}>
      <CalendarFeedSettings demo={demo} readOnly={readOnly} />
    </Suspense>
  );
  const mailCard = (
    <Suspense fallback={null}>
      <MailSyncSettings demo={demo} readOnly={readOnly} />
    </Suspense>
  );
  const syncCard = (
    <section className="card">
      <div className="card-heading">
        <div>
          <h2>{t('settings.sync')}</h2>
          <p>{demo ? t('settings.syncDemo') : t('settings.syncAccount')}</p>
        </div>
      </div>
      <p
        className={`settings-sync ${!readOnly && syncError ? 'sync-failed' : ''}`}
        role="status"
        aria-live="polite"
      >
        {saving ? (
          <LoaderCircle size={18} className="spin" />
        ) : readOnly ? (
          <CloudOff size={18} />
        ) : syncError ? (
          <CloudAlert size={18} />
        ) : (
          <CloudCheck size={18} />
        )}{' '}
        {syncLabel}
        {!demo && syncTime ? ` · ${t('settings.lastSync', { time: syncTime })}` : ''}
      </p>
      {!readOnly && syncError && (
        <p className="helper">
          <LocalText text={syncError} /> {t('settings.syncRetry')}
        </p>
      )}
      {!demo && sync && <SyncFailures engine={sync} disabled={readOnly} />}
      {!demo && (
        <button
          className="button secondary"
          disabled={saving}
          onClick={() => reload(true, false, true)}
        >
          <RefreshCw size={16} />
          {t('settings.syncCheck')}
        </button>
      )}
    </section>
  );
  const accountCard = !demo && (
    <section className="card">
      <h2>{t('settings.account')}</h2>
      <button className="text-button" disabled={readOnly} onClick={logout}>
        {t('settings.logout')} <ArrowUpRight size={16} />
      </button>
    </section>
  );

  return (
    <div className={`settings-grid ${phone ? 'settings-phone' : 'settings-wide'}`}>
      {/* The top bar status leads here, so sync errors, conflicts and failed records are never inside a closed group. */}
      {syncCard}
      <SettingsGroup
        id="appearance"
        title={t('settings.appearance')}
        hint={t('settings.groupAppearanceHint')}
        defaultOpen={startsOpen('appearance')}
      >
        {appearanceCard}
        {languageCard}
        <SettingsGroup id="studio" title={t('studio.title')} hint={t('settings.groupStudioHint')}>
          {themeStudio}
        </SettingsGroup>
      </SettingsGroup>
      <SettingsGroup
        id="notifications"
        title={t('settings.groupNotifications')}
        hint={t('settings.groupNotificationsHint')}
        defaultOpen={startsOpen('notifications')}
      >
        {pushCard}
      </SettingsGroup>
      <SettingsGroup
        id="connections"
        title={t('settings.groupConnections')}
        hint={t('settings.groupConnectionsHint')}
        defaultOpen={startsOpen('connections')}
      >
        {transcribeCard}
        {mailCard}
        {calendarCard}
        {sleepCard}
        {mcpCard}
        {desktopCard}
      </SettingsGroup>
      <SettingsGroup
        id="data"
        title={t('settings.groupData')}
        hint={t('settings.groupDataHint')}
        defaultOpen={startsOpen('data')}
      >
        {activitiesCard}
        {dataCard}
        {accountCard}
      </SettingsGroup>
    </div>
  );
}
