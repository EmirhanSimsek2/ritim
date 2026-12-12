import { Send } from 'lucide-react';
import { useLocale, useT } from '../i18n/index.ts';
import { DIGEST_DAY_OPTIONS } from '../lib/morning-digest.ts';
import { Field } from './FormFields';
import '../morning-digest.css';

export type JobStatusView = { lastOkAt: number | null; lastErrorAt: number | null; lastError: string | null };

export type DigestPrefs = { digestEnabled: boolean; digestHour: number; digestDays: number; canvasEnabled: boolean };

type Props = {
  prefs: DigestPrefs;
  onChange: (patch: Partial<DigestPrefs>) => void;
  canvasConfigured: boolean;
  jobs: { canvas?: JobStatusView; digest?: JobStatusView };
  disabled: boolean;
  /** Sends today's digest now (POST /api/push/digest-test); hidden when this device has no subscription. */
  onTest?: () => void;
};

/** Morning digest + Canvas announcement scan controls and their last run (part of the push settings card). */
export default function MorningDigestSection({ prefs, onChange, canvasConfigured, jobs, disabled, onTest }: Props) {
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
  const canvas = jobs.canvas;
  const canvasFailing = Boolean(canvas?.lastErrorAt && canvas.lastErrorAt > (canvas.lastOkAt ?? 0));

  return (
    <div className="digest-settings" data-testid="digest-settings">
      <h3>{t('push.digestTitle')}</h3>
      <p className="helper">{t('push.digestHint')}</p>
      <label className="settings-toggle">
        <input
          type="checkbox"
          checked={prefs.digestEnabled}
          disabled={disabled}
          data-testid="push-digest-toggle"
          onChange={(e) => onChange({ digestEnabled: e.target.checked })}
        />
        <span>{t('push.digestToggle')}</span>
      </label>
      <div className="form-grid" style={{ marginTop: '10px' }}>
        <Field label={t('push.digestHourLabel')}>
          <input
            type="number"
            min={0}
            max={23}
            value={prefs.digestHour}
            disabled={disabled || !prefs.digestEnabled}
            onChange={(e) => onChange({ digestHour: Math.max(0, Math.min(23, Number(e.target.value) || 0)) })}
          />
        </Field>
        <Field label={t('push.digestDaysLabel')}>
          <select
            value={prefs.digestDays}
            disabled={disabled || !prefs.digestEnabled}
            onChange={(e) => onChange({ digestDays: Number(e.target.value) })}
          >
            {DIGEST_DAY_OPTIONS.map((n) => (
              <option key={n} value={n}>
                {t('push.digestDaysOption', { count: n })}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <label className="settings-toggle">
        <input
          type="checkbox"
          checked={prefs.canvasEnabled}
          disabled={disabled || !canvasConfigured}
          data-testid="push-canvas-toggle"
          onChange={(e) => onChange({ canvasEnabled: e.target.checked })}
        />
        <span>{t('push.canvasToggle')}</span>
      </label>

      <ul className="helper" data-testid="digest-status">
        {!canvasConfigured ? (
          <li>{t('push.canvasNotConfigured')}</li>
        ) : canvasFailing ? (
          <li role="alert">{t('push.canvasError', { when: when(canvas!.lastErrorAt!), error: canvas!.lastError ?? '' })}</li>
        ) : canvas?.lastOkAt ? (
          <li>{t('push.canvasOk', { when: when(canvas.lastOkAt) })}</li>
        ) : (
          <li>{t('push.canvasNever')}</li>
        )}
        {jobs.digest?.lastOkAt ? <li>{t('push.digestLast', { when: when(jobs.digest.lastOkAt) })}</li> : null}
      </ul>

      {onTest && (
        <button type="button" className="button secondary" disabled={disabled} onClick={onTest}>
          <Send size={15} />
          {t('push.digestTestBtn')}
        </button>
      )}
    </div>
  );
}
