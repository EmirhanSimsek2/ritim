import { Fragment, useMemo, useRef } from 'react';
import { ArrowRight, X } from 'lucide-react';
import DayForm from '../components/DayForm';
import EntryForm from '../components/EntryForm';
import GoalsForm from '../components/GoalsForm';
import ReadingForm from '../components/ReadingForm';
import { useLocalizeText } from '../i18n/index.ts';
import { formatDate, type Day, type Entry, type Exam, type TrackerState } from '../lib/model';
import { extractRecentBooks } from '../lib/reading';
import ActivitiesForm from './ActivitiesForm';
import ExamForm from './ExamForm';
import { useDialogTrap } from '../components/useDialogTrap';
import type { NavItem } from './nav';
import { useTrackerFormat } from './shared';

export type Modal =
  | { type: 'entry'; entry?: Entry; fromTimer?: boolean; timerId?: string }
  | { type: 'day' }
  | { type: 'reading' }
  | { type: 'goals' }
  | { type: 'exam'; exam?: Exam; draft?: Partial<Exam>; fromMailId?: string }
  | { type: 'activities' }
  | { type: 'navigation' }
  | null;

type FormSubmit = (form: HTMLFormElement) => void;

/** Modal formlarının gönderim / silme işleyicileri (hepsi Tracker'daki state mantığını çağırır). */
export type TrackerModalHandlers = {
  submitEntry: FormSubmit;
  submitReading: FormSubmit;
  clearReading: FormSubmit;
  submitDay: FormSubmit;
  submitGoals: FormSubmit;
  submitExam: FormSubmit;
  deleteExam: (exam: Exam) => void;
  submitActivities: FormSubmit;
};

/** Ortak modal kabuğu: başlık, kapatma, hata bandı ve türe göre form / bölüm menüsü. */
export default function TrackerModal({
  modal,
  state,
  day,
  date,
  error,
  saving,
  readOnly,
  navItems,
  mainTabs,
  handlers,
  onNavigate,
  onClose,
  onClearError,
}: {
  modal: NonNullable<Modal>;
  state: TrackerState;
  day: Day;
  date: string;
  error: string;
  saving: boolean;
  readOnly: boolean;
  navItems: NavItem[];
  mainTabs: readonly string[];
  handlers: TrackerModalHandlers;
  onNavigate: (tab: string) => void;
  onClose: () => void;
  onClearError: () => void;
}) {
  const { t, intl } = useTrackerFormat();
  const lt = useLocalizeText();
  const dialogRef = useRef<HTMLElement>(null);
  useDialogTrap({ active: true, dialogRef, focusKey: modal.type, onClose, disabled: saving });
  const recentBooks = useMemo(
    () => (modal.type === 'reading' ? extractRecentBooks(state.days, date) : null),
    [modal.type, state.days, date],
  );
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <section
        ref={dialogRef}
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-title"
      >
        <header>
          <div>
            {modal.type !== 'navigation' && (
              <span className="little-label">{t('trk.modalLabel')}</span>
            )}
            <h2 id="modal-title">
              {modal.type === 'entry'
                ? modal.entry && !modal.fromTimer
                  ? t('trk.titleEntryEdit')
                  : t('trk.titleEntryNew')
                : modal.type === 'day'
                  ? t('trk.titleDay', { date: formatDate(date, false, intl) })
                  : modal.type === 'goals'
                    ? t('trk.titleGoals')
                    : modal.type === 'exam'
                      ? t('trk.titleExam')
                      : modal.type === 'reading'
                        ? t('trk.titleReading', { date: formatDate(date, false, intl) })
                        : modal.type === 'navigation'
                          ? t('nav.moreSections')
                          : t('trk.titleActivities')}
            </h2>
          </div>
          <button
            className="icon-button"
            disabled={saving}
            aria-label={t('trk.modalClose')}
            onClick={onClose}
          >
            <X size={21} />
          </button>
        </header>
        {error && (
          <div className="error-banner" role="alert">
            {lt(error)}
          </div>
        )}
        {modal.type === 'navigation' && (
          <nav className="section-menu" aria-label={t('nav.moreSections')}>
            {navItems.filter((n) => !mainTabs.includes(n.id)).map((n, index, list) => (
              <Fragment key={n.id}>
                {n.group === 'workshop' && list[index - 1]?.group !== 'workshop' && (
                  <span className="section-menu-label" aria-hidden="true">
                    {t('nav.groupWorkshop')}
                  </span>
                )}
                <button
                  className="button secondary"
                  onClick={() => onNavigate(n.id)}
                >
                  <n.icon size={20} />
                  {n.label}
                  <ArrowRight size={18} />
                </button>
              </Fragment>
            ))}
          </nav>
        )}
        {modal.type === 'entry' && (
          <EntryForm
            state={state}
            entry={modal.entry}
            date={date}
            saving={saving || readOnly}
            submit={handlers.submitEntry}
            planTitle={
              modal.fromTimer && state.timer?.planId
                ? state.timer.topic
                : undefined
            }
          />
        )}
        {modal.type === 'reading' && (
          <ReadingForm
            day={day}
            books={recentBooks?.books}
            lastBook={recentBooks?.lastBook}
            saving={saving || readOnly}
            submit={handlers.submitReading}
            clearReading={handlers.clearReading}
          />
        )}
        {modal.type === 'day' && (
          <DayForm
            day={day}
            date={date}
            saving={saving || readOnly}
            submit={handlers.submitDay}
          />
        )}
        {modal.type === 'goals' && (
          <GoalsForm
            state={state}
            date={date}
            saving={saving || readOnly}
            submit={handlers.submitGoals}
            onRefreshDraft={onClearError}
          />
        )}
        {modal.type === 'exam' && (
          <ExamForm
            state={state}
            exam={modal.exam}
            draft={modal.draft}
            saving={saving || readOnly}
            submit={handlers.submitExam}
            onDelete={handlers.deleteExam}
          />
        )}
        {modal.type === 'activities' && (
          <ActivitiesForm
            activities={state.activities}
            saving={saving || readOnly}
            submit={handlers.submitActivities}
          />
        )}
      </section>
    </div>
  );
}
