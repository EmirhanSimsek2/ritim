import { useState } from 'react';
import { activeCourses, resolveCourses } from '../lib/academics';
import {
  dateSchema,
  today,
  weekStart,
  type Course,
  type Goals,
  type TrackerState,
} from '../lib/model';
import {
  convertGoalInputs,
  DEFAULT_STUDY_DAYS,
  goalIdentity,
  goalsAt,
  STUDY_DAYS,
} from '../lib/goals';
import { Field } from './FormFields';
import { localizedDuration } from '../lib/display';
import { useT, type MessageKey } from '../i18n/index.ts';
import '../goals.css';

export default function GoalsForm({
  state,
  date = today(),
  saving,
  submit,
  onRefreshDraft,
}: {
  state: TrackerState;
  date?: string;
  saving: boolean;
  submit: (form: HTMLFormElement) => void;
  onRefreshDraft?: () => void;
}) {
  const t = useT();
  const earliest = weekStart(today());
  const [selection, setSelection] = useState(() => {
    const selectedWeek = weekStart(date);
    const from = selectedWeek > earliest ? selectedWeek : earliest;
    return { from, goal: goalForForm(state, from), generation: 0 };
  });
  const [from, setFrom] = useState(selection.from);
  const currentGoal = goalForForm(state, selection.from);
  const stale = goalIdentity(currentGoal) !== goalIdentity(selection.goal);
  function changeWeek(value: string) {
    setFrom(value);
    // Editing/clearing the date must not destroy a draft before a valid week is chosen.
    if (
      !dateSchema.safeParse(value).success ||
      value < earliest ||
      weekStart(value) !== value ||
      value === selection.from
    ) return;
    setSelection({
      from: value,
      goal: goalForForm(state, value),
      generation: selection.generation + 1,
    });
  }
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!stale) submit(event.currentTarget);
      }}
    >
      <p className="helper">{t('goalsForm.intro')}</p>
      <Field label={t('goalsForm.fromWeek')}>
        <input
          type="date"
          required
          name="from"
          value={from}
          min={earliest}
          disabled={saving}
          onChange={(event) => changeWeek(event.target.value)}
        />
        <small>{t('goalsForm.fromWeekHelp')}</small>
      </Field>
      {stale && (
        <section className="goal-conflict" role="alert">
          <p>{t('goalsForm.conflict')}</p>
          <button
            type="button"
            className="button secondary"
            disabled={saving}
            onClick={() => {
              setSelection({
                ...selection,
                goal: currentGoal,
                generation: selection.generation + 1,
              });
              onRefreshDraft?.();
            }}
          >
            {t('goalsForm.refresh')}
          </button>
        </section>
      )}
      <fieldset className="goal-fields" disabled={saving || stale}>
        <GoalFields
          key={selection.generation}
          original={selection.goal}
          courses={resolveGoalCourses(state, selection.goal)}
          saving={saving || stale}
        />
      </fieldset>
    </form>
  );
}

function goalForForm(state: TrackerState, from: string): Goals {
  return goalsAt(state, from) ?? {
    from,
    courseHours: {},
    studyTotal: null,
    pages: null,
    sleepHours: null,
  };
}

function resolveGoalCourses(state: TrackerState, goal: Goals): Course[] {
  const active = activeCourses(state);
  const all = resolveCourses(state);
  const extra = all.filter(
    (c) => c.archived && goal.courseHours[c.id] !== undefined && !active.some((a) => a.id === c.id),
  );
  return [...active, ...extra];
}

// Changing the start week reloads every field together, including reading and sleep.
function GoalFields({
  original,
  courses,
  saving,
}: {
  original: Goals;
  courses: readonly Course[];
  saving: boolean;
}) {
  const t = useT();
  const dur = (seconds: number) => localizedDuration(seconds, t);
  const [mode, setMode] = useState<'weekly' | 'daily'>(
    original.studyMode ?? 'weekly',
  );
  const [days, setDays] = useState(original.studyDays ?? DEFAULT_STUDY_DAYS);
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      courses.map((course) => [
        course.id,
        original.courseHours[course.id] === undefined
          ? ''
          : String(
              Number(
                (
                  original.courseHours[course.id] /
                  (original.studyMode === 'daily'
                    ? original.studyDays?.length || 1
                    : 1)
                ).toFixed(9),
              ),
            ),
      ]),
    ),
  );
  const inputTotal = Object.values(values).reduce(
    (sum, value) => sum + (Number(value) || 0),
    0,
  );
  const weeklyTotal = inputTotal * (mode === 'daily' ? days.length : 1);
  const invalidTotal =
    weeklyTotal > 168 || (mode === 'daily' && inputTotal > 24);
  function switchMode(next: 'weekly' | 'daily') {
    setValues((current) => convertGoalInputs(current, mode, next, days.length));
    setMode(next);
  }
  return (
    <>
      <h3>{t('goalsForm.studyTitle')}</h3>
      <div
        className="segmented goal-period"
        role="group"
        aria-label={t('goalsForm.modeAria')}
      >
        <button
          type="button"
          className={mode === 'weekly' ? 'selected' : ''}
          aria-pressed={mode === 'weekly'}
          disabled={saving}
          onClick={() => switchMode('weekly')}
        >
          {t('goals.modeWeekly')}
        </button>
        <button
          type="button"
          className={mode === 'daily' ? 'selected' : ''}
          aria-pressed={mode === 'daily'}
          disabled={saving}
          onClick={() => switchMode('daily')}
        >
          {t('goalsForm.modeDaily')}
        </button>
      </div>
      <input type="hidden" name="studyMode" value={mode} />
      {mode === 'daily' ? (
        <fieldset className="goal-days" disabled={saving}>
          <legend>{t('goalsForm.daysLegend')}</legend>
          {STUDY_DAYS.map((day) => (
            <label key={day.id}>
              <input
                type="checkbox"
                name="studyDays"
                value={day.id}
                checked={days.includes(day.id)}
                onChange={() =>
                  setDays((current) =>
                    current.includes(day.id)
                      ? current.length > 1
                        ? current.filter((id) => id !== day.id)
                        : current
                      : [...current, day.id],
                  )
                }
              />
              <span>{t(`goals.day${day.id}` as MessageKey)}</span>
            </label>
          ))}
        </fieldset>
      ) : (
        <p className="helper">{t('goalsForm.weeklyHelp')}</p>
      )}
      <p className="helper">
        {mode === 'daily' ? t('goalsForm.enterDaily') : t('goalsForm.enterWeekly')}
      </p>
      <div className="form-grid">
        {courses.map((course) => (
          <Field label={course.name} key={course.id}>
            <input
              name={course.id}
              aria-label={
                course.name +
                ' · ' +
                (mode === 'daily' ? t('goalsForm.perStudyDay') : t('goalsForm.perWeek'))
              }
              type="number"
              inputMode="decimal"
              min="0"
              max={mode === 'daily' ? '24' : '168'}
              step="any"
              value={values[course.id]}
              disabled={saving}
              placeholder={
                mode === 'daily' ? t('goalsForm.perStudyDayCap') : t('goalsForm.perWeekCap')
              }
              onChange={(event) =>
                setValues((current) => ({
                  ...current,
                  [course.id]: event.target.value,
                }))
              }
            />
          </Field>
        ))}
      </div>
      <div className="goal-input-summary" aria-live="polite">
        {mode === 'daily' && (
          <span>
            {t('goalsForm.dailyTotal')} <strong>{dur(inputTotal * 3600)}</strong> ·{' '}
            {t('goalsForm.dayCount', { count: days.length })}
          </span>
        )}
        <span>
          {t('goals.weeklyTotal')} <strong>{dur(weeklyTotal * 3600)}</strong>
        </span>
      </div>
      <p className="helper">
        {mode === 'daily' ? t('goalsForm.dailyHelp') : t('goalsForm.switchHelp')}
      </p>
      {invalidTotal && (
        <p className="error-banner" role="alert">
          {mode === 'daily' && inputTotal > 24
            ? t('goalsForm.dailyTooMuch')
            : t('goalsForm.weeklyTooMuch')}
        </p>
      )}
      <h3>{t('goalsForm.lifeTitle')}</h3>
      <div className="form-grid">
        <Field label={t('goalsForm.pages')}>
          <input
            name="pages"
            type="number"
            min="0"
            max="10000"
            step="1"
            defaultValue={original.pages ?? ''}
            disabled={saving}
          />
        </Field>
        <Field label={t('goalsForm.sleep')}>
          <input
            name="sleepHours"
            type="number"
            min="0"
            max="24"
            step="any"
            defaultValue={original.sleepHours ?? ''}
            disabled={saving}
          />
        </Field>
      </div>
      <button className="button primary full" disabled={saving || invalidTotal}>
        {t('goalsForm.save')}
      </button>
    </>
  );
}
