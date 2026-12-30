import { useEffect, useState } from 'react';
import { CalendarDays, CalendarPlus, Check, Copy, Plus, Trash2 } from 'lucide-react';
import { fetchJson } from '../lib/api';
import { INTL_LOCALES, LocalText, useLocale, useT } from '../i18n/index.ts';
import '../desktop-devices.css';
import '../mail-suggestions.css';

type FeedLink = { id: string; name: string; scopes: string[]; createdAt: number; lastUsedAt: number | null };
type Props = { demo: boolean; readOnly: boolean };

const SCOPE = 'calendar-read';

/** Read-only calendar address (ICS) of the exam list for the phone's own calendar app. */
export default function CalendarFeedSettings({ demo, readOnly }: Props) {
  const t = useT();
  const intl = INTL_LOCALES[useLocale().locale];
  const [links, setLinks] = useState<FeedLink[]>([]);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (demo) return;
    let cancelled = false;
    void fetchJson<{ devices?: FeedLink[] }>('/api/devices', { method: 'GET' }, t('calFeed.errList'))
      .then(({ response, data }) => {
        if (cancelled) return;
        if (response.ok && Array.isArray(data.devices)) {
          const loaded = data.devices.filter((d) => d.scopes?.includes(SCOPE));
          // A link created while this list was on its way is not in it yet: keep it, or it could not be removed here.
          setLinks((prev) => [...loaded, ...prev.filter((p) => !loaded.some((d) => d.id === p.id))]);
        } else setError(data.error || t('calFeed.errList'));
      })
      .catch(() => {
        if (!cancelled) setError(t('calFeed.errList'));
      });
    return () => {
      cancelled = true;
    };
  }, [demo, t]);

  async function run(action: () => Promise<void>, failure: string) {
    if (demo || readOnly || busy) return;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch {
      setError(failure);
    } finally {
      setBusy(false);
    }
  }

  const createLink = () =>
    run(async () => {
      const { response, data } = await fetchJson<{ device?: FeedLink; token?: string }>(
        '/api/devices',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: t('calFeed.linkName'), scopes: [SCOPE] }),
        },
        t('calFeed.errCreate'),
      );
      const { device, token } = data;
      if (!response.ok || !device || !token) {
        setError(data.error || t('calFeed.errCreate'));
        return;
      }
      setCopied(false);
      setLinks((prev) => [...prev, device]);
      setUrl(`${window.location.origin}/api/calendar/${token}.ics`);
    }, t('calFeed.errCreate'));

  const removeLink = (id: string) =>
    run(async () => {
      const { response, data } = await fetchJson<{ ok?: boolean }>(
        `/api/devices/${encodeURIComponent(id)}`,
        { method: 'DELETE' },
        t('calFeed.errRemove'),
      );
      if (!response.ok) {
        setError(data.error || t('calFeed.errRemove'));
        return;
      }
      setLinks((prev) => prev.filter((d) => d.id !== id));
      setUrl('');
    }, t('calFeed.errRemove'));

  async function copyUrl() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      // The address stays selectable in its field.
    }
  }

  const time = (ms: number) => new Intl.DateTimeFormat(intl, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ms));

  return (
    <section className="card desktop-devices" data-testid="calendar-feed-card">
      <div className="card-heading">
        <div>
          <h2>{t('calFeed.title')}</h2>
          <p>{t('calFeed.subtitle')}</p>
        </div>
        <CalendarDays size={20} aria-hidden="true" />
      </div>

      {demo ? (
        <p className="helper">{t('calFeed.demoNote')}</p>
      ) : (
        <>
          <p className="helper">{t('calFeed.privacy')}</p>
          {error && (
            <p className="desktop-error" role="alert">
              <LocalText text={error} />
            </p>
          )}
          {url ? (
            <div className="desktop-code" data-testid="calendar-feed-link">
              <label className="field">
                <span>{t('calFeed.address')}</span>
                <input type="text" readOnly value={url} onFocus={(e) => e.currentTarget.select()} />
                <small className="helper">{t('calFeed.once')}</small>
              </label>
              <div className="desktop-actions">
                <a className="button primary" href={url.replace(/^https?:/, 'webcal:')}>
                  <CalendarPlus size={15} aria-hidden="true" />
                  {t('calFeed.open')}
                </a>
                <button type="button" className="button secondary" onClick={() => void copyUrl()}>
                  {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
                  {copied ? t('calFeed.copied') : t('calFeed.copy')}
                </button>
              </div>
              <ul className="mail-steps">
                <li>{t('calFeed.stepApple')}</li>
                <li>{t('calFeed.stepGoogle')}</li>
              </ul>
            </div>
          ) : (
            <button type="button" className="button secondary" disabled={readOnly || busy} onClick={() => void createLink()}>
              <Plus size={15} aria-hidden="true" />
              {t('calFeed.create')}
            </button>
          )}
          {links.length > 0 && (
            <>
              <h3>{t('calFeed.links')}</h3>
              <ul className="desktop-device-list">
                {links.map((d) => (
                  <li key={d.id}>
                    <div>
                      <strong>{t('calFeed.created', { time: time(d.createdAt) })}</strong>
                      <small>{d.lastUsedAt ? t('calFeed.lastRead', { time: time(d.lastUsedAt) }) : t('calFeed.neverRead')}</small>
                    </div>
                    <button
                      type="button"
                      className="text-button desktop-danger"
                      disabled={readOnly || busy}
                      onClick={() => void removeLink(d.id)}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                      {t('calFeed.remove')}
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
