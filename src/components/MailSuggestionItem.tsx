import { useId, useState } from 'react';
import {
  CalendarClock,
  CalendarDays,
  CalendarCheck2,
  CalendarPlus,
  CalendarX2,
  ChevronDown,
  Clock3,
  ExternalLink,
  FolderPlus,
  MapPin,
  StickyNote,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { Course, ScheduleSlot } from '../lib/academics';
import { isRange } from '../lib/exam-range.ts';
import { formatDate, shiftDate, today, weekStart, type Exam } from '../lib/model';
import type { MailSuggestion, MailSuggestionKind } from '../lib/mail-suggestions';
import { planDayChoices, suggestionButtons, type SuggestionAction } from '../lib/mail-actions';
import { gmailSearchUrl } from '../lib/mail-link.ts';
import { placeFromText } from '../lib/suggestion-place.ts';
import { INTL_LOCALES, useLocale, useT, type MessageKey } from '../i18n/index.ts';

export type SuggestionHandlers = {
  onAddExam: (suggestion: MailSuggestion) => void;
  /** Opens the entry of the exam list that this card is about. */
  onUpdateExam?: (suggestion: MailSuggestion) => void;
  /** Opens the exam form at its time field. */
  onAddTime?: (suggestion: MailSuggestion) => void;
  onAddNote: (suggestion: MailSuggestion) => void;
  onDismiss: (suggestion: MailSuggestion) => void;
  onCrossDay?: (suggestion: MailSuggestion) => void;
  onCrossWeek?: (suggestion: MailSuggestion) => void;
  onOpenProject?: (suggestion: MailSuggestion) => void;
  onAddToPlan?: (suggestion: MailSuggestion, date: string) => void;
};

type Props = SuggestionHandlers & {
  item: MailSuggestion;
  course: Course | null;
  /** The same exam in the exam list, if it is there. */
  listed?: Exam | null;
  slots: readonly ScheduleSlot[];
  mailAccount: string;
  disabled: boolean;
  /** Its day has passed: shown without the urgent mark. */
  past?: boolean;
  /** The card a notification asked for. */
  highlighted?: boolean;
};

const KIND_KEY: Record<MailSuggestionKind, MessageKey> = {
  exam: 'mail.kindExam',
  deadline: 'mail.kindDeadline',
  cancellation: 'mail.kindCancellation',
  announcement: 'mail.kindAnnouncement',
};

const ACTION: Record<SuggestionAction, { icon: LucideIcon; label: MessageKey }> = {
  'add-exam': { icon: CalendarPlus, label: 'mail.actionAddExam' },
  'update-exam': { icon: CalendarCheck2, label: 'mail.actionUpdateExam' },
  'add-note': { icon: StickyNote, label: 'mail.actionAddNote' },
  'add-to-plan': { icon: CalendarClock, label: 'mail.actionAddToPlan' },
  'open-project': { icon: FolderPlus, label: 'mail.actionOpenProject' },
  'cross-day': { icon: CalendarX2, label: 'mail.actionCrossDay' },
  'cross-week': { icon: CalendarX2, label: 'mail.actionCrossWeek' },
};

export const suggestionElementId = (id: string) => `suggestion-${id}`;

/** Date with time, and the place, on their own line; what an exam or deadline lacks is said, not left out. */
function WhenRow({
  item,
  listed,
  disabled,
  onAddTime,
}: {
  item: MailSuggestion;
  listed: Exam | null;
  disabled: boolean;
  onAddTime?: (suggestion: MailSuggestion) => void;
}) {
  const t = useT();
  const intl = INTL_LOCALES[useLocale().locale];
  const dated = item.kind === 'exam' || item.kind === 'deadline';
  const place = placeFromText(item.summary, item.title, item.subject);
  const date = item.startDate
    ? item.endDate && item.endDate !== item.startDate
      ? `${formatDate(item.startDate, false, intl)} – ${formatDate(item.endDate, false, intl)}`
      : formatDate(item.startDate, false, intl)
    : null;
  const day = item.startDate || (listed && !isRange(listed) && listed.start);
  const missing = dated && (!day || !(item.startTime || listed?.time));
  if (!date && !place && !missing && !listed) return null;
  const listedDays = listed?.start
    ? [formatDate(listed.start, false, intl), isRange(listed) && formatDate(listed.end, false, intl)].filter(Boolean).join(' – ')
    : '';
  return (
    <div className="mail-suggestion-when" data-testid="mail-suggestion-when">
      {date && (
        <span>
          <CalendarDays size={14} aria-hidden="true" />
          <span className="mail-date-tag">{item.startTime ? `${date} · ${item.startTime}` : date}</span>
        </span>
      )}
      {missing && onAddTime && (
        <button type="button" className="text-button" disabled={disabled} onClick={() => onAddTime(item)}>
          <Clock3 size={14} aria-hidden="true" />
          {t(day ? 'mail.addTime' : 'mail.addDate')}
        </button>
      )}
      {place ? (
        <span data-testid="mail-suggestion-place">
          <MapPin size={14} aria-hidden="true" />
          {place}
        </span>
      ) : (
        item.kind === 'exam' && (
          <span className="mail-when-missing">
            <MapPin size={14} aria-hidden="true" />
            {t('mail.placeMissing')}
          </span>
        )
      )}
      {listed && (
        <span className="mail-when-listed" data-testid="mail-suggestion-listed">
          <CalendarCheck2 size={14} aria-hidden="true" />
          {t('mail.listed', { exam: [listed.label, listedDays, listed.time].filter(Boolean).join(' · ') })}
        </span>
      )}
    </div>
  );
}

/** "Which day?" under "Add to plan": one tap for the usual days, any other day through the date field. */
function PlanDayPicker({
  id,
  due,
  disabled,
  onPick,
}: {
  id: string;
  due: string | null;
  disabled: boolean;
  onPick: (date: string) => void;
}) {
  const t = useT();
  const intl = INTL_LOCALES[useLocale().locale];
  const [other, setOther] = useState('');
  const now = today();
  const label = (day: string) =>
    day === now
      ? t('mail.planToday')
      : day === shiftDate(now, 1)
        ? t('mail.planTomorrow')
        : t('mail.planDayBefore', { date: formatDate(day, false, intl) });
  return (
    <div className="mail-plan-days" id={id} role="group" aria-label={t('mail.planWhichDay')} data-testid="mail-plan-days">
      <span>{t('mail.planWhichDay')}</span>
      {planDayChoices(now, due).map((day) => (
        <button key={day} type="button" className="button secondary" disabled={disabled} data-plan-day={day} onClick={() => onPick(day)}>
          {label(day)}
        </button>
      ))}
      <input
        type="date"
        aria-label={t('mail.planOtherDay')}
        min={now}
        value={other}
        disabled={disabled}
        onChange={(e) => setOther(e.target.value)}
      />
      <button type="button" className="button secondary" disabled={disabled || !other || other < now} onClick={() => onPick(other)}>
        {t('mail.planAddOther')}
      </button>
    </div>
  );
}

/** One suggestion: what, when and where, one main button for its kind, everything else under "More". */
export default function MailSuggestionItem({
  item,
  course,
  listed = null,
  slots,
  mailAccount,
  disabled,
  past = false,
  highlighted = false,
  onAddExam,
  onUpdateExam,
  onAddTime,
  onAddNote,
  onDismiss,
  onCrossDay,
  onCrossWeek,
  onOpenProject,
  onAddToPlan,
}: Props) {
  const t = useT();
  const intl = INTL_LOCALES[useLocale().locale];
  const pickerId = useId();
  const [picking, setPicking] = useState(false);
  const urgent = item.urgency === 'high' && !past;
  const isCanvas = item.source === 'canvas';
  const gmailUrl = isCanvas ? null : gmailSearchUrl(item.sender, item.subject, mailAccount);
  // Only an https Canvas link is rendered as href (the value comes from the Canvas API via the Worker).
  const canvasUrl = isCanvas && item.link && /^https:\/\//i.test(item.link) ? item.link : null;

  const run: Record<SuggestionAction, (() => void) | undefined> = {
    'add-exam': () => onAddExam(item),
    'update-exam': onUpdateExam && (() => onUpdateExam(item)),
    'add-note': () => onAddNote(item),
    'add-to-plan': onAddToPlan && (() => setPicking((open) => !open)),
    'open-project': onOpenProject && (() => onOpenProject(item)),
    'cross-day': onCrossDay && (() => onCrossDay(item)),
    'cross-week': onCrossWeek && (() => onCrossWeek(item)),
  };
  const [main, ...more] = suggestionButtons(item, slots, Boolean(listed && onUpdateExam)).filter((action) => run[action]);
  const button = (action: SuggestionAction, className: string) => {
    const { icon: Icon, label } = ACTION[action];
    const picker = action === 'add-to-plan' ? { 'aria-expanded': picking, 'aria-controls': pickerId } : {};
    return (
      <button
        key={action}
        type="button"
        className={className}
        disabled={disabled}
        data-mail-action={action}
        onClick={run[action]}
        {...picker}
      >
        <Icon size={15} aria-hidden="true" />
        {action === 'cross-week'
          ? t(label, { date: formatDate(weekStart(today()), false, intl) })
          : t(action === 'add-exam' && listed && onUpdateExam ? 'mail.actionAddSeparate' : label)}
      </button>
    );
  };

  return (
    <li
      id={suggestionElementId(item.id)}
      tabIndex={-1}
      className={['mail-suggestion-item', urgent && 'urgent', highlighted && 'highlighted'].filter(Boolean).join(' ')}
      data-testid={`mail-suggestion-${item.id}`}
    >
      <div className="mail-suggestion-meta">
        <span className={`mail-kind-badge ${urgent ? 'urgent' : ''}`}>{t(KIND_KEY[item.kind])}</span>
        <span className="mail-course-tag">{course ? course.code || course.name : t('mail.courseGeneral')}</span>
        {isCanvas && <span className="mail-course-tag">{t('mail.sourceCanvas')}</span>}
      </div>

      <h3 className="mail-suggestion-title">{item.title}</h3>
      <WhenRow item={item} listed={listed} disabled={disabled} onAddTime={onAddTime} />
      {item.summary && <p className="mail-suggestion-summary">{item.summary}</p>}
      {(item.sender || item.subject) && (
        <p className="mail-suggestion-source">
          {[item.sender, item.subject ? `"${item.subject}"` : ''].filter(Boolean).join(' · ')}
        </p>
      )}
      {(gmailUrl || canvasUrl) && (
        <a className="mail-suggestion-open" href={(gmailUrl || canvasUrl)!} target="_blank" rel="noopener noreferrer">
          <ExternalLink size={14} aria-hidden="true" />
          {t(gmailUrl ? 'mail.openInGmail' : 'mail.openInCanvas')}
        </a>
      )}

      <div className="mail-suggestion-actions">
        {button(main, 'button primary')}
        <details className="mail-more">
          <summary className="button secondary">
            {t('mail.more')}
            <ChevronDown size={14} aria-hidden="true" />
          </summary>
          <div className="mail-more-list">
            {more.map((action) => button(action, 'button secondary'))}
            <button type="button" className="button secondary" disabled={disabled} data-mail-action="dismiss" onClick={() => onDismiss(item)}>
              <X size={15} aria-hidden="true" />
              {t('mail.actionDismiss')}
            </button>
          </div>
        </details>
      </div>
      {picking && onAddToPlan && (
        <PlanDayPicker id={pickerId} due={item.startDate} disabled={disabled} onPick={(date) => onAddToPlan(item, date)} />
      )}
    </li>
  );
}
