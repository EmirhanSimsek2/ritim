import { useState } from 'react';
import {
  formatDate, getSleepError, getSleepHours, inferSleepDate,
  shiftDate, type Day,
} from './lib/model';
import { localizedDuration } from './lib/display';
import { INTL_LOCALES, useLocale, useLocalizeText, useT } from './i18n/index.ts';
import './sleep.css';

export default function SleepFields({ day, wakeDate }: { day: Day; wakeDate: string }) {
  const t = useT();
  const lt = useLocalizeText();
  const { locale } = useLocale();
  const intl = INTL_LOCALES[locale];
  const [bedtime, setBedtime] = useState(day.bedtime);
  const [wake, setWake] = useState(day.wake);
  const [automatic, setAutomatic] = useState(!day.sleepDate || (!day.bedtime && !day.wake));
  const [manualDate, setManualDate] = useState(day.sleepDate);
  const hasTimes = !!(bedtime || wake);
  const sleepDate = !hasTimes ? '' : automatic ? inferSleepDate(bedtime, wake, wakeDate) : manualDate;
  const sleep = { ...day, bedtime, wake, sleepDate };
  const hours = getSleepHours(sleep, wakeDate), error = getSleepError(sleep, wakeDate);
  function chooseDate(value: string) {
    setManualDate(value);
    setAutomatic(false);
  }
  function changeTimes(nextBedtime: string, nextWake: string) {
    setBedtime(nextBedtime);
    setWake(nextWake);
    if (!nextBedtime && !nextWake) {
      setManualDate('');
      setAutomatic(true);
    }
  }
  return (
    <section className="sleep-fields" aria-label={t('sleepForm.aria')}>
      <p className="helper">
        {t('sleepForm.introBefore')}<strong>{t('sleepForm.introStrong')}</strong>
        {t('sleepForm.introAfter', { date: formatDate(wakeDate, true, intl) })}
      </p>
      <div className="form-grid">
        <label className="field">
          <span>{t('sleepForm.bedtime')}</span>
          <input name="bedtime" type="time" value={bedtime} onChange={(event) => changeTimes(event.target.value, wake)} />
        </label>
        <label className="field">
          <span>{t('sleepForm.wake')}</span>
          <input name="wake" type="time" value={wake} onChange={(event) => changeTimes(bedtime, event.target.value)} />
        </label>
      </div>
      <label className="field">
        <span>{t('sleepForm.sleepDate')}</span>
        <input type="date" name="sleepDate" max={wakeDate} value={sleepDate} readOnly={!hasTimes} onChange={(event) => chooseDate(event.target.value)} />
        <small>
          {!hasTimes
            ? t('sleepForm.dateNeedsTime')
            : automatic
              ? t('sleepForm.dateSuggested')
              : t('sleepForm.dateKept')}
        </small>
      </label>
      <div className="sleep-date-choices" aria-label={t('sleepForm.choiceAria')}>
        <button type="button" aria-pressed={automatic} onClick={() => setAutomatic(true)}>{t('sleepForm.auto')}</button>
        <button type="button" disabled={!hasTimes} aria-pressed={!automatic && sleepDate === shiftDate(wakeDate, -1)} onClick={() => chooseDate(shiftDate(wakeDate, -1))}>{t('sleepForm.prevDay')}</button>
        <button type="button" disabled={!hasTimes} aria-pressed={!automatic && sleepDate === wakeDate} onClick={() => chooseDate(wakeDate)}>{t('sleepForm.sameDay')}</button>
      </div>
      <div className="sleep-preview" role="status" aria-live="polite">
        {error ? <p>{lt(error)}</p> : hours !== null ? (
          <>
            <strong>{t('sleepForm.duration', { duration: localizedDuration(hours * 3600, t) })}</strong>
            <p>{formatDate(sleepDate, false, intl)} {bedtime} → {formatDate(wakeDate, false, intl)} {wake}</p>
          </>
        ) : (
          <p>{hasTimes ? t('sleepForm.oneTime') : t('sleepForm.wakeOnly')}</p>
        )}
      </div>
      <p className="helper">{t('sleepForm.example')}</p>
    </section>
  );
}
