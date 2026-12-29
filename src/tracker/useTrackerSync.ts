import { useCallback, useEffect, useRef, useState } from 'react';
import { readLocale, useT } from '../i18n/index.ts';
import { fetchJson } from '../lib/api';
import { markBackup, readBackupInfo, type BackupInfo } from '../lib/backup-reminder';
import { demoState } from '../lib/demo';
import { collectBackupInventory, collectBackupNotes } from '../lib/export-backup';
import { isTransientFailure, keepShownDataSilently } from '../lib/load-status';
import { countPendingOutbox, deleteLocalDb, isLocalDbMemoryMode, unsealLocalDb } from '../lib/local-db';
import { today, type TrackerState } from '../lib/model';
import { getPatch } from '../lib/patch';
import { clearPendingQuickCapture } from '../lib/quick-capture';
import {
  clearStateCache,
  isBrowserOnline,
  readStateCache,
  writeStateCache,
  type CachedTrackerState,
} from '../lib/state-cache';
import { getSyncEngine } from '../lib/sync';
import type { LatestState } from './types';

type StateResponse = { data: TrackerState; revision: number; error?: string };

/**
 * `?bolum=` parametresine göre önizleme (demo) örnek durumu. The menu changes the address later, so "reset" passes
 * the address the page was opened with.
 */
export function demoStateForLocation(search = location.search) {
  const section = new URLSearchParams(search).get('bolum');
  return demoState(section === 'gun-plani', section === 'hedefler', readLocale());
}

/**
 * Sunucu durumunun tek sahibi: `GET /api/state` yükleme (30 sn yoklama, görünürlük ve online olayları),
 * `PUT /api/state` + revizyon kilidi (409 → yeniden yükle + çakışma mesajı), çevrimdışı salt-okunur önbellek,
 * outbox senkron motoru, dışa aktarma (yedek) ve çıkış.
 *
 * `editing`: modal / kart düzenleme / hızlı yakalama açıkken sessiz yoklama ekrandaki veriyi ezmez.
 */
export function useTrackerSync({ demo, editing: isEditing }: { demo: boolean; editing: boolean }) {
  const t = useT();
  // `load` kararlı kalmalı (dil değişince yeniden yükleme tetiklenmesin); güncel t ref'ten okunur.
  const tRef = useRef(t);
  tRef.current = t;
  const [data, setData] = useState<TrackerState | null>(null),
    [revision, setRevision] = useState(0),
    [loading, setLoading] = useState(true),
    [saving, setSaving] = useState(false),
    [error, setError] = useState(''),
    [toast, setToast] = useState(''),
    [syncError, setSyncError] = useState('');
  const [browserOnline, setBrowserOnline] = useState(isBrowserOnline),
    [fromCache, setFromCache] = useState(false),
    [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null),
    [checkingConnection, setCheckingConnection] = useState(false);
  const isOffline = !demo && (!browserOnline || fromCache);
  // §11.4: son yedek bu cihazda tutulur; önizlemede hatırlatıcı yok (örnek veriler).
  const [backupInfo, setBackupInfo] = useState<BackupInfo | null>(() => (demo ? null : readBackupInfo()));
  // §7.3: Oturum açıkken outbox senkronizasyonu (açılış, online olayı, 30 sn). Önizlemede ağ yok.
  useEffect(() => {
    if (demo) return;
    unsealLocalDb(); // Aynı sekmede çıkış → yeniden giriş: yerel veritabanı yeniden yazılabilir.
    const engine = getSyncEngine();
    engine.start();
    return () => engine.stop();
  }, [demo]);
  // The browser may have replaced or dropped the push subscription while the app was closed.
  useEffect(() => {
    if (demo || !('Notification' in window) || Notification.permission !== 'granted') return;
    void import('../lib/push-subscription.ts').then((m) => m.renewPushSubscription()).catch(() => {});
  }, [demo]);
  const busy = useRef(false),
    editing = useRef(false),
    loadingInFlight = useRef(false),
    loadAbort = useRef<AbortController | null>(null),
    inFlightSeq = useRef(0),
    stateSeq = useRef(0),
    latest = useRef<LatestState>({ data, revision }),
    /** Newest revision this page received from (or saved to) the server; null while only the offline copy is shown. */
    serverRevision = useRef<number | null>(null);
  latest.current = { data, revision };
  editing.current = isEditing;
  const cancelInFlightLoad = useCallback(() => {
    inFlightSeq.current++;
    loadingInFlight.current = false;
    const controller = loadAbort.current;
    loadAbort.current = null;
    controller?.abort();
  }, []);
  const load = useCallback(
    async (silent = false, force = false, restart = false) => {
      if (demo) {
        setData((current) => current ?? demoStateForLocation());
        setLoading(false);
        return true;
      }
      if (!isBrowserOnline() && !restart && latest.current.data) return false;
      if (
        (busy.current && !force) ||
        (silent && editing.current && !force) ||
        (loadingInFlight.current && !force && !restart)
      )
        return false;
      if (loadingInFlight.current) cancelInFlightLoad();
      loadingInFlight.current = true;
      const controller = new AbortController();
      loadAbort.current = controller;
      const loadId = ++inFlightSeq.current,
        seq = ++stateSeq.current;
      if (!silent) setLoading(true);
      setCheckingConnection(true);
      let httpStatus: number | undefined;
      // Yerel önbellekteki son durumu salt-okunur olarak gösterir (çevrimdışı ya da sunucuya ulaşılamıyor).
      const showCached = (cached: CachedTrackerState) => {
        setData(cached.data);
        setRevision(cached.revision);
        latest.current = { data: cached.data, revision: cached.revision };
        setLastSyncedAt(cached.syncedAt);
        setFromCache(true);
        setError('');
        setSyncError('');
      };
      try {
        if (!isBrowserOnline() && !restart) {
          if (latest.current.data) return false;
          const cached = await readStateCache();
          if (seq !== stateSeq.current) return false;
          if (cached) {
            showCached(cached);
            return true;
          }
          setSyncError(tRef.current('sync.offline'));
          setError(tRef.current('shell.offlineNoCache'));
          return false;
        }
        // The server answers `unchanged` when this page already shows the newest revision it loaded itself.
        const known = force || restart ? null : serverRevision.current;
        const { response: r, data: p } = await fetchJson<StateResponse & { unchanged?: boolean }>(
          known !== null && known === latest.current.revision ? `/api/state?revision=${known}` : '/api/state',
          { cache: 'no-store', signal: controller.signal },
          tRef.current('shell.recordsLoadFail'),
          15000,
        );
        httpStatus = r.status;
        if (r.status === 401) {
          void clearStateCache();
          window.dispatchEvent(new Event('ritim-session-expired'));
        }
        if (!r.ok) throw Error(p.error);
        const unchanged = p.unchanged === true && known !== null && p.revision === known;
        if ((!p.data && !unchanged) || !Number.isSafeInteger(p.revision))
          throw Error(tRef.current('shell.invalidResponse'));
        if (
          seq !== stateSeq.current ||
          (!force && (busy.current || (silent && editing.current)))
        )
          return false;
        const syncedAt = Date.now();
        if (!unchanged) {
          setData(p.data);
          setRevision(p.revision);
          latest.current = { data: p.data, revision: p.revision };
          serverRevision.current = p.revision;
        }
        setLastSyncedAt(syncedAt);
        setFromCache(false);
        setBrowserOnline(true);
        setError('');
        setSyncError('');
        void writeStateCache(latest.current.data!, p.revision, syncedAt);
        return true;
      } catch (e) {
        const message =
          e instanceof Error ? e.message : tRef.current('shell.recordsLoadFail');
        if (seq === stateSeq.current) {
          const failure = { online: isBrowserOnline(), httpStatus };
          const offlineOrTransient = isTransientFailure(failure);
          if (offlineOrTransient && !latest.current.data) {
            const cached = await readStateCache();
            if (seq !== stateSeq.current) return false;
            if (cached) {
              showCached(cached);
              return true;
            }
          }
          if (
            offlineOrTransient &&
            latest.current.data &&
            keepShownDataSilently(failure)
          ) {
            setFromCache(true);
            setSyncError('');
            setError('');
            return false;
          }
          setSyncError(message);
          if (force || !(silent && editing.current)) setError(message);
        }
        return false;
      } finally {
        if (loadId === inFlightSeq.current) {
          loadingInFlight.current = false;
          loadAbort.current = null;
          setLoading(false);
          setCheckingConnection(false);
        }
      }
    },
    [demo, cancelInFlightLoad],
  );
  useEffect(() => {
    load();
    const poll = setInterval(() => {
      if (document.visibilityState === 'visible') load(true);
    }, 30000);
    const visible = () => {
      if (document.visibilityState === 'visible') load(true);
    };
    document.addEventListener('visibilitychange', visible);
    const onOffline = () => {
      if (demo) return;
      setBrowserOnline(false);
      setError('');
    };
    const onOnline = () => {
      if (demo) return;
      setBrowserOnline(true);
      void load(true);
    };
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      clearInterval(poll);
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
      cancelInFlightLoad();
    };
  }, [demo, load, cancelInFlightLoad]);
  useEffect(() => {
    if (!toast) return;
    const timeoutId = setTimeout(() => setToast(''), 4000);
    return () => clearTimeout(timeoutId);
  }, [toast]);
  async function save(next: TrackerState, message = t('save.default')) {
    if (demo) {
      const nextRevision = latest.current.revision + 1;
      setData(next);
      setRevision(nextRevision);
      latest.current = { data: next, revision: nextRevision };
      setError('');
      setToast(t('demo.prefix', { message }));
      return true;
    }
    if (busy.current) {
      setToast(t('save.busy'));
      return false;
    }
    busy.current = true;
    stateSeq.current++;
    cancelInFlightLoad();
    setSaving(true);
    setError('');
    try {
      const { response: r, data: p } = await fetchJson<{ revision: number }>('/api/state', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          patch: getPatch(latest.current.data!, next),
          revision: latest.current.revision,
        }),
      }, t('trk.saveFailed'));
      if (r.status === 401) {
        void clearStateCache();
        window.dispatchEvent(new Event('ritim-session-expired'));
      }
      if (r.status === 409) {
        const refreshed = await load(true, true);
        if (refreshed) {
          setError(
            `${p.error || t('trk.conflictDefault')} ${t('trk.conflictSuffix')}`,
          );
        }
        return false;
      }
      if (!r.ok) throw Error(p.error);
      if (!Number.isSafeInteger(p.revision))
        throw Error(t('trk.saveUnverified'));
      setData(next);
      setRevision(p.revision);
      latest.current = { data: next, revision: p.revision };
      serverRevision.current = p.revision;
      const syncedAt = Date.now();
      setLastSyncedAt(syncedAt);
      void writeStateCache(next, p.revision, syncedAt);
      setSyncError('');
      setToast(message);
      return true;
    } catch (e) {
      const message = e instanceof Error ? e.message : t('trk.saveFailed');
      setError(message);
      setSyncError(message);
      return false;
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }
  /** Önizleme sıfırlama: durumu ve revizyonu yerinde değiştirir (ağ çağrısı yok). */
  function replaceState(next: TrackerState, nextRevision: number) {
    setData(next);
    setRevision(nextRevision);
    latest.current = { data: next, revision: nextRevision };
  }
  async function logout() {
    if (demo) {
      location.assign('/');
      return;
    }
    // In memory mode the jobs already on disk cannot be counted: ask before deleting them.
    if ((await countPendingOutbox()) > 0 || isLocalDbMemoryMode()) {
      if (!confirm(t('trk.logoutConfirm'))) {
        return;
      }
    }
    try {
      // Çıkışta bu cihazdaki Web Push aboneliğini sunucudan ve tarayıcıdan temizle.
      if ('serviceWorker' in navigator && 'PushManager' in window) {
        try {
          const reg = await navigator.serviceWorker.getRegistration();
          const sub = await reg?.pushManager?.getSubscription();
          if (sub) {
            const endpoint = sub.endpoint;
            await sub.unsubscribe().catch(() => {});
            await fetch('/api/push/unsubscribe', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ endpoint }),
            }).catch(() => {});
          }
          localStorage.removeItem('ritim-push-device'); // push-subscription.ts marker: do not subscribe again
        } catch {
          // Abonelik iptali çıkışı engellememeli
        }
      }
      const r = await fetch('/api/logout', { method: 'POST' });
      if (!r.ok) throw Error();
      getSyncEngine().stop();
      clearPendingQuickCapture();
      await deleteLocalDb();
      window.dispatchEvent(new Event('ritim-session-expired'));
    } catch {
      setError(t('trk.logoutFailed'));
    }
  }
  async function exportData() {
    if (!data) return;
    // Önizlemede ağ çağrısı yok; notlar canlı hesaptan, sahneleriyle birlikte eklenir (§3.1).
    let notes: Awaited<ReturnType<typeof collectBackupNotes>> = [];
    let inventory: Awaited<ReturnType<typeof collectBackupInventory>> = [];
    if (!demo) {
      try {
        notes = await collectBackupNotes();
        inventory = await collectBackupInventory();
      } catch {
        setError(t('trk.exportExtrasFailed'));
        return;
      }
    }
    const url = URL.createObjectURL(
      new Blob(
        [
          JSON.stringify(
            { exportedAt: new Date().toISOString(), revision, data, notes, inventory },
            null,
            2,
          ),
        ],
        { type: 'application/json' },
      ),
    );
    const a = document.createElement('a');
    a.href = url;
    a.download = `ritim-yedek-${today()}.json`;
    a.click();
    if (!demo) setBackupInfo(markBackup());
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return {
    data,
    revision,
    loading,
    saving,
    error,
    setError,
    toast,
    setToast,
    syncError,
    browserOnline,
    isOffline,
    lastSyncedAt,
    checkingConnection,
    backupInfo,
    setBackupInfo,
    busy,
    latest,
    load,
    save,
    replaceState,
    logout,
    exportData,
  };
}
