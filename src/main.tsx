import './lib/zod-config';
import { StrictMode, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { KeyRound, LogIn } from 'lucide-react';
import Tracker from './Tracker';
import ErrorBoundary from './components/ErrorBoundary';
import BrandMark from './components/BrandMark';
import SwUpdateBanner from './components/SwUpdateBanner';
import ThemeControl from './theme';
import { LocaleProvider, useT, LocalText } from './i18n/index.ts';
import { fetchJson } from './lib/api';
import {
  preserveQuickCaptureOnAuth,
  type QuickCaptureMode,
} from './lib/quick-capture';
import { clearStateCache, isBrowserOnline, readStateCache } from './lib/state-cache';
import { installErrorReporting } from './lib/error-report';
import { installMobileViewportFix } from './lib/mobile-viewport';
import './globals.css';
import './dark.css';
import './palettes.css';
import './records.css';
import './workspace.css';
import './quick-capture.css';
import './voice.css';
import './error-boundary.css';
import './sw-update.css';
import './glass.css';
import './custom-theme.css';
import './mobile-shell.css';
import './touch.css';
import './print.css';

export default function App() {
  const t = useT();
  const [status, setStatus] = useState<'loading' | 'in' | 'out'>('loading');
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  // §7.4: Giriş yapılmamışsa ?hizli= parametresi giriş ekranı boyunca korunur, giriş sonrası açılır.
  const [pendingQuick, setPendingQuick] = useState<QuickCaptureMode | null>(() =>
    preserveQuickCaptureOnAuth(location.search),
  );
  const handleQuickCaptureConsumed = useCallback(() => {
    setPendingQuick(null);
  }, []);
  async function check() {
    if (!isBrowserOnline()) {
      if (await readStateCache()) {
        setStatus('in');
        return;
      }
      setStatus('out');
      setError(t('login.offlineFirst'));
      return;
    }
    let httpStatus: number | undefined;
    try {
      const { response, data } = await fetchJson<Record<string, unknown>>(
        '/api/session', { cache: 'no-store' }, t('login.connectFail'),
      );
      httpStatus = response.status;
      if (response.status === 401) {
        void clearStateCache();
        setStatus('out');
        return;
      }
      if (!response.ok) {
        if (response.status >= 500 && (await readStateCache())) {
          setStatus('in');
          return;
        }
        throw Error(data.error);
      }
      setStatus('in');
    } catch (cause) {
      if (
        (!isBrowserOnline() || httpStatus === undefined || httpStatus >= 500) &&
        (await readStateCache())
      ) {
        setStatus('in');
        return;
      }
      setStatus('out');
      setError(cause instanceof Error ? cause.message : t('login.connectFail'));
    }
  }
  useEffect(() => {
    check();
    const expired = () => setStatus('out');
    window.addEventListener('ritim-session-expired', expired);
    return () => window.removeEventListener('ritim-session-expired', expired);
  }, []);

  async function login(form: HTMLFormElement) {
    if (busy) return;
    setBusy(true);
    setError('');
    const key = String(new FormData(form).get('key')).trim();
    try {
      const { response, data } = await fetchJson<Record<string, unknown>>('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key }),
      }, t('login.failed'));
      if (!response.ok) throw Error(data.error);
      setStatus('in');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('login.failed'));
    } finally { setBusy(false); }
  }

  if (status === 'in') {
    return (
      <Tracker
        initialQuickCapture={pendingQuick}
        onQuickCaptureConsumed={handleQuickCaptureConsumed}
      />
    );
  }
  if (status === 'loading') return (
    <main className="load-screen"><BrandMark /><p>{t('login.loading')}</p></main>
  );
  return (
    <main className="login-page">
      <div className="login-theme"><ThemeControl /></div>
      <section className="login-card">
        <BrandMark />
        <span className="eyebrow">{t('login.eyebrow')}</span>
        <h1>{t('login.title')}</h1>
        <p>{t('login.lead')}</p>
        {pendingQuick && (
          <div
            className="login-shortcut-note"
            role="status"
            data-testid="login-shortcut-notice"
            data-mode={pendingQuick}
          >
            {t('login.shortcutPrefix')}
            <strong>
              {t(pendingQuick === 'voice' ? 'quick.titleVoice' : 'quick.fabLabel')}
            </strong>
            {t('login.shortcutSuffix')}
          </div>
        )}
        <form onSubmit={(event) => { event.preventDefault(); login(event.currentTarget); }}>
          <label className="field">
            <span><KeyRound size={14} /> {t('login.keyLabel')}</span>
            <input name="key" type="password" autoComplete="current-password" required minLength={32} maxLength={200} placeholder={t('login.keyPlaceholder')} autoCapitalize="none" spellCheck={false} />
          </label>
          {error && <div className="error-banner" role="alert"><LocalText text={error} /></div>}
          <button className="button primary full" disabled={busy}>
            <LogIn size={17} />{busy ? t('login.submitting') : t('login.submit')}
          </button>
        </form>
        <div className="login-note">
          <KeyRound size={17} />
          <p>{t('login.note')}</p>
        </div>
        <small>{t('login.footer')}</small>
      </section>
    </main>
  );
}
installMobileViewportFix();
if (import.meta.env.PROD && !location.pathname.startsWith('/onizleme')) installErrorReporting();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <LocaleProvider>
        {location.pathname.replace(/\/$/, '') === '/onizleme' ? <Tracker demo /> : <App />}
        <SwUpdateBanner isProd={import.meta.env.PROD} />
      </LocaleProvider>
    </ErrorBoundary>
  </StrictMode>,
);
