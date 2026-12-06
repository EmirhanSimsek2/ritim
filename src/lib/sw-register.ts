// §7.1: Service Worker kaydı ve kullanıcı onaylı "Yeni sürüm hazır" akışı.
// Zorla skipWaiting() yapılmaz; açık düzenlemenin kaybolmaması için yalnızca kullanıcı
// "Yenile" dediğinde SKIP_WAITING gönderilir ve yeni denetleyici aktif olunca sayfa yenilenir.

export interface SwWorkerLike {
  state?: string;
  postMessage(message: unknown): void;
  addEventListener?(type: string, listener: () => void): void;
  removeEventListener?(type: string, listener: () => void): void;
}

export interface SwRegistrationLike {
  waiting?: SwWorkerLike | null;
  installing?: SwWorkerLike | null;
  update?(): Promise<unknown>;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener?(type: string, listener: () => void): void;
}

export interface SwContainerLike {
  controller?: SwWorkerLike | null;
  register(
    scriptURL: string,
    options?: { scope?: string; updateViaCache?: 'imports' | 'all' | 'none' },
  ): Promise<SwRegistrationLike>;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener?(type: string, listener: () => void): void;
}

export interface SwEnvironment {
  isProd: boolean;
  protocol: string;
  hostname: string;
  serviceWorker: SwContainerLike | null;
  doc?: {
    visibilityState?: string;
    addEventListener(type: string, listener: () => void): void;
    removeEventListener(type: string, listener: () => void): void;
  } | null;
  reload?: () => void;
}

export interface RegisterServiceWorkerOptions {
  isProd: boolean;
  onUpdateReady: (applyUpdate: () => void) => void;
  swUrl?: string;
  env?: Partial<SwEnvironment>;
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

export function isLocalhost(hostname: string): boolean {
  return LOCAL_HOSTS.has(hostname.toLowerCase());
}

function resolveEnv(
  isProd: boolean,
  overrides?: Partial<SwEnvironment>,
): SwEnvironment {
  const loc =
    typeof globalThis.location !== 'undefined' ? globalThis.location : undefined;
  const nav =
    typeof globalThis.navigator !== 'undefined'
      ? (globalThis.navigator as unknown as { serviceWorker?: SwContainerLike })
      : undefined;
  const doc =
    typeof globalThis.document !== 'undefined' ? globalThis.document : null;

  return {
    isProd: overrides?.isProd ?? isProd,
    protocol: overrides?.protocol ?? loc?.protocol ?? '',
    hostname: overrides?.hostname ?? loc?.hostname ?? '',
    serviceWorker:
      overrides && 'serviceWorker' in overrides
        ? (overrides.serviceWorker ?? null)
        : nav?.serviceWorker && typeof nav.serviceWorker.register === 'function'
          ? nav.serviceWorker
          : null,
    doc: overrides && 'doc' in overrides ? (overrides.doc ?? null) : doc,
    reload:
      overrides?.reload ??
      (() => {
        if (typeof globalThis.location?.reload === 'function') {
          globalThis.location.reload();
        }
      }),
  };
}

/**
 * Kayıt yalnızca üretim derlemesinde ve `https:` veya `localhost` üzerinde yapılır (§7.1).
 */
export function canRegisterServiceWorker(
  env: Pick<SwEnvironment, 'isProd' | 'protocol' | 'hostname' | 'serviceWorker'>,
): boolean {
  if (!env.isProd || !env.serviceWorker) return false;
  return env.protocol === 'https:' || isLocalhost(env.hostname);
}

/**
 * Service Worker'ı kaydeder ve yeni sürüm beklemeye geçtiğinde `onUpdateReady(applyUpdate)`
 * geri çağırımını tetikler. Temizleme fonksiyonu döner.
 */
export function registerServiceWorker(
  options: RegisterServiceWorkerOptions,
): () => void {
  const env = resolveEnv(options.isProd, options.env);
  if (!canRegisterServiceWorker(env) || !env.serviceWorker) {
    return () => {};
  }

  const sw = env.serviceWorker;
  const swUrl = options.swUrl ?? '/sw.js';
  const cleanups: Array<() => void> = [];
  let disposed = false;
  let userRequestedReload = false;
  let controllerChanged = false;
  let reloaded = false;
  let notifiedWorker: SwWorkerLike | null = null;

  const reloadOnce = () => {
    if (reloaded || disposed) return;
    reloaded = true;
    env.reload?.();
  };

  const onControllerChange = () => {
    controllerChanged = true;
    // Yalnızca kullanıcı "Yenile"yi onayladıysa sayfayı yenile: açık düzenleme kaybolmaz.
    if (!userRequestedReload) return;
    reloadOnce();
  };

  sw.addEventListener('controllerchange', onControllerChange);
  cleanups.push(() => sw.removeEventListener?.('controllerchange', onControllerChange));

  const notifyWaiting = (worker: SwWorkerLike | null | undefined) => {
    if (disposed || !worker || worker === notifiedWorker) return;
    // İlk kurulumda (aktif controller yokken) "Yeni sürüm hazır" gösterilmez.
    if (!sw.controller) return;
    notifiedWorker = worker;
    controllerChanged = false;
    options.onUpdateReady(() => {
      if (disposed) return;
      userRequestedReload = true;
      // Başka bir sekme aynı sürümü zaten etkinleştirdiyse controllerchange tekrar gelmez; doğrudan yenile.
      if (
        controllerChanged ||
        worker.state === 'activated' ||
        worker.state === 'redundant' ||
        sw.controller === worker
      ) {
        reloadOnce();
        return;
      }
      worker.postMessage({ type: 'SKIP_WAITING' });
    });
  };

  const trackInstalling = (installing: SwWorkerLike | null | undefined) => {
    if (!installing) return;
    if (installing.state === 'installed') {
      notifyWaiting(installing);
      return;
    }
    if (!installing.addEventListener) return;
    const onStateChange = () => {
      if (installing.state === 'installed') {
        notifyWaiting(installing);
      }
    };
    installing.addEventListener('statechange', onStateChange);
    cleanups.push(() => installing.removeEventListener?.('statechange', onStateChange));
  };

  void sw
    .register(swUrl, { scope: '/', updateViaCache: 'none' })
    .then((registration) => {
      if (disposed) return;

      if (registration.waiting) {
        notifyWaiting(registration.waiting);
      }

      const onUpdateFound = () => {
        trackInstalling(registration.installing);
      };
      registration.addEventListener('updatefound', onUpdateFound);
      cleanups.push(() => registration.removeEventListener?.('updatefound', onUpdateFound));

      if (registration.installing) {
        trackInstalling(registration.installing);
      }

      if (env.doc && typeof registration.update === 'function') {
        const onVisibility = () => {
          if (!disposed && env.doc?.visibilityState === 'visible') {
            void registration.update?.().catch(() => {});
          }
        };
        env.doc.addEventListener('visibilitychange', onVisibility);
        cleanups.push(() => env.doc?.removeEventListener('visibilitychange', onVisibility));
      }
    })
    .catch(() => {
      // Özel mod veya kısıtlı ortamlarda SW kaydı başarısız olursa uygulama sessizce devam eder.
    });

  return () => {
    disposed = true;
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
  };
}
