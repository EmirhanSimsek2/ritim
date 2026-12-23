import { useEffect, useId, useRef, useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { resolveCourses } from '../lib/academics';
import { COURSES, formatDate, type Course, type Learning, type TrackerState } from '../lib/model';
import { learningTagName, weekLearnings, type LearningAction } from '../lib/learnings';
import { activityLabel } from '../lib/display';
import { INTL_LOCALES, useLocale, useT } from '../i18n/index.ts';
import '../learnings.css';

export function LearningText({ item, courses }: { item: Learning; courses: readonly Course[] }) {
  const t = useT();
  return (
    <div className="learning-content">
      <p>{item.text}</p>
      {item.tag && <span className="learning-tag">{activityLabel(learningTagName(item.tag, courses), t)}</span>}
    </div>
  );
}

export default function LearningsCard({
  items,
  courses = COURSES,
  activities,
  isFutureDay,
  saving,
  readOnly = false,
  collapsible = false,
  onChange,
}: {
  items: Learning[];
  /** The user's courses, archived ones included (their names are still needed). */
  courses?: readonly Course[];
  activities: string[];
  isFutureDay: boolean;
  saving: boolean;
  readOnly?: boolean;
  /** Phone: the form stays behind "+ Add" until it is needed. */
  collapsible?: boolean;
  onChange: (action: LearningAction) => Promise<boolean>;
}) {
  const t = useT();
  const [text, setText] = useState('');
  const [tag, setTag] = useState('');
  const [editId, setEditId] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const [formOpen, setFormOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  const formId = useId();
  const locked = isFutureDay || saving || pending || readOnly;
  const full = items.length >= 50 && editId === null;
  const showForm = !collapsible || formOpen;
  const courseOptions = courses.filter((course) => !course.archived || course.id === tag);
  const knownTag =
    !tag || courseOptions.some((course) => course.id === tag) || activities.includes(tag);

  useEffect(() => {
    if (editId || formOpen) inputRef.current?.focus();
  }, [editId, formOpen]);

  // "+ Add" is disabled until the save has finished, so focus goes back once it can take it.
  useEffect(() => {
    if (!returnFocus.current || locked) return;
    returnFocus.current = false;
    addRef.current?.focus();
  });

  /** Empties the form; on phones it also closes. */
  function reset() {
    setText('');
    setTag('');
    setEditId(null);
    if (collapsible && formOpen) {
      setFormOpen(false);
      returnFocus.current = true;
    }
  }

  /** Closing with "+ Add" keeps a half-written new item; an unfinished edit is dropped like "Cancel". */
  function toggleForm() {
    if (editId) reset();
    else setFormOpen(!formOpen);
  }

  async function mutate(action: LearningAction) {
    if (isFutureDay || saving || readOnly || pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    try {
      if (await onChange(action)) {
        if (action.type !== 'remove' || action.id === editId) reset();
      }
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  return (
    <section className="card learnings-card" aria-labelledby={`${formId}-title`}>
      <div className="card-heading">
        <div>
          <h2 id={`${formId}-title`}>{t('learn.title')}</h2>
          <p>{t('learn.lead')}</p>
        </div>
        <span className="pill">{items.length}/50</span>
      </div>
      {collapsible && (
        <button
          ref={addRef}
          type="button"
          className="button secondary learning-add"
          aria-expanded={formOpen}
          aria-controls={`${formId}-form`}
          disabled={locked || (full && !formOpen)}
          onClick={toggleForm}
        >
          <Plus size={16} aria-hidden="true" />
          {t('learn.add')}
        </button>
      )}
      {showForm && (
        <form
          id={`${formId}-form`}
          className="learning-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (locked || full || !text.trim()) return;
            void mutate({
              type: editId ? 'edit' : 'add',
              item: {
                id: editId ?? crypto.randomUUID(),
                text: text.trim(),
                ...(tag ? { tag } : {}),
              },
            });
          }}
        >
          <label className="field learning-text">
            <span>{editId ? t('learn.editLabel') : t('learn.summary')}</span>
            <input
              ref={inputRef}
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder={t('learn.placeholder')}
              required
              maxLength={300}
              disabled={locked || full}
            />
          </label>
          <label className="field learning-area">
            <span>{t('learn.tagLabel')}</span>
            <select
              value={tag}
              onChange={(event) => setTag(event.target.value)}
              disabled={locked || full}
            >
              <option value="">{t('learn.general')}</option>
              <optgroup label={t('learn.courses')}>
                {courseOptions.map((course) => (
                  <option key={course.id} value={course.id}>{course.name}</option>
                ))}
              </optgroup>
              <optgroup label={t('learn.activities')}>
                {activities.map((activity) => (
                  <option key={activity} value={activity}>{activityLabel(activity, t)}</option>
                ))}
              </optgroup>
              {!knownTag && <option value={tag}>{learningTagName(tag, courses)}</option>}
            </select>
          </label>
          <div className="learning-form-actions">
            <button
              className="button primary"
              type="submit"
              disabled={locked || full || !text.trim()}
            >
              {editId ? t('learn.save') : t('learn.add')}
            </button>
            {(editId || collapsible) && (
              <button
                className="button secondary"
                type="button"
                onClick={reset}
                disabled={locked}
              >
                {t('learn.cancel')}
              </button>
            )}
          </div>
        </form>
      )}
      {full && (
        <p className="helper">{t('learn.full')}</p>
      )}
      {isFutureDay && (
        <p className="helper">{t('learn.future')}</p>
      )}
      {items.length ? (
        <ul className="learning-list">
          {items.map((item) => (
            <li key={item.id}>
              <LearningText item={item} courses={courses} />
              <div className="learning-actions">
                <button
                  className="icon-button"
                  type="button"
                  aria-label={t('learn.editAria', { text: item.text })}
                  disabled={locked}
                  onClick={() => {
                    setEditId(item.id);
                    setText(item.text);
                    setTag(item.tag ?? '');
                    if (collapsible) setFormOpen(true);
                  }}
                >
                  <Pencil size={18} />
                </button>
                <button
                  className="icon-button"
                  type="button"
                  aria-label={t('learn.deleteAria', { text: item.text })}
                  disabled={locked}
                  onClick={() => {
                    void mutate({ type: 'remove', id: item.id });
                  }}
                >
                  <Trash2 size={18} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="helper">{t('learn.empty')}</p>
      )}
    </section>
  );
}

export function WeekLearningsCard({
  state,
  week,
}: {
  state: TrackerState;
  week: string;
}) {
  const t = useT();
  const { locale } = useLocale();
  const days = weekLearnings(state, week);
  const courses = resolveCourses(state);
  return (
    <section className="card learnings-card">
      <div className="card-heading">
        <h2>{t('learn.weekTitle')}</h2>
      </div>
      {days.length ? (
        days.map(({ date, items }) => (
          <div className="learning-day" key={date}>
            <h3>{formatDate(date, true, INTL_LOCALES[locale])}</h3>
            <ul className="learning-list">
              {items.map((item) => (
                <li key={item.id}><LearningText item={item} courses={courses} /></li>
              ))}
            </ul>
          </div>
        ))
      ) : (
        <p className="helper">{t('learn.weekEmpty')}</p>
      )}
    </section>
  );
}

