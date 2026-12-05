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
import { useT } from '../i18n/index.ts';
import ImportControl from '../ImportControl';
import { EXPORT_MEDIA_WARNING } from '../lib/export-backup';
import { formatSyncTime } from '../lib/state-cache';
import TranscribeSettings from './TranscribeSettings';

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
}: Props) {
  const t = useT();
  const syncTime = formatSyncTime(lastSyncedAt);
  return (
    <div className="settings-grid">
      <section className="card">
        <div className="card-heading">
          <div>
            <h2>Görünüm</h2>
            <p>Renk paletini ve açık, koyu veya sistem görünümünü seç.</p>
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
            <h2>Faaliyet kategorileri</h2>
            <p>Sayaç ve geçmiş kayıtlarda kullanılan ders dışı faaliyetler.</p>
          </div>
        </div>
        <button className="button secondary" disabled={readOnly || saving} onClick={onEditActivities}>
          <Pencil size={16} />
          Kategorileri düzenle
        </button>
      </section>
      <section className="card settings-data">
        <div className="card-heading">
          <div>
            <h2>Verilerim</h2>
            <p>JSON yedeğini indir veya daha önce indirdiğin Ritim yedeğini geri yükle.</p>
          </div>
        </div>
        <button className="button secondary" disabled={readOnly && !demo} onClick={exportData}>
          <Download size={16} />
          Verilerimi indir
        </button>
        <p className="helper">{EXPORT_MEDIA_WARNING}</p>
        {demo ? (
          <p className="helper">
            Yedekten geri yükleme kişisel hesabında kullanılabilir. Önizlemedeki değişiklikler sayfa
            yenilendiğinde sıfırlanır.
          </p>
        ) : (
          <ImportControl
            data={state}
            revision={revision}
            disabled={readOnly}
            onImported={() => reload(false, true)}
          />
        )}
        <a className="text-button" href="/onizleme" target="_blank" rel="noreferrer">
          Örnek verilerle ön izleme <ArrowUpRight size={16} />
        </a>
      </section>
      <TranscribeSettings demo={demo} />
      <section className="card">
        <div className="card-heading">
          <div>
            <h2>Eşitleme</h2>
            <p>
              {demo
                ? 'Örnek veriler bu sayfanın belleğinde tutulur.'
                : 'Kayıtlar hesabın üzerinden diğer cihazlarınla eşitlenir.'}
            </p>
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
          {!demo && syncTime ? ` · Son senkron: ${syncTime}` : ''}
        </p>
        {!readOnly && syncError && (
          <p className="helper">
            {syncError} Son işlemin sonucunu kontrol edip yeniden deneyebilirsin.
          </p>
        )}
        {!demo && (
          <button
            className="button secondary"
            disabled={saving}
            onClick={() => reload(true, false, true)}
          >
            <RefreshCw size={16} />
            Eşitlemeyi kontrol et
          </button>
        )}
      </section>
      {!demo && (
        <section className="card">
          <h2>Hesap</h2>
          <button className="text-button" disabled={readOnly} onClick={logout}>
            Çıkış yap <ArrowUpRight size={16} />
          </button>
        </section>
      )}
    </div>
  );
}
