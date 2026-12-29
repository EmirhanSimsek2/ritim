import { Activity, BellRing, GraduationCap, Mail } from 'lucide-react';
import { useLocale, useT, type MessageKey } from '../i18n/index.ts';
import { isMailQuiet } from '../lib/mail-actions';
import type { JobStatusView } from './MorningDigestSection';
import '../morning-digest.css';

export type DevicePush = 'on' | 'off' | 'denied' | 'unsupported' | 'not-configured';

type Props = {
  jobs: { mail?: JobStatusView; canvas?: JobStatusView };
  canvasConfigured: boolean;
  /** The announcement scan is switched on (saved setting). */
  canvasEnabled: boolean;
  push: DevicePush;
};

const PUSH_KEY: Record<DevicePush, MessageKey> = {
  on: 'push.statusOn',
  off: 'push.statusOff',
  denied: 'push.statusDenied',
  unsupported: 'push.statusUnsupported',
  'not-configured': 'push.statusNotConfigured',
};

/** "Does it work?" in one place: the last real mail, the last Canvas check and notifications on this device. */
export default function NotificationStatusCard({ jobs, canvasConfigured, canvasEnabled, push }: Props) {
  const t = useT();
  const { locale } = useLocale();
  const when = (ms: number) =>
    new Intl.DateTimeFormat(locale, {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Europe/Istanbul',
    }).format(new Date(ms));
  const lastMail = jobs.mail?.lastOkAt ?? null;
  const canvas = jobs.canvas;
  const canvasFailing = Boolean(canvas?.lastErrorAt && canvas.lastErrorAt > (canvas.lastOkAt ?? 0));

  return (
    <section className="card" data-testid="notification-status">
      <div className="card-heading">
        <div>
          <h2>{t('push.statusTitle')}</h2>
          <p>{t('push.statusHint')}</p>
        </div>
        <Activity size={20} aria-hidden="true" />
      </div>
      <ul className="notification-status">
        <li data-status={isMailQuiet(lastMail) ? 'warn' : lastMail ? 'ok' : 'idle'}>
          <Mail size={16} aria-hidden="true" />
          {isMailQuiet(lastMail) ? (
            <span role="alert">{t('push.statusMailQuiet', { when: when(lastMail!) })}</span>
          ) : (
            <span>{lastMail ? t('push.statusMail', { when: when(lastMail) }) : t('push.statusMailNever')}</span>
          )}
        </li>
        <li data-status={canvasConfigured && canvasFailing ? 'warn' : canvasConfigured && canvas?.lastOkAt ? 'ok' : 'idle'}>
          <GraduationCap size={16} aria-hidden="true" />
          {!canvasConfigured ? (
            <span>{t('push.canvasNotConfigured')}</span>
          ) : canvasFailing ? (
            <span role="alert">{t('push.canvasError', { when: when(canvas!.lastErrorAt!), error: canvas!.lastError ?? '' })}</span>
          ) : (
            <span>
              {canvas?.lastOkAt ? t('push.canvasOk', { when: when(canvas.lastOkAt) }) : t('push.canvasNever')}
              {!canvasEnabled && ` ${t('push.statusCanvasOff')}`}
            </span>
          )}
        </li>
        <li data-status={push === 'on' ? 'ok' : push === 'denied' ? 'warn' : 'idle'} data-testid="notification-status-push">
          <BellRing size={16} aria-hidden="true" />
          <span>{t(PUSH_KEY[push])}</span>
        </li>
      </ul>
    </section>
  );
}
