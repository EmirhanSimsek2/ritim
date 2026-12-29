import { useEffect, useState } from 'react';
import { Bell, BellOff, Send } from 'lucide-react';
import { fetchJson } from '../lib/api';
import { LocalText, useT } from '../i18n/index.ts';
import { Field } from './FormFields';
import MorningDigestSection, { type DigestPrefs, type JobStatusView } from './MorningDigestSection';
import EventRemindersSection from './EventRemindersSection';
import NotificationStatusCard, { type DevicePush } from './NotificationStatusCard';
import { forgetPushDevice, isPushSupported, rememberPushDevice, renewPushSubscription, subscribeDevice } from '../lib/push-subscription.ts';
import { DEFAULT_EVENT_REMINDERS, type EventReminderPrefs } from '../lib/event-reminders.ts';

type PushPrefs = {
  readingEnabled: boolean;
  readingHour: number;
  examEnabled: boolean;
  examDaysBefore: number[];
  mailEnabled?: boolean;
  gradeNotificationsEnabled?: boolean;
  eventReminders?: EventReminderPrefs;
} & Partial<DigestPrefs>;

type PushConfig = {
  configured: boolean;
  publicKey: string | null;
  prefs: PushPrefs;
  subscriptionCount: number;
  canvasConfigured: boolean;
  jobs: { mail?: JobStatusView; canvas?: JobStatusView; digest?: JobStatusView };
};

const DEFAULT_DIGEST: DigestPrefs = { digestEnabled: true, digestHour: 7, digestDays: 7, canvasEnabled: true };

type Props = {
  demo: boolean;
  readOnly: boolean;
};

export default function PushSettings({ demo, readOnly }: Props) {
  const t = useT();
  // null until the saved settings have arrived. The form stays away until then: saving its defaults would overwrite them.
  const [config, setConfig] = useState<PushConfig | null>(null);
  const [loadError, setLoadError] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [subscribed, setSubscribed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [readingEnabled, setReadingEnabled] = useState(true);
  const [readingHour, setReadingHour] = useState(21);
  const [examEnabled, setExamEnabled] = useState(true);
  // The only switch for pushes about urgent AGU mail (notification_prefs.mail_enabled).
  const [mailEnabled, setMailEnabled] = useState(true);
  const [gradeNotificationsEnabled, setGradeNotificationsEnabled] = useState(true);
  const [examDaysText, setExamDaysText] = useState('3, 1');
  const [digest, setDigest] = useState<DigestPrefs>(DEFAULT_DIGEST);
  const [reminders, setReminders] = useState<EventReminderPrefs>(DEFAULT_EVENT_REMINDERS);

  const supported = isPushSupported();

  useEffect(() => {
    if (demo) return;
    let cancelled = false;
    setLoadError('');
    void fetchJson<PushConfig>('/api/push/config', { method: 'GET' }, t('push.errLoad'))
      .then(async ({ response, data }) => {
        if (cancelled) return;
        if (!response.ok || !data.prefs) {
          setLoadError(data.error || t('push.errLoad'));
          return;
        }
        const cfg: PushConfig = {
          configured: Boolean(data.configured),
          publicKey: data.publicKey ?? null,
          prefs: data.prefs,
          subscriptionCount: Number(data.subscriptionCount ?? 0),
          canvasConfigured: Boolean(data.canvasConfigured),
          jobs: data.jobs ?? {},
        };
        setConfig(cfg);
        setReadingEnabled(cfg.prefs.readingEnabled);
        setReadingHour(cfg.prefs.readingHour);
        setExamEnabled(cfg.prefs.examEnabled);
        setMailEnabled(cfg.prefs.mailEnabled ?? true);
        setGradeNotificationsEnabled(cfg.prefs.gradeNotificationsEnabled ?? true);
        setExamDaysText(cfg.prefs.examDaysBefore.join(', '));
        setDigest({
          digestEnabled: cfg.prefs.digestEnabled ?? DEFAULT_DIGEST.digestEnabled,
          digestHour: cfg.prefs.digestHour ?? DEFAULT_DIGEST.digestHour,
          digestDays: cfg.prefs.digestDays ?? DEFAULT_DIGEST.digestDays,
          canvasEnabled: cfg.prefs.canvasEnabled ?? DEFAULT_DIGEST.canvasEnabled,
        });
        setReminders(cfg.prefs.eventReminders ?? DEFAULT_EVENT_REMINDERS);

        if (supported && cfg.configured && cfg.publicKey) {
          try {
            // Tells the server about a silently replaced subscription and restores a lost one.
            await renewPushSubscription({ force: true });
            const reg = await navigator.serviceWorker.ready;
            const sub = await reg.pushManager.getSubscription();
            if (!cancelled) setSubscribed(Boolean(sub));
          } catch {
            // SW hazır değilse sessizce geç
          }
        }
      })
      .catch(() => {
        if (!cancelled) setLoadError(t('push.errLoad'));
      });
    return () => {
      cancelled = true;
    };
  }, [demo, supported, t, loadAttempt]);

  async function enablePush() {
    if (!supported || !config?.publicKey || busy || readOnly) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        setError(t('push.errDenied'));
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) sub = await subscribeDevice(reg.pushManager, config.publicKey);
      const { response, data } = await fetchJson<{ ok?: boolean }>(
        '/api/push/subscribe',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(sub.toJSON()),
        },
        t('push.errSubscribe'),
      );
      if (!response.ok) {
        setError(data.error || t('push.errSubscribe'));
        return;
      }
      await rememberPushDevice(sub.endpoint);
      setSubscribed(true);
      setNotice(t('push.msgSubscribed'));
    } catch {
      setError(t('push.errSubscribe'));
    } finally {
      setBusy(false);
    }
  }

  async function disablePush() {
    if (!supported || busy || readOnly) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      forgetPushDevice();
      if (sub) {
        const endpoint = sub.endpoint;
        await sub.unsubscribe();
        await fetch('/api/push/unsubscribe', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpoint }),
        });
      }
      setSubscribed(false);
      setNotice(t('push.msgUnsubscribed'));
    } catch {
      setError(t('push.errUnsubscribe'));
    } finally {
      setBusy(false);
    }
  }

  async function savePrefs() {
    if (demo || readOnly || busy || !config) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const examDaysBefore = examDaysText
        .split(/[,\s]+/)
        .map(Number)
        .filter((n) => Number.isInteger(n) && n >= 0 && n <= 30);
      const { response, data } = await fetchJson<{ ok?: boolean }>(
        '/api/push/prefs',
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            readingEnabled,
            readingHour,
            examEnabled,
            examDaysBefore: examDaysBefore.length ? examDaysBefore : [3, 1],
            mailEnabled,
            gradeNotificationsEnabled,
            ...digest,
            eventReminders: reminders,
          }),
        },
        t('push.errPrefs'),
      );
      if (!response.ok) {
        setError(data.error || t('push.errPrefs'));
        return;
      }
      setConfig({ ...config, prefs: { ...config.prefs, canvasEnabled: digest.canvasEnabled } });
      setNotice(t('push.msgPrefsSaved'));
    } catch {
      setError(t('push.errPrefs'));
    } finally {
      setBusy(false);
    }
  }

  async function sendTest() {
    if (demo || readOnly || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const { response, data } = await fetchJson<{ sent?: number }>(
        '/api/push/test',
        { method: 'POST' },
        t('push.errTest'),
      );
      if (!response.ok) {
        setError(data.error || t('push.errTest'));
        return;
      }
      setNotice(t('push.msgTestSent', { count: data.sent ?? 0 }));
    } catch {
      setError(t('push.errTest'));
    } finally {
      setBusy(false);
    }
  }

  async function sendDigestTest() {
    if (demo || readOnly || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const { response, data } = await fetchJson<{ sent?: number; reason?: string }>(
        '/api/push/digest-test',
        { method: 'POST' },
        t('push.errTest'),
      );
      if (!response.ok) {
        setError(data.error || t('push.errTest'));
        return;
      }
      setNotice(data.reason === 'empty' ? t('push.msgDigestEmpty') : t('push.msgTestSent', { count: data.sent ?? 0 }));
    } catch {
      setError(t('push.errTest'));
    } finally {
      setBusy(false);
    }
  }

  const devicePush: DevicePush = !supported
    ? 'unsupported'
    : !config?.configured
      ? 'not-configured'
      : Notification.permission === 'denied'
        ? 'denied'
        : subscribed
          ? 'on'
          : 'off';

  const settingsCard = (
    <section className="card" data-testid="push-settings-card">
      <div className="card-heading">
        <div>
          <h2>{t('push.title')}</h2>
          <p>{t('push.subtitle')}</p>
        </div>
        <Bell size={20} aria-hidden="true" />
      </div>

      {demo ? (
        <p className="helper">{t('push.demoNote')}</p>
      ) : !config ? (
        loadError ? (
          <div className="error-banner" role="alert">
            <LocalText text={loadError} />
            <button type="button" className="text-button" onClick={() => setLoadAttempt((n) => n + 1)}>
              {t('shell.retry')}
            </button>
          </div>
        ) : (
          <p className="helper" role="status">
            {t('push.loading')}
          </p>
        )
      ) : (
        <>
          {!config.configured && <p className="helper">{t('push.notConfigured')}</p>}
          {config.configured && !supported && <p className="helper">{t('push.unsupported')}</p>}
          {config.configured && supported && (
            <div className="schedule-header-actions" style={{ marginBottom: '12px' }}>
              {subscribed ? (
                <>
                  <button
                    type="button"
                    className="button secondary"
                    disabled={readOnly || busy}
                    onClick={() => void disablePush()}
                  >
                    <BellOff size={15} />
                    {t('push.disableBtn')}
                  </button>
                  <button
                    type="button"
                    className="button secondary"
                    disabled={readOnly || busy}
                    onClick={() => void sendTest()}
                  >
                    <Send size={15} />
                    {t('push.testBtn')}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="button primary"
                  disabled={readOnly || busy}
                  onClick={() => void enablePush()}
                >
                  <Bell size={15} />
                  {t('push.enableBtn')}
                </button>
              )}
            </div>
          )}

          <label className="settings-toggle">
            <input
              type="checkbox"
              checked={readingEnabled}
              disabled={readOnly || busy}
              onChange={(e) => setReadingEnabled(e.target.checked)}
            />
            <span>{t('push.readingToggle')}</span>
          </label>
          <div className="form-grid" style={{ marginTop: '10px' }}>
            <Field label={t('push.readingHourLabel')}>
              <input
                type="number"
                min={0}
                max={23}
                value={readingHour}
                disabled={readOnly || busy || !readingEnabled}
                onChange={(e) => setReadingHour(Math.max(0, Math.min(23, Number(e.target.value) || 0)))}
              />
            </Field>
            <Field label={t('push.examDaysLabel')}>
              <input
                type="text"
                value={examDaysText}
                disabled={readOnly || busy || !examEnabled}
                onChange={(e) => setExamDaysText(e.target.value)}
                placeholder="3, 1"
              />
            </Field>
          </div>
          <label className="settings-toggle">
            <input
              type="checkbox"
              checked={examEnabled}
              disabled={readOnly || busy}
              onChange={(e) => setExamEnabled(e.target.checked)}
            />
            <span>{t('push.examToggle')}</span>
          </label>
          {examEnabled && digest.digestEnabled && <p className="helper">{t('push.examFolded')}</p>}
          <label className="settings-toggle">
            <input
              type="checkbox"
              checked={mailEnabled}
              disabled={readOnly || busy}
              data-testid="push-mail-toggle"
              onChange={(e) => setMailEnabled(e.target.checked)}
            />
            <span>{t('push.mailToggle')}</span>
          </label>
          <label className="settings-toggle">
            <input
              type="checkbox"
              checked={gradeNotificationsEnabled}
              disabled={readOnly || busy}
              data-testid="push-grade-notifications-toggle"
              onChange={(e) => setGradeNotificationsEnabled(e.target.checked)}
            />
            <span>{t('push.gradeNotificationsToggle')}</span>
          </label>
          <MorningDigestSection
            prefs={digest}
            onChange={(patch) => setDigest((current) => ({ ...current, ...patch }))}
            canvasConfigured={config.canvasConfigured}
            jobs={config.jobs}
            disabled={readOnly || busy}
            onTest={config.configured && supported && subscribed ? () => void sendDigestTest() : undefined}
          />
          <EventRemindersSection prefs={reminders} onChange={setReminders} disabled={readOnly || busy} />
          <div style={{ marginTop: '12px' }}>
            <button
              type="button"
              className="button secondary"
              disabled={readOnly || busy}
              onClick={() => void savePrefs()}
            >
              {t('quick.save')}
            </button>
          </div>
          <p className="helper">{t('push.iosHint')}</p>

          {notice && (
            <p className="helper" role="status">
              {notice}
            </p>
          )}
          {error && (
            <div className="error-banner" role="alert">
              <LocalText text={error} />
            </div>
          )}
        </>
      )}
    </section>
  );
  return (
    <>
      {config && (
        <NotificationStatusCard
          jobs={config.jobs}
          canvasConfigured={config.canvasConfigured}
          canvasEnabled={config.prefs.canvasEnabled ?? DEFAULT_DIGEST.canvasEnabled}
          push={devicePush}
        />
      )}
      {settingsCard}
    </>
  );
}
