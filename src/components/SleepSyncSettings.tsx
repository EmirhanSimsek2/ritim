import { useEffect, useState } from 'react';
import { Check, Copy, Moon, Plus, Trash2 } from 'lucide-react';
import { fetchJson } from '../lib/api';
import { INTL_LOCALES, LocalText, useLocale, useT } from '../i18n/index.ts';
import '../desktop-devices.css';
import '../sleep-sync.css';

const SETUP_STEPS = [
  'sleepSync.step1',
  'sleepSync.step2',
  'sleepSync.step3',
  'sleepSync.step4',
  'sleepSync.step5',
  'sleepSync.step6',
  'sleepSync.step7',
] as const;

type ScopedDevice = {
  id: string;
  name: string;
  scopes: string[];
  createdAt: number;
  lastUsedAt: number | null;
};

type Props = {
  demo: boolean;
  readOnly: boolean;
};

/** v3 Faz 6: iPhone Apple Sağlık → iOS Kestirmeler (Shortcuts) → POST /api/sleep-sync kurulum kartı. */
export default function SleepSyncSettings({ demo, readOnly }: Props) {
  const t = useT();
  const intl = INTL_LOCALES[useLocale().locale];
  const [devices, setDevices] = useState<ScopedDevice[]>([]);
  const [name, setName] = useState('iPhone Uyku');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [createdToken, setCreatedToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (demo) return;
    let cancelled = false;
    void fetchJson<{ devices?: ScopedDevice[] }>('/api/devices', { method: 'GET' }, t('sleepSync.errCreate'))
      .then(({ response, data }) => {
        if (!cancelled && response.ok && Array.isArray(data.devices)) {
          setDevices(data.devices.filter((d) => d.scopes?.includes('sleep-sync')));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [demo, t]);

  const endpointUrl =
    typeof window !== 'undefined' && window.location?.origin
      ? `${window.location.origin}/api/sleep-sync`
      : 'https://<your-ritim-domain>/api/sleep-sync';

  async function createKey() {
    if (demo || readOnly || busy || !name.trim()) return;
    setBusy(true);
    setError('');
    setCreatedToken(null);
    setCopied(false);
    try {
      const { response, data } = await fetchJson<{ device?: ScopedDevice; token?: string }>(
        '/api/devices',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: name.trim(), scopes: ['sleep-sync'] }),
        },
        t('sleepSync.errCreate'),
      );
      if (!response.ok || !data.device || !data.token) {
        setError(data.error || t('sleepSync.errCreate'));
        return;
      }
      setDevices((prev) => [...prev, data.device!]);
      setCreatedToken(data.token);
    } finally {
      setBusy(false);
    }
  }

  async function revokeKey(id: string) {
    if (demo || readOnly || busy) return;
    setBusy(true);
    setError('');
    try {
      const { response, data } = await fetchJson<{ ok?: boolean }>(
        `/api/devices/${encodeURIComponent(id)}`,
        { method: 'DELETE' },
        t('sleepSync.errRevoke'),
      );
      if (!response.ok) {
        setError(data.error || t('sleepSync.errRevoke'));
        return;
      }
      setDevices((prev) => prev.filter((d) => d.id !== id));
    } finally {
      setBusy(false);
    }
  }

  const shortcutSnippet = createdToken
    ? `URL: ${endpointUrl}\nMethod: POST\nHeader: Authorization: Bearer ${createdToken}\nHeader: Content-Type: application/json\nBody (JSON): samples = ${t('sleepSync.combinedText')}`
    : '';

  async function copyInfo() {
    if (!shortcutSnippet || typeof navigator === 'undefined' || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(shortcutSnippet);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Kullanıcı kutudan elle kopyalayabilir
    }
  }

  return (
    <section className="card" data-testid="sleep-sync-card">
      <div className="card-heading">
        <div>
          <h2>{t('sleepSync.title')}</h2>
          <p>{t('sleepSync.subtitle')}</p>
        </div>
        <Moon size={20} aria-hidden="true" />
      </div>

      {demo ? (
        <p className="helper">{t('sleepSync.demoNote')}</p>
      ) : (
        <>
          <div className="desktop-pair-row">
            <input
              type="text"
              value={name}
              maxLength={60}
              disabled={readOnly || busy}
              aria-label={t('sleepSync.nameLabel')}
              onChange={(e) => setName(e.target.value)}
            />
            <button
              type="button"
              className="button secondary"
              disabled={readOnly || busy || !name.trim()}
              onClick={() => void createKey()}
            >
              <Plus size={16} />
              {t('sleepSync.createBtn')}
            </button>
          </div>
          <p className="helper">{t('sleepSync.guide')}</p>
          <details className="sleep-sync-steps">
            <summary>{t('sleepSync.stepsTitle')}</summary>
            <ol>
              {SETUP_STEPS.map((key) => (
                <li key={key}>{t(key)}</li>
              ))}
            </ol>
          </details>

          {error && (
            <div className="error-banner" role="alert">
              <LocalText text={error} />
            </div>
          )}

          {createdToken && (
            <div className="desktop-code-box" data-testid="sleep-sync-token-box">
              <p className="helper">{t('sleepSync.onceHint')}</p>
              <pre style={{ overflowX: 'auto', fontSize: '12px', margin: '8px 0' }}>{shortcutSnippet}</pre>
              <button type="button" className="button secondary" onClick={() => void copyInfo()}>
                {copied ? <Check size={15} /> : <Copy size={15} />}
                {copied ? t('mcp.copied') : t('sleepSync.copyBtn')}
              </button>
            </div>
          )}

          {devices.length > 0 && (
            <ul className="desktop-device-list">
              {devices.map((d) => (
                <li key={d.id}>
                  <div>
                    <strong>{d.name}</strong>
                    <small>
                      {d.lastUsedAt
                        ? t('sleepSync.lastUsed', {
                            time: new Intl.DateTimeFormat(intl, {
                              dateStyle: 'medium',
                              timeStyle: 'short',
                            }).format(new Date(d.lastUsedAt)),
                          })
                        : t('sleepSync.neverUsed')}
                    </small>
                  </div>
                  <button
                    type="button"
                    className="icon-button danger"
                    aria-label={t('mcp.revokeAria', { name: d.name })}
                    disabled={readOnly || busy}
                    onClick={() => void revokeKey(d.id)}
                  >
                    <Trash2 size={15} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
