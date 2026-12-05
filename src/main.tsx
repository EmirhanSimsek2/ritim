import { StrictMode, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { KeyRound, LogIn } from 'lucide-react';
import Tracker from './Tracker';
import ErrorBoundary from './components/ErrorBoundary';
import SwUpdateBanner from './components/SwUpdateBanner';
import ThemeControl from './theme';
import { LocaleProvider } from './i18n/index.ts';
import { fetchJson } from './lib/api';
import {
  QUICK_CAPTURE_LABELS,
  preserveQuickCaptureOnAuth,
  type QuickCaptureMode,
} from './lib/quick-capture';
import { clearStateCache, isBrowserOnline, readStateCache } from './lib/state-cache';
import './globals.css';
import './dark.css';
import './palettes.css';
import './records.css';
import './workspace.css';
import './quick-capture.css';
import './voice.css';
import './error-boundary.css';
import './sw-update.css';
import './print.css';

const LOGIN_TEXT = {
  shortcutPrefix: 'Giriş yaptıktan sonra ',
  shortcutSuffix: ' açılacak.',
};

export default function App() {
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
      setError('Çevrimdışısın. İlk giriş için internet bağlantısı gerekiyor.');
      return;
    }
    let httpStatus: number | undefined;
    try {
      const { response, data } = await fetchJson<Record<string, unknown>>(
        '/api/session', { cache: 'no-store' }, 'Bağlantı kurulamadı.',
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
      setError(cause instanceof Error ? cause.message : 'Bağlantı kurulamadı.');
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
      }, 'Giriş yapılamadı.');
      if (!response.ok) throw Error(data.error);
      setStatus('in');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Giriş yapılamadı.');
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
    <main className="load-screen"><span className="brand-mark">r.</span><p>Özel alanın açılıyor…</p></main>
  );
  return (
    <main className="login-page">
      <div className="login-theme"><ThemeControl /></div>
      <section className="login-card">
        <span className="brand-mark">r.</span>
        <span className="eyebrow">KENDİ TEMPOYLA İLERLE</span>
        <h1>Ritim’e hoş geldin.</h1>
        <p>Zamanın, öğrenmen ve kendin için ayırdığın küçük anlar.</p>
        {pendingQuick && (
          <div
            className="login-shortcut-note"
            role="status"
            data-testid="login-shortcut-notice"
            data-mode={pendingQuick}
          >
            {LOGIN_TEXT.shortcutPrefix}
            <strong>{QUICK_CAPTURE_LABELS[pendingQuick]}</strong>
            {LOGIN_TEXT.shortcutSuffix}
          </div>
        )}
        <form onSubmit={(event) => { event.preventDefault(); login(event.currentTarget); }}>
          <label className="field">
            <span><KeyRound size={14} /> Kişisel giriş anahtarın</span>
            <input name="key" type="password" autoComplete="current-password" required minLength={32} maxLength={200} placeholder="Giriş anahtarını yapıştır" autoCapitalize="none" spellCheck={false} />
          </label>
          {error && <div className="error-banner" role="alert">{error}</div>}
          <button className="button primary full" disabled={busy}>
            <LogIn size={17} />{busy ? 'Kontrol ediliyor…' : 'Özel alanıma gir'}
          </button>
        </form>
        <div className="login-note">
          <KeyRound size={17} />
          <p>Anahtarın bu cihazda oturum açar. Oturumun 30 gün sürer; anahtarını parola yöneticinde saklayabilirsin.</p>
        </div>
        <small>AI aboneliği gerekmez · Verilerin kişisel hesabında</small>
      </section>
    </main>
  );
}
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
