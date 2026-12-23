import { useState } from 'react';
import { activeCourses, resolveCourses } from '../lib/academics';
import { today, type TrackerState, type Entry } from '../lib/model';
import { METHODS, METHOD_KEYS, LEARNING, LEARNING_KEYS } from '../lib/study';
import { activityLabel } from '../lib/display';
import { useT } from '../i18n/index.ts';
import { Field, Score } from './FormFields';

export default function EntryForm({
  state,
  entry,
  date,
  saving,
  submit,
  onDelete,
  planTitle,
}: {
  state: TrackerState;
  entry?: Entry;
  date: string;
  saving: boolean;
  submit: (form: HTMLFormElement) => void;
  /** Only when a stored record is being edited; shows "Delete". */
  onDelete?: () => void;
  planTitle?: string;
}) {
  const t = useT();
  const courses = activeCourses(state);
  const entryCourse = entry?.kind === 'study'
    ? resolveCourses(state).find((c) => c.id === entry.subject)
    : undefined;
  const courseOptions =
    entryCourse && !courses.some((c) => c.id === entryCourse.id)
      ? [entryCourse, ...courses]
      : courses;
  const [kind, setKind] = useState<'study' | 'activity'>(
    entry?.kind ?? 'study',
  );
  const [unknownDuration, setUnknownDuration] = useState(
      entry?.seconds === null,
    ),
    [minutes, setMinutes] = useState(
      entry?.seconds == null
        ? ''
        : String(Math.round((entry.seconds / 60) * 100) / 100),
    );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit(e.currentTarget);
      }}
    >
      <div className="form-grid">
        <Field label={t('entry.kind')}>
          <select
            name="kind"
            value={kind}
            onChange={(e) => setKind(e.target.value as 'study' | 'activity')}
          >
            <option value="study">{t('entry.kindStudy')}</option>
            <option value="activity">{t('entry.kindActivity')}</option>
          </select>
        </Field>
        <Field label={t('entry.date')}>
          <input
            type="date"
            name="date"
            required
            max={today()}
            defaultValue={entry?.date ?? date}
          />
        </Field>
      </div>
      <div className="form-grid">
        <Field label={kind === 'study' ? t('entry.course') : t('entry.activity')}>
          <select
            name="subject"
            key={kind}
            defaultValue={
              entry?.kind === kind
                ? entry.subject
                : kind === 'study'
                  ? (courseOptions[0]?.id ?? 'de')
                  : state.activities[0]
            }
          >
            {kind === 'study'
              ? courseOptions.map((c) => (
                  <option value={c.id} key={c.id}>
                    {c.name}
                  </option>
                ))
              : Array.from(
                  new Set([
                    ...state.activities,
                    ...(entry?.kind === 'activity' ? [entry.subject] : []),
                  ]),
                ).map((a) => (
                  <option key={a} value={a}>
                    {activityLabel(a, t)}
                  </option>
                ))}
          </select>
        </Field>
        {kind === 'activity' && (
          <Field label={t('entry.durationInfo')}>
            <select
              name="durationMode"
              value={unknownDuration ? 'unknown' : 'known'}
              onChange={(e) => setUnknownDuration(e.target.value === 'unknown')}
            >
              <option value="known">{t('entry.durationKnown')}</option>
              <option value="unknown">{t('entry.durationUnknown')}</option>
            </select>
          </Field>
        )}
        {(kind === 'study' || !unknownDuration) && (
          <Field label={t('entry.minutes')}>
            <input
              type="number"
              name="minutes"
              required
              min="0.02"
              max="1440"
              step="0.01"
              value={minutes}
              onChange={(e) => setMinutes(e.target.value)}
              placeholder={t('entry.minutesPlaceholder')}
            />
          </Field>
        )}
      </div>
      {kind === 'activity' && unknownDuration && (
        <p className="helper">{t('entry.unknownHelp')}</p>
      )}
      <Field label={kind === 'study' ? t('entry.topic') : t('entry.whatDid')}>
        <input
          name="topic"
          defaultValue={entry?.topic ?? ''}
          maxLength={500}
          placeholder={
            kind === 'study'
              ? t('entry.topicPlaceholder')
              : t('entry.whatDidPlaceholder')
          }
        />
      </Field>
      {kind === 'study' && (
        <>
          <Field label={t('entry.method')}>
            <select name="method" defaultValue={entry?.method || METHODS[0]}>
              {METHODS.map((m) => (
                <option key={m} value={m}>
                  {METHOD_KEYS[m] ? t(METHOD_KEYS[m]) : m}
                </option>
              ))}
            </select>
          </Field>
          <details
            className="learning-details"
            open={
              !!entry?.learning ||
              (entry?.focus !== undefined && entry.focus !== null)
            }
          >
            <summary>
              {t('entry.learningFocus')} <span>{t('entry.optional')}</span>
            </summary>
            <div className="form-grid">
              <Score
                name="focus"
                label={t('entry.focusQuestion')}
                value={entry?.focus ?? null}
              />
              <Field label={t('entry.atEnd')}>
                <select name="learning" defaultValue={entry?.learning ?? ''}>
                  <option value="">{t('entry.notRated')}</option>
                  {Object.entries(LEARNING).map(([k, v]) => (
                    <option key={k} value={k}>
                      {LEARNING_KEYS[k] ? t(LEARNING_KEYS[k]) : v}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <Field label={t('entry.result')}>
              <textarea
                name="result"
                rows={2}
                maxLength={2000}
                defaultValue={entry?.result ?? ''}
                placeholder={t('entry.resultPlaceholder')}
              />
            </Field>
            <div className="form-grid">
              <Field label={t('entry.attempted')}>
                <input
                  name="attempted"
                  type="number"
                  step="1"
                  min="0"
                  max="100000"
                  defaultValue={entry?.attempted ?? ''}
                />
              </Field>
              <Field label={t('entry.correct')}>
                <input
                  name="correct"
                  type="number"
                  step="1"
                  min="0"
                  max="100000"
                  defaultValue={entry?.correct ?? ''}
                />
              </Field>
            </div>
            <Field label={t('entry.obstacle')}>
              <input
                name="obstacle"
                maxLength={500}
                defaultValue={entry?.obstacle ?? ''}
                placeholder={t('entry.obstaclePlaceholder')}
              />
            </Field>
          </details>
        </>
      )}
      {planTitle !== undefined && (
        <Field label={t('entry.planDone')}>
          <p className="helper">{planTitle}</p>
          <select name="planOutcome" required defaultValue="">
            <option value="" disabled>
              {t('entry.planChoose')}
            </option>
            <option value="complete">{t('entry.planComplete')}</option>
            <option value="continue">{t('entry.planContinue')}</option>
          </select>
          <p className="helper">{t('entry.planHelp')}</p>
        </Field>
      )}
      <button className="button primary full" disabled={saving}>
        {saving
          ? t('entry.saving')
          : kind === 'activity'
            ? t('entry.saveActivity')
            : t('entry.saveSession')}
      </button>
      {onDelete && (
        <button type="button" className="text-button danger entry-delete" disabled={saving} onClick={onDelete}>
          {t('today.delete')}
        </button>
      )}
      <p className="helper">{t('entry.footer')}</p>
    </form>
  );
}
