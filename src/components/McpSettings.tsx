import { useEffect, useState } from 'react';
import { Bot, Check, Copy, Plus, Trash2 } from 'lucide-react';
import { fetchJson } from '../lib/api';
import { INTL_LOCALES, LocalText, useLocale, useT } from '../i18n/index.ts';
import '../desktop-devices.css';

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

/** v3 Faz 3: Claude Code, Antigravity ve Claude Desktop için kapsamlı Bearer MCP anahtarı yönetimi. */
export default function McpSettings({ demo, readOnly }: Props) {
  const t = useT();
  const intl = INTL_LOCALES[useLocale().locale];
  const [devices, setDevices] = useState<ScopedDevice[]>([]);
  const [name, setName] = useState('PC MCP');
  const [allowAppend, setAllowAppend] = useState(true);
  const [allowDelete, setAllowDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [createdToken, setCreatedToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [oauthCount, setOauthCount] = useState(0);
  const [oauthNotice, setOauthNotice] = useState('');

  useEffect(() => {
    if (demo) return;
    let cancelled = false;
    void fetchJson<{ devices?: ScopedDevice[] }>('/api/devices', { method: 'GET' }, t('mcp.errCreate'))
      .then(({ response, data }) => {
        if (!cancelled && response.ok && Array.isArray(data.devices)) {
          setDevices(
            data.devices.filter((d) =>
              d.scopes?.some((s) => s === 'mcp-read' || s === 'mcp-append' || s === 'mcp-delete'),
            ),
          );
        }
      })
      .catch(() => {});
    void fetchJson<{ connections?: number }>('/api/devices/oauth', { method: 'GET' }, t('mcp.errOauthRevoke'))
      .then(({ response, data }) => {
        if (!cancelled && response.ok && typeof data.connections === 'number') setOauthCount(data.connections);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [demo]);

  const mcpUrl =
    typeof window !== 'undefined' && window.location?.origin
      ? `${window.location.origin}/mcp`
      : 'https://<your-ritim-domain>/mcp';

  const configSnippet = createdToken
    ? JSON.stringify(
        {
          mcpServers: {
            ritim: {
              url: mcpUrl,
              headers: {
                Authorization: `Bearer ${createdToken}`,
              },
            },
          },
        },
        null,
        2,
      )
    : '';

  async function createKey() {
    if (demo || readOnly || busy) return;
    const trimmed = name.trim();
    if (!trimmed) return;
    setBusy(true);
    setError('');
    setCreatedToken(null);
    setCopied(false);
    try {
      const scopes = allowAppend
        ? allowDelete
          ? ['mcp-read', 'mcp-append', 'mcp-delete']
          : ['mcp-read', 'mcp-append']
        : ['mcp-read'];
      const { response, data } = await fetchJson<{ device?: ScopedDevice; token?: string }>(
        '/api/devices',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: trimmed, scopes }),
        },
        t('mcp.errCreate'),
      );
      if (!response.ok || !data.device || !data.token) {
        setError(data.error || t('mcp.errCreate'));
        return;
      }
      setDevices((prev) => [...prev, data.device!]);
      setCreatedToken(data.token);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('mcp.errCreate'));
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
        t('mcp.errRevoke'),
      );
      if (!response.ok) {
        setError(data.error || t('mcp.errRevoke'));
        return;
      }
      setDevices((prev) => prev.filter((d) => d.id !== id));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('mcp.errRevoke'));
    } finally {
      setBusy(false);
    }
  }

  async function revokeOAuth() {
    if (demo || readOnly || busy) return;
    setBusy(true);
    setError('');
    setOauthNotice('');
    try {
      const { response, data } = await fetchJson<{ ok?: boolean }>(
        '/api/devices/oauth',
        { method: 'DELETE' },
        t('mcp.errOauthRevoke'),
      );
      if (!response.ok) {
        setError(data.error || t('mcp.errOauthRevoke'));
        return;
      }
      setOauthCount(0);
      setOauthNotice(t('mcp.oauthRevoked'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('mcp.errOauthRevoke'));
    } finally {
      setBusy(false);
    }
  }

  async function copySnippet() {
    if (!configSnippet || typeof navigator === 'undefined' || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(configSnippet);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Kopyalama izin verilmezse kullanıcı kod kutusundan elle kopyalayabilir.
    }
  }

  return (
    <section className="card" data-testid="mcp-settings-card">
      <div className="card-heading">
        <div>
          <h2>{t('mcp.title')}</h2>
          <p>{t('mcp.subtitle')}</p>
        </div>
        <Bot size={20} aria-hidden="true" />
      </div>

      {demo ? (
        <p className="helper">{t('mcp.demoNote')}</p>
      ) : (
        <>
          <div className="desktop-pair-row">
            <input
              type="text"
              value={name}
              maxLength={60}
              disabled={readOnly || busy}
              aria-label={t('mcp.nameLabel')}
              placeholder={t('mcp.namePlaceholder')}
              onChange={(e) => setName(e.target.value)}
            />
            <button
              type="button"
              className="button secondary"
              disabled={readOnly || busy || !name.trim()}
              onClick={() => void createKey()}
            >
              <Plus size={16} />
              {t('mcp.createBtn')}
            </button>
          </div>
          <label className="settings-toggle">
            <input
              type="checkbox"
              checked={allowAppend}
              disabled={readOnly || busy}
              onChange={(e) => {
                setAllowAppend(e.target.checked);
                if (!e.target.checked) setAllowDelete(false);
              }}
            />
            <span>{t('mcp.allowAppendLabel')}</span>
          </label>
          {allowAppend && (
            <label className="settings-toggle">
              <input
                type="checkbox"
                checked={allowDelete}
                disabled={readOnly || busy}
                data-testid="mcp-allow-delete"
                onChange={(e) => setAllowDelete(e.target.checked)}
              />
              <span>{t('mcp.allowDeleteLabel')}</span>
            </label>
          )}
          <p className="helper">{t('mcp.scopeHint')}</p>

          {error && (
            <div className="error-banner" role="alert">
              <LocalText text={error} />
            </div>
          )}

          {createdToken && (
            <div className="desktop-code-box" data-testid="mcp-token-box">
              <p className="helper">{t('mcp.onceHint')}</p>
              <pre style={{ overflowX: 'auto', fontSize: '12px', margin: '8px 0' }}>{configSnippet}</pre>
              <button type="button" className="button secondary" onClick={() => void copySnippet()}>
                {copied ? <Check size={15} /> : <Copy size={15} />}
                {copied ? t('mcp.copied') : t('mcp.copyConfig')}
              </button>
            </div>
          )}

          {oauthCount > 0 && (
            <div className="desktop-pair-row" data-testid="mcp-oauth-row">
              <span className="helper">{t('mcp.oauthActive', { n: String(oauthCount) })}</span>
              <button
                type="button"
                className="button secondary"
                disabled={readOnly || busy}
                onClick={() => void revokeOAuth()}
              >
                <Trash2 size={15} />
                {t('mcp.oauthRevokeBtn')}
              </button>
            </div>
          )}
          {oauthNotice && (
            <p className="helper" role="status">
              {oauthNotice}
            </p>
          )}

          {devices.length > 0 && (
            <ul className="desktop-device-list">
              {devices.map((d) => (
                <li key={d.id}>
                  <div>
                    <strong>{d.name}</strong>
                    <small>
                      {d.scopes.join(', ')} ·{' '}
                      {new Date(d.createdAt).toLocaleDateString(intl, { day: 'numeric', month: 'short' })}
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
