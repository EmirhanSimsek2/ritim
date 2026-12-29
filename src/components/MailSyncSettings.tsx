import { useEffect, useState } from 'react';
import { Check, Copy, Mail, Plus, Trash2 } from 'lucide-react';
import { fetchJson } from '../lib/api';
import { isMailQuiet } from '../lib/mail-actions';
import { buildAppsScriptSnippet, isMailSyncSilent } from '../lib/mail-suggestions';
import { isValidMailAccount, readMailAccount, writeMailAccount } from '../lib/mail-link.ts';
import { INTL_LOCALES, LocalText, useLocale, useT } from '../i18n/index.ts';
import '../desktop-devices.css';
import '../mail-suggestions.css';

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

/** v3 Faz 7 (A hattı): Aboneliksiz, ücretsiz Google Apps Script → POST /api/mail-ingest kurulum kartı. */
export default function MailSyncSettings({ demo, readOnly }: Props) {
  const t = useT();
  const intl = INTL_LOCALES[useLocale().locale];
  const [devices, setDevices] = useState<ScopedDevice[]>([]);
  const [name, setName] = useState('Gmail AGÜ');
  const [gmailLabel, setGmailLabel] = useState('AGU');
  const [mailAccount, setMailAccount] = useState(readMailAccount);
  /** Last ingest with a real mail (the script's heartbeat does not count); null = not known. */
  const [lastMailAt, setLastMailAt] = useState<number | null>(null);
  const [mailPushEnabled, setMailPushEnabled] = useState(true);
  const [pushBusy, setPushBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [createdToken, setCreatedToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const formatTime = (ms: number) =>
    new Intl.DateTimeFormat(intl, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ms));

  useEffect(() => {
    if (demo) return;
    let cancelled = false;
    void fetchJson<{ devices?: ScopedDevice[] }>('/api/devices', { method: 'GET' }, t('mailSet.errCreate'))
      .then(({ response, data }) => {
        if (!cancelled && response.ok && Array.isArray(data.devices)) {
          setDevices(data.devices.filter((d) => d.scopes?.includes('mail-ingest')));
        }
      })
      .catch(() => {});

    void fetchJson<{ prefs?: { mailEnabled?: boolean }; jobs?: { mail?: { lastOkAt: number | null } } }>(
      '/api/push/config',
      { method: 'GET' },
      t('mailSet.errPrefs'),
    )
      .then(({ response, data }) => {
        if (!cancelled && response.ok && data.prefs && typeof data.prefs.mailEnabled === 'boolean') {
          setMailPushEnabled(data.prefs.mailEnabled);
        }
        if (!cancelled && response.ok) setLastMailAt(data.jobs?.mail?.lastOkAt ?? null);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [demo, t]);

  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://<your-ritim-domain>';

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
          body: JSON.stringify({ name: name.trim(), scopes: ['mail-ingest'] }),
        },
        t('mailSet.errCreate'),
      );
      if (!response.ok || !data.device || !data.token) {
        setError(data.error || t('mailSet.errCreate'));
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
        t('mailSet.errRevoke'),
      );
      if (!response.ok) {
        setError(data.error || t('mailSet.errRevoke'));
        return;
      }
      setDevices((prev) => prev.filter((d) => d.id !== id));
    } finally {
      setBusy(false);
    }
  }

  async function toggleMailPush(next: boolean) {
    if (demo || readOnly || pushBusy) return;
    setPushBusy(true);
    setError('');
    try {
      const { response, data } = await fetchJson<{ ok?: boolean; prefs?: { mailEnabled?: boolean } }>(
        '/api/push/prefs',
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mailEnabled: next }),
        },
        t('mailSet.errPrefs'),
      );
      if (!response.ok) {
        setError(data.error || t('mailSet.errPrefs'));
        return;
      }
      setMailPushEnabled(data.prefs?.mailEnabled ?? next);
    } finally {
      setPushBusy(false);
    }
  }

  const snippet = createdToken ? buildAppsScriptSnippet(origin, createdToken, gmailLabel) : '';

  async function copySnippet() {
    if (!snippet || typeof navigator === 'undefined' || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(snippet);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Kullanıcı kutudan elle kopyalayabilir
    }
  }

  return (
    <section className="card desktop-devices" data-testid="mail-sync-card">
      <div className="card-heading">
        <div>
          <h2>{t('mailSet.title')}</h2>
          <p>{t('mailSet.subtitle')}</p>
        </div>
        <Mail size={20} aria-hidden="true" />
      </div>

      {demo ? (
        <p className="helper">{t('mailSet.demoNote')}</p>
      ) : (
        <>
          <label className="settings-toggle">
            <input
              type="checkbox"
              checked={mailPushEnabled}
              disabled={readOnly || pushBusy}
              onChange={(e) => toggleMailPush(e.target.checked)}
            />
            <span>{t('mailSet.pushToggle')}</span>
          </label>

          <label className="field">
            <span>{t('mailSet.gmailAccount')}</span>
            <input
              type="email"
              value={mailAccount}
              maxLength={120}
              placeholder="ornek@gmail.com"
              autoComplete="off"
              onChange={(e) => {
                setMailAccount(e.target.value);
                if (!e.target.value.trim() || isValidMailAccount(e.target.value)) {
                  writeMailAccount(e.target.value);
                }
              }}
            />
            <small className="helper">{t('mailSet.gmailAccountHint')}</small>
          </label>

          <div className="desktop-create">
            <label className="field">
              <span>{t('mailSet.keyName')}</span>
              <input
                type="text"
                value={name}
                maxLength={60}
                disabled={readOnly || busy}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label className="field">
              <span>{t('mailSet.gmailLabel')}</span>
              <input
                type="text"
                value={gmailLabel}
                maxLength={40}
                disabled={readOnly || busy}
                onChange={(e) => setGmailLabel(e.target.value)}
              />
            </label>
            <button
              type="button"
              className="button primary"
              disabled={readOnly || busy || !name.trim()}
              onClick={createKey}
            >
              <Plus size={15} aria-hidden="true" />
              {t('mailSet.createBtn')}
            </button>
          </div>

          {error && (
            <p className="desktop-error" role="alert">
              <LocalText text={error} />
            </p>
          )}

          {createdToken && (
            <div className="desktop-code">
              <p className="helper">{t('mailSet.tokenOnce')}</p>
              <label className="field">
                <span>{t('mailSet.scriptLabel')}</span>
                <textarea
                  className="mail-script-box"
                  readOnly
                  value={snippet}
                  onFocus={(e) => e.currentTarget.select()}
                />
              </label>
              <div className="desktop-actions">
                <button type="button" className="button secondary" onClick={copySnippet}>
                  {copied ? <Check size={15} /> : <Copy size={15} />}
                  {copied ? t('mailSet.copied') : t('mailSet.copyScript')}
                </button>
              </div>
              <ol className="mail-steps">
                <li>{t('mailSet.step1', { label: gmailLabel.trim() || 'AGU' })}</li>
                <li>{t('mailSet.step2')}</li>
                <li>{t('mailSet.step3')}</li>
              </ol>
            </div>
          )}

          {devices.length > 0 && (
            <>
              {devices.every((d) => isMailSyncSilent(d.lastUsedAt, d.createdAt)) ? (
                <div className="error-banner" role="alert" data-testid="mail-silent-warning">
                  {t('mailSet.silentWarn')}
                </div>
              ) : (
                isMailQuiet(lastMailAt) && (
                  <div className="error-banner" role="alert" data-testid="mail-quiet-warning">
                    {t('mailSet.quietWarn')}
                  </div>
                )
              )}
              {lastMailAt !== null && (
                <p className="helper" data-testid="mail-last-real">
                  {t('mailSet.lastMail', { time: formatTime(lastMailAt) })}
                </p>
              )}
              <p className="helper">{t('mailSet.scriptV2')}</p>
              <h3>{t('mailSet.connected')}</h3>
              <ul className="desktop-device-list">
                {devices.map((d) => (
                  <li key={d.id}>
                    <div>
                      <strong>{d.name}</strong>
                      <small>
                        {d.lastUsedAt
                          ? t('mailSet.lastUsed', { time: formatTime(d.lastUsedAt) })
                          : t('mailSet.neverUsed')}
                      </small>
                    </div>
                    <button
                      type="button"
                      className="text-button desktop-danger"
                      disabled={readOnly || busy}
                      onClick={() => revokeKey(d.id)}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                      {t('mailSet.revoke')}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </section>
  );
}
