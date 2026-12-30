import { useEffect, useRef, useState } from 'react';
import { useT } from '../i18n/index.ts';
import {
  backupLocalAppearance,
  clearAppearanceBackup,
  decideAppearanceSync,
  keepTemplates,
  readAppearanceBackup,
  readAppearanceMarker,
  readLocalAppearance,
  readTemplateBase,
  sameAppearance,
  writeAppearanceMarker,
  writeLocalAppearance,
  writeTemplateBase,
  type AppearanceValues,
} from '../lib/appearance-sync';
import type { TrackerState } from '../lib/model';
import { isBrowserOnline } from '../lib/state-cache';
import type { LatestRef, Notify, SaveState } from './types';

type AppearanceSyncInput = {
  demo: boolean;
  data: TrackerState | null;
  isOffline: boolean;
  latest: LatestRef;
  save: SaveState;
  setToast: Notify;
};

/**
 * v3.1 Paket 6: görünüm tercihlerinin hesapla senkronu — açılışta bir kez karar, sonra yerel değişiklikler
 * 15 sn'de bir hesaba yazılır. Ayarlar kartı için elle gönderme ve yerel yedeği geri yükleme işleyicileri.
 */
export function useAppearanceSync({ demo, data, isOffline, latest, save, setToast }: AppearanceSyncInput) {
  const t = useT();
  const appearanceSync = useRef<{ started: boolean; baseline: AppearanceValues | null; pushing: boolean }>({
    started: false,
    baseline: null,
    pushing: false,
  });
  const [hasAppearanceBackup, setHasAppearanceBackup] = useState(() => readAppearanceBackup() !== null);
  // Görünüm tercihlerini hesaba yazar (sessiz kayıt; meşgulse sonraki denemede tekrar).
  async function pushAppearance(wanted: AppearanceValues) {
    const current = latest.current.data;
    if (!current || demo || appearanceSync.current.pushing) return false;
    appearanceSync.current.pushing = true;
    try {
      // A template another device added since the last sync stays in the account.
      const values = keepTemplates(wanted, current.appearance?.values, readTemplateBase());
      const updatedAt = Date.now();
      const ok = await save({ ...current, appearance: { values, updatedAt } }, '');
      if (ok) {
        if (values !== wanted) writeLocalAppearance(keepTemplates(readLocalAppearance(), values, readTemplateBase()));
        writeAppearanceMarker(updatedAt);
        writeTemplateBase(values);
        appearanceSync.current.baseline = values;
      }
      return ok;
    } finally {
      appearanceSync.current.pushing = false;
    }
  }
  // Açılışta bir kez: hesaptaki kopya bu cihazın son eşitlemesinden yeniyse uygula (yerel yedek alınır ve sayfa
  // bir kez yenilenir; tema/dil/kart tercihleri ilk boyamada okunduğu için), yerelde değişiklik varsa hesaba yaz.
  useEffect(() => {
    // Çevrimdışı önbellekten açılışta karar verilmez: hesaptaki kopya eski olabilir.
    if (demo || !data || isOffline || appearanceSync.current.started) return;
    appearanceSync.current.started = true;
    const local = readLocalAppearance();
    const decision = decideAppearanceSync(data.appearance, local, readAppearanceMarker(), readTemplateBase());
    appearanceSync.current.baseline = local;
    if (decision.kind === 'apply') {
      backupLocalAppearance(local, Date.now());
      writeLocalAppearance(decision.values);
      writeAppearanceMarker(decision.updatedAt);
      if (data.appearance) writeTemplateBase(data.appearance.values);
      appearanceSync.current.baseline = data.appearance?.values ?? decision.values;
      setHasAppearanceBackup(readAppearanceBackup() !== null);
      // Sonsuz yenileme olmasın: aynı uzak sürüm için oturumda en çok bir kez.
      let reloaded = false;
      try {
        reloaded = sessionStorage.getItem('ritim-appearance-reload') === String(decision.updatedAt);
        sessionStorage.setItem('ritim-appearance-reload', String(decision.updatedAt));
      } catch {}
      if (!reloaded) location.reload();
    } else if (decision.kind === 'mark') {
      writeAppearanceMarker(decision.updatedAt);
      if (data.appearance) {
        writeTemplateBase(data.appearance.values);
        appearanceSync.current.baseline = data.appearance.values;
      }
    } else if (decision.kind === 'push') {
      void pushAppearance(decision.values);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, demo, isOffline]);
  // Yerel görünüm değişiklikleri (tema, Tema Stüdyosu, dil, kart anahtarları, Gmail hesabı) 15 sn'de bir kontrol edilir.
  useEffect(() => {
    if (demo) return;
    const id = setInterval(() => {
      const sync = appearanceSync.current;
      if (!sync.started || sync.pushing || !isBrowserOnline()) return;
      const local = readLocalAppearance();
      if (sync.baseline && sameAppearance(local, sync.baseline)) return;
      // Başka cihaz bu oturum sırasında daha yeni bir görünüm yazdıysa ezme: sonraki açılışta o uygulanır.
      const remote = latest.current.data?.appearance;
      if (remote && remote.updatedAt > readAppearanceMarker()) return;
      void pushAppearance(local);
    }, 15_000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [demo]);
  async function forcePushAppearance() {
    const ok = await pushAppearance(readLocalAppearance());
    setToast(ok ? t('appearance.toastPushed') : t('appearance.toastFailed'));
  }
  async function restoreAppearanceBackup() {
    const backup = readAppearanceBackup();
    if (!backup) return;
    // Going back to an older look must not remove templates saved since then.
    const values = keepTemplates(backup.values, readLocalAppearance());
    writeLocalAppearance(values);
    clearAppearanceBackup();
    setHasAppearanceBackup(false);
    if (await pushAppearance(values)) location.reload();
    else setToast(t('appearance.toastFailed'));
  }
  return { hasAppearanceBackup, forcePushAppearance, restoreAppearanceBackup };
}
