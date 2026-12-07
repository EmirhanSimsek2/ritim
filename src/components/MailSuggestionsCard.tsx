import { CalendarPlus, ExternalLink, Mail, StickyNote, X } from 'lucide-react';
import type { Course } from '../lib/model';
import { formatDate } from '../lib/model';
import type { MailSuggestion, MailSuggestionKind } from '../lib/mail-suggestions';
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
}: Props) {
  const t = useT();
  const intl = INTL_LOCALES[useLocale().locale];
  if (suggestions.length === 0) return null;

  const courseById = new Map(courses.map((c) => [c.id, c]));
  const mailAccount = readMailAccount();

  return (
    <section className="card mail-suggestions-card" data-testid="mail-suggestions-card">
      <div className="card-heading">
        <div>
          <h2>{t('mail.suggestionsTitle')}</h2>
          <p>{t('mail.suggestionsSubtitle', { count: suggestions.length })}</p>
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
          const gmailUrl = gmailSearchUrl(item.sender, item.subject, mailAccount);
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
                {dateText && <span className="mail-date-tag">{dateText}</span>}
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
    </section>
  );
}
