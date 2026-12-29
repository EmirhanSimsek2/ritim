import { Fragment, useMemo } from 'react';
import { ArrowRight, Check, X } from 'lucide-react';
import DayForm from '../components/DayForm';
import DiscardQuestion from '../components/DiscardQuestion';
import EntryForm from '../components/EntryForm';
import GoalsForm from '../components/GoalsForm';
import ReadingForm from '../components/ReadingForm';
import { useLocalizeText } from '../i18n/index.ts';
import { TRACKER_MODAL_ID } from '../lib/dialog-focus';
import { formatDate, type Day, type Entry, type Exam, type TrackerState } from '../lib/model';
import { extractRecentBooks } from '../lib/reading';
import ActivitiesForm from './ActivitiesForm';
import ExamForm from './ExamForm';
import { SECONDARY_TABS, type NavItem } from './nav';
import { useTrackerFormat } from './shared';
import type { DiscardGuard } from './useDiscardGuard';

export type Modal =
  | { type: 'entry'; entry?: Entry; fromTimer?: boolean; timerId?: string }
  | { type: 'day' }
  | { type: 'reading' }
  | { type: 'goals' }
  | { type: 'exam'; exam?: Exam; draft?: Partial<Exam>; fromMailId?: string; focusTime?: boolean }
  | { type: 'activities' }
  /** `tabs`: the names that do not fit in the top menu; phones list every secondary tab. */
  | { type: 'navigation'; tabs?: string[] }
  | null;

type FormSubmit = (form: HTMLFormElement) => void;

/** Modal formlarının gönderim / silme işleyicileri (hepsi Tracker'daki state mantığını çağırır). */
export type TrackerModalHandlers = {
  submitEntry: FormSubmit;
  deleteEntry: (entry: Entry) => void;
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
  tab,
  handlers,
  onNavigate,
  onClose,
  onClearError,
  guard,
}: {
  modal: NonNullable<Modal>;
  state: TrackerState;
  day: Day;
  date: string;
  error: string;
  saving: boolean;
  readOnly: boolean;
  navItems: NavItem[];
  /** The open tab, marked in the section menu. */
  tab?: string;
  handlers: TrackerModalHandlers;
  onNavigate: (tab: string) => void;
  onClose: () => void;
  onClearError: () => void;
  /** Asks before a changed form is closed; `onClose` then goes through it. */
  guard?: DiscardGuard;
}) {
  const editedEntry = modal.type === 'entry' && !modal.fromTimer ? modal.entry : undefined;
  const { t, intl } = useTrackerFormat();
  const lt = useLocalizeText();
  const recentBooks = useMemo(
    () => (modal.type === 'reading' ? extractRecentBooks(state.days, date) : null),
    [modal.type, state.days, date],
  );
  const menuTabs = (modal.type === 'navigation' && modal.tabs) || SECONDARY_TABS;
  async function clearReading(form: HTMLFormElement) {
    await handlers.clearReading(form);
    // Deleted and saved while the dialog stays open: the empty form has nothing left to lose.
    const value = (name: string) => (form.elements.namedItem(name) as HTMLInputElement | null)?.value;
    if (!value('pages') && !value('book')) guard?.rebase();
  }
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <section
        id={TRACKER_MODAL_ID}
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-title"
      >
        {guard?.asking && (
          <DiscardQuestion text={t('trk.discardText')} onKeep={guard.keep} onDiscard={guard.discard} />
        )}
        <header>
          <div>
            {modal.type !== 'navigation' && (
              <span className="little-label">{t('trk.modalLabel')}</span>
            )}
            <h2 id="modal-title">
              {modal.type === 'entry'
                ? editedEntry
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
            {navItems.filter((n) => menuTabs.includes(n.id)).map((n, index, list) => (
              <Fragment key={n.id}>
                {n.group === 'workshop' && list[index - 1]?.group !== 'workshop' && (
                  <span className="section-menu-label" aria-hidden="true">
                    {t('nav.groupWorkshop')}
                  </span>
                )}
                {n.group === 'system' && index > 0 && (
                  <span className="section-menu-divider" aria-hidden="true" />
                )}
                <button
                  className="button secondary"
                  aria-current={tab === n.id ? 'page' : undefined}
                  onClick={() => onNavigate(n.id)}
                >
                  <n.icon size={20} />
                  {n.label}
                  {tab === n.id ? <Check size={18} /> : <ArrowRight size={18} />}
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
            onDelete={editedEntry && (() => handlers.deleteEntry(editedEntry))}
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
            clearReading={(form) => void clearReading(form)}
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
            onRefreshDraft={() => {
              onClearError();
              guard?.rebase();
            }}
          />
        )}
        {modal.type === 'exam' && (
          <ExamForm
            state={state}
            exam={modal.exam}
            draft={modal.draft}
            focusTime={modal.focusTime}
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
