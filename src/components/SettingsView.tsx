import { Suspense, lazy } from 'react';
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
import TranscribeSettings from './TranscribeSettings';
import SyncFailures from './SyncFailures';
import { BackupStatusLine } from './BackupReminder';
import type { SyncEngine } from '../lib/sync.ts';

// §10 + v3 Faz 3: Nadiren açılan bağlantı kartları ilk açılış paketine girmez.
const DesktopQuickNoteSettings = lazy(() => import('./DesktopQuickNoteSettings'));
const McpSettings = lazy(() => import('./McpSettings'));
const PushSettings = lazy(() => import('./PushSettings'));
const SleepSyncSettings = lazy(() => import('./SleepSyncSettings'));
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
  return (
    <div className="settings-grid">
      <section className="card">
        <div className="card-heading">
          <div>
            <h2>{t('settings.appearance')}</h2>
          </div>
        </div>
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
      <section className="card">
        <div className="card-heading">
          <div>
            <h2>{t('language.title')}</h2>
          </div>
        </div>
        <LanguageControl />
      </section>
      <Suspense fallback={null}>
        <ThemeStudio />
      </Suspense>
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
      <TranscribeSettings demo={demo} />
      <Suspense fallback={null}>
        <DesktopQuickNoteSettings demo={demo} readOnly={readOnly} />
      </Suspense>
      <Suspense fallback={null}>
        <McpSettings demo={demo} readOnly={readOnly} />
      </Suspense>
      <Suspense fallback={null}>
        <PushSettings demo={demo} readOnly={readOnly} />
      </Suspense>
      <Suspense fallback={null}>
        <SleepSyncSettings demo={demo} readOnly={readOnly} />
      </Suspense>
      <Suspense fallback={null}>
        <MailSyncSettings demo={demo} readOnly={readOnly} />
      </Suspense>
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
      {!demo && (
        <section className="card">
          <h2>{t('settings.account')}</h2>
          <button className="text-button" disabled={readOnly} onClick={logout}>
            {t('settings.logout')} <ArrowUpRight size={16} />
          </button>
        </section>
      )}
    </div>
  );
}
