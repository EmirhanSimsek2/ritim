// Durum yükleme (GET /api/state) sonrası kararlar: saf fonksiyonlar, Tracker'dan ayrı test edilir.
import type { MessageKey } from '../i18n/index.ts';

export type LoadFailure = {
  /** Tarayıcı çevrimiçi mi (navigator.onLine). */
  online: boolean;
  /** Sunucudan yanıt geldiyse HTTP durumu; ağ hatası / zaman aşımında undefined. */
  httpStatus: number | undefined;
};

/** Geçici hata: çevrimdışı, ağ hatası, 408/429 ya da 5xx. Bu durumda yerel önbellek kullanılabilir. */
export function isTransientFailure({ online, httpStatus }: LoadFailure): boolean {
  return (
    !online ||
    httpStatus === undefined ||
    httpStatus === 408 ||
    httpStatus === 429 ||
    httpStatus >= 500
  );
}

/**
 * Ekranda zaten veri varken sessizce önbellek moduna geçilir mi? Yalnızca bağlantı tamamen yoksa
 * (çevrimdışı ya da yanıt hiç gelmedi); sunucu hata yanıtı döndürdüyse hata gösterilir.
 */
export function keepShownDataSilently({ online, httpStatus }: LoadFailure): boolean {
  return !online || httpStatus === undefined;
}

export type SyncStatusInput = {
  demo: boolean;
  /** Salt-okunur önbellek modunda mı (çevrimdışı ya da sunucuya ulaşılamıyor). */
  isOffline: boolean;
  browserOnline: boolean;
  saving: boolean;
  syncError: string;
};

/** Üst çubuktaki eşitleme etiketi. Tarayıcı çevrimiçiyken önbellekteysek sorun sunucudadır. */
export function syncStatusKey({ demo, isOffline, browserOnline, saving, syncError }: SyncStatusInput): MessageKey {
  if (demo) return 'sync.demo';
  if (isOffline) return browserOnline ? 'sync.serverUnreachable' : 'sync.offline';
  if (saving) return 'sync.saving';
  return syncError ? 'sync.error' : 'sync.ok';
}
