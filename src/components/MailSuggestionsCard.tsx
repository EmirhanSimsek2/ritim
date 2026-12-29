import { useState } from 'react';
import { CalendarClock, CalendarPlus, CalendarX2, ExternalLink, FolderPlus, Mail, StickyNote, Undo2, X } from 'lucide-react';
import type { Course } from '../lib/model';
import { formatDate, today, weekStart } from '../lib/model';
import type { MailSuggestion, MailSuggestionKind } from '../lib/mail-suggestions';
import { mailSuggestionActions } from '../lib/mail-actions';
import { gmailSearchUrl, readMailAccount } from '../lib/mail-link.ts';
import { INTL_LOCALES, useLocale, useT, type MessageKey } from '../i18n/index.ts';
import '../mail-suggestions.css';

type Props = {
  suggestions: readonly MailSuggestion[];
  courses: readonly Course[];
  readOnly?: boolean;
  busyId?: string | null;
  onAddExam: (suggestion: MailSuggestion) => void;
  onAddNote: (suggestion: MailSuggestion) => void;
  onDismiss: (suggestion: MailSuggestion) => void;
  /** v3.1 Paket 4: ek aksiyonlar ve son işlem yapılanlar (geri al). Verilmezse gösterilmez. */
  scheduleSlots?: readonly { courseId: string }[];
  recentResolved?: readonly MailSuggestion[];
  onCrossWeek?: (suggestion: MailSuggestion) => void;
  onOpenProject?: (suggestion: MailSuggestion) => void;
  onAddToPlan?: (suggestion: MailSuggestion) => void;
  onUndo?: (suggestion: MailSuggestion) => void;
};

const KIND_KEY: Record<MailSuggestionKind, MessageKey> = {
  exam: 'mail.kindExam',
  deadline: 'mail.kindDeadline',
  cancellation: 'mail.kindCancellation',
  announcement: 'mail.kindAnnouncement',
};

export default function MailSuggestionsCard({
  suggestions,
  courses,
  readOnly = false,
  busyId = null,
  onAddExam,
  onAddNote,
  onDismiss,
  scheduleSlots = [],
  recentResolved = [],
  onCrossWeek,
  onOpenProject,
  onAddToPlan,
  onUndo,
}: Props) {
  const t = useT();
  const intl = INTL_LOCALES[useLocale().locale];
  const [showRecent, setShowRecent] = useState(false);
  if (suggestions.length === 0 && recentResolved.length === 0) return null;

  const courseById = new Map(courses.map((c) => [c.id, c]));
  const mailAccount = readMailAccount();

  return (
    <section className="card mail-suggestions-card" data-testid="mail-suggestions-card">
      <div className="card-heading">
        <div>
          <h2>{t('mail.suggestionsTitle')}</h2>
          {suggestions.length > 0 && <p>{t('mail.suggestionsSubtitle', { count: suggestions.length })}</p>}
        </div>
        <Mail size={20} aria-hidden="true" />
      </div>

      <ul className="mail-suggestion-list">
        {suggestions.map((item) => {
          const course = item.courseId ? courseById.get(item.courseId) : null;
          const busy = busyId === item.id;
          const disabled = readOnly || busy;
          const dateText = item.startDate
            ? item.endDate && item.endDate !== item.startDate
              ? `${formatDate(item.startDate, false, intl)} – ${formatDate(item.endDate, false, intl)}`
              : formatDate(item.startDate, false, intl)
            : null;
          const isCanvas = item.source === 'canvas';
          const gmailUrl = isCanvas ? null : gmailSearchUrl(item.sender, item.subject, mailAccount);
          // Only an https Canvas link is rendered as href (the value comes from the Canvas API via the Worker).
          const canvasUrl = isCanvas && item.link && /^https:\/\//i.test(item.link) ? item.link : null;
          const extra = mailSuggestionActions(item, scheduleSlots);
          const crossWeekDate = formatDate(weekStart(item.startDate ?? today()), false, intl);
          return (
            <li
              key={item.id}
              className={`mail-suggestion-item ${item.urgency === 'high' ? 'urgent' : ''}`}
              data-testid={`mail-suggestion-${item.id}`}
            >
              <div className="mail-suggestion-meta">
                <span className={`mail-kind-badge ${item.urgency === 'high' ? 'urgent' : ''}`}>
                  {t(KIND_KEY[item.kind])}
                </span>
                <span className="mail-course-tag">
                  {course ? course.code || course.name : t('mail.courseGeneral')}
                </span>
                {isCanvas && <span className="mail-course-tag">{t('mail.sourceCanvas')}</span>}
                {dateText && (
                  <span className="mail-date-tag">{item.startTime ? `${dateText} · ${item.startTime}` : dateText}</span>
                )}
              </div>

              <h3 className="mail-suggestion-title">{item.title}</h3>
              {item.summary && <p className="mail-suggestion-summary">{item.summary}</p>}
              {(item.sender || item.subject) && (
                <p className="mail-suggestion-source">
                  {[item.sender, item.subject ? `"${item.subject}"` : ''].filter(Boolean).join(' · ')}
                </p>
              )}
              {gmailUrl && (
                <a
                  className="mail-suggestion-open"
                  href={gmailUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <ExternalLink size={14} aria-hidden="true" />
                  {t('mail.openInGmail')}
                </a>
              )}
              {canvasUrl && (
                <a className="mail-suggestion-open" href={canvasUrl} target="_blank" rel="noopener noreferrer">
                  <ExternalLink size={14} aria-hidden="true" />
                  {t('mail.openInCanvas')}
                </a>
              )}

              <div className="mail-suggestion-actions">
                <button
                  type="button"
                  className="button primary"
                  disabled={disabled}
                  onClick={() => onAddExam(item)}
                >
                  <CalendarPlus size={15} aria-hidden="true" />
                  {t('mail.actionAddExam')}
                </button>
                <button
                  type="button"
                  className="button secondary"
                  disabled={disabled}
                  onClick={() => onAddNote(item)}
                >
                  <StickyNote size={15} aria-hidden="true" />
                  {t('mail.actionAddNote')}
                </button>
                {extra.crossWeek && onCrossWeek && (
                  <button
                    type="button"
                    className="button secondary"
                    disabled={disabled}
                    data-mail-action="cross-week"
                    onClick={() => onCrossWeek(item)}
                  >
                    <CalendarX2 size={15} aria-hidden="true" />
                    {t('mail.actionCrossWeek', { date: crossWeekDate })}
                  </button>
                )}
                {extra.openProject && onOpenProject && (
                  <button
                    type="button"
                    className="button secondary"
                    disabled={disabled}
                    data-mail-action="open-project"
                    onClick={() => onOpenProject(item)}
                  >
                    <FolderPlus size={15} aria-hidden="true" />
                    {t('mail.actionOpenProject')}
                  </button>
                )}
                {extra.addToPlan && onAddToPlan && (
                  <button
                    type="button"
                    className="button secondary"
                    disabled={disabled}
                    data-mail-action="add-to-plan"
                    onClick={() => onAddToPlan(item)}
                  >
                    <CalendarClock size={15} aria-hidden="true" />
                    {t('mail.actionAddToPlan')}
                  </button>
                )}
                <button
                  type="button"
                  className="text-button"
                  disabled={disabled}
                  onClick={() => onDismiss(item)}
                >
                  <X size={15} aria-hidden="true" />
                  {t('mail.actionDismiss')}
                </button>
              </div>
            </li>
          );
        })}
      </ul>

      {recentResolved.length > 0 && onUndo && (
        <div className="mail-recent" data-testid="mail-recent">
          <button
            type="button"
            className="text-button"
            aria-expanded={showRecent}
            onClick={() => setShowRecent((v) => !v)}
          >
            {t('mail.recentTitle', { count: recentResolved.length })}
          </button>
          {showRecent && (
            <>
              <p className="helper">{t('mail.undoHint')}</p>
              <ul className="mail-recent-list">
                {recentResolved.map((item) => (
                  <li key={item.id} data-recent-id={item.id}>
                    <span>
                      <strong>{item.title}</strong>
                      <small>{item.status === 'accepted' ? t('mail.statusAccepted') : t('mail.statusDismissed')}</small>
                    </span>
                    <button
                      type="button"
                      className="text-button"
                      disabled={readOnly || busyId === item.id}
                      onClick={() => onUndo(item)}
                    >
                      <Undo2 size={14} aria-hidden="true" />
                      {t('mail.undo')}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </section>
  );
}
