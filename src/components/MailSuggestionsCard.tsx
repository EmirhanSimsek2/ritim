import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Mail, Undo2 } from 'lucide-react';
import type { ScheduleSlot } from '../lib/academics';
import type { Course, Exam } from '../lib/model';
import { today } from '../lib/model';
import type { MailSuggestion } from '../lib/mail-suggestions';
import { listedExamFor } from '../lib/listed-exam.ts';
import { isPastSuggestion } from '../lib/mail-actions';
import { readMailAccount } from '../lib/mail-link.ts';
import type { SuggestionFocus } from '../tracker/useSuggestionFocus';
import { useT } from '../i18n/index.ts';
import MailSuggestionItem, { suggestionElementId, type SuggestionHandlers } from './MailSuggestionItem';
import '../mail-suggestions.css';

type Props = SuggestionHandlers & {
  suggestions: readonly MailSuggestion[];
  courses: readonly Course[];
  /** The exam list: a card about an exam in it updates that entry. */
  exams?: readonly Exam[];
  readOnly?: boolean;
  busyId?: string | null;
  /** v3.1 Paket 4: ek aksiyonlar ve son işlem yapılanlar (geri al). Verilmezse gösterilmez. */
  scheduleSlots?: readonly ScheduleSlot[];
  recentResolved?: readonly MailSuggestion[];
  onUndo?: (suggestion: MailSuggestion) => void;
  /** The suggestion a notification was about: scrolled to and highlighted. */
  focus?: SuggestionFocus | null;
};

export default function MailSuggestionsCard({
  suggestions,
  courses,
  exams = [],
  readOnly = false,
  busyId = null,
  scheduleSlots = [],
  recentResolved = [],
  onUndo,
  focus = null,
  ...handlers
}: Props) {
  const t = useT();
  const [showRecent, setShowRecent] = useState(false);
  const pastRef = useRef<HTMLDetailsElement>(null);
  const shownFocus = useRef<SuggestionFocus | null>(null);

  // Runs again when the list changes: the card may arrive after the page that a notification opened.
  useEffect(() => {
    if (!focus || shownFocus.current === focus) return;
    const pending = suggestions.find((item) => item.id === focus.id);
    const resolved = !pending && recentResolved.some((item) => item.id === focus.id);
    if (!pending && !resolved) return;
    shownFocus.current = focus;
    if (pastRef.current && pending && isPastSuggestion(pending, today())) pastRef.current.open = true;
    if (resolved) setShowRecent(true);
    requestAnimationFrame(() => {
      const card = document.getElementById(suggestionElementId(focus.id));
      card?.scrollIntoView?.({ block: 'center' });
      card?.focus({ preventScroll: true });
    });
  }, [focus, suggestions, recentResolved]);

  if (suggestions.length === 0 && recentResolved.length === 0) return null;

  const courseById = new Map(courses.map((c) => [c.id, c]));
  const mailAccount = readMailAccount();
  const currentDay = today();
  const past = suggestions.filter((item) => isPastSuggestion(item, currentDay));
  const current = suggestions.filter((item) => !isPastSuggestion(item, currentDay));
  const list = (items: readonly MailSuggestion[], isPast: boolean) => (
    <ul className="mail-suggestion-list">
      {items.map((item) => (
        <MailSuggestionItem
          key={item.id}
          item={item}
          course={(item.courseId && courseById.get(item.courseId)) || null}
          listed={listedExamFor(item, exams, currentDay)}
          slots={scheduleSlots}
          mailAccount={mailAccount}
          disabled={readOnly || busyId === item.id}
          past={isPast}
          highlighted={focus?.id === item.id}
          {...handlers}
        />
      ))}
    </ul>
  );

  return (
    <section className="card mail-suggestions-card" data-testid="mail-suggestions-card">
      <div className="card-heading">
        <div>
          <h2>{t('mail.suggestionsTitle')}</h2>
          {current.length > 0 && <p>{t('mail.suggestionsSubtitle', { count: current.length })}</p>}
        </div>
        <Mail size={20} aria-hidden="true" />
      </div>

      {current.length > 0 && list(current, false)}

      {past.length > 0 && (
        <details ref={pastRef} className="mail-past" data-testid="mail-past">
          <summary>
            {t('mail.pastTitle', { count: past.length })}
            <ChevronDown size={14} aria-hidden="true" />
          </summary>
          {list(past, true)}
        </details>
      )}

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
                  <li
                    key={item.id}
                    id={suggestionElementId(item.id)}
                    tabIndex={-1}
                    className={focus?.id === item.id ? 'highlighted' : undefined}
                    data-recent-id={item.id}
                  >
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
