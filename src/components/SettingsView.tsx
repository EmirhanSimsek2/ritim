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
import { INTL_LOCALES, useLocale, useT } from '../i18n/index.ts';
import ImportControl from '../ImportControl';
import { formatSyncTime } from '../lib/state-cache';
import TranscribeSettings from './TranscribeSettings';
import SyncFailures from './SyncFailures';
import { BackupStatusLine } from './BackupReminder';
import type { SyncEngine } from '../lib/sync.ts';

// §10: Nadiren açılan masaüstü bağlantı kartı ilk açılış paketine girmez.
const DesktopQuickNoteSettings = lazy(() => import('./DesktopQuickNoteSettings'));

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
  reload: (silent?: boolean, force?: boolean, restart?: boolean) => Promise<boolean>;
  /** §11.1: Çevrimdışı kuyruk motoru (önizlemede yok). */
  sync?: Pick<SyncEngine, 'failures' | 'retryFailed' | 'discardFailed' | 'subscribe'>;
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
            <p>{t('settings.appearanceHelp')}</p>
          </div>
        </div>
        <ThemeControl />
      </section>
      <section className="card">
        <div className="card-heading">
          <div>
            <h2>{t('language.title')}</h2>
            <p>{t('language.help')}</p>
          </div>
        </div>
        <LanguageControl />
      </section>
      <section className="card">
        <div className="card-heading">
          <div>
            <h2>{t('settings.activities')}</h2>
            <p>{t('settings.activitiesHelp')}</p>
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
            <p>{t('settings.dataHelp')}</p>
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
        <a className="text-button" href="/onizleme" target="_blank" rel="noreferrer">
          {t('settings.preview')} <ArrowUpRight size={16} />
        </a>
      </section>
      <TranscribeSettings demo={demo} />
      <Suspense fallback={null}>
        <DesktopQuickNoteSettings demo={demo} readOnly={readOnly} />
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
            {syncError} {t('settings.syncRetry')}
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
