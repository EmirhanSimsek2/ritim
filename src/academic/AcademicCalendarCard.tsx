import { useState, type ReactNode } from 'react';
import { CalendarDays, CalendarSync, ChevronDown, Pencil, Plus, Trash2 } from 'lucide-react';
import { LocalText, useT } from '../i18n/index.ts';
import { KIND_KEYS, useDateRange } from './calendar-ui';
import {
  CALENDAR_KINDS,
  academicCalendarSchema,
  applyTermProposals,
  sortEvents,
  termProposals,
  type AcademicCalendar,
  type CalendarEvent,
  type CalendarKind,
  type TermProposal,
} from '../lib/academic-calendar';
import { activeTerm, type AcademicTerm } from '../lib/academics';
import { restoreCalendarEvent } from '../lib/undo-restore';
import { today, type TrackerState } from '../lib/model';
import type { UndoableNotice } from '../tracker/types';
import '../academic-calendar.css';

type Props = {
  state: TrackerState;
  readOnly?: boolean;
  onSave: (patch: { academicCalendar?: AcademicCalendar; terms?: AcademicTerm[] }, message: string) => Promise<boolean>;
  /** Term editor supplied by CoursesView. */
  termEditor?: ReactNode;
  /** Shows "deleted" with an Undo button after a delete was saved. */
  onUndoable?: UndoableNotice;
};

/** Courses tab card: academic calendar events, AGÜ seed, make-up days and term weeks derived from the calendar. */
export default function AcademicCalendarCard({ state, readOnly = false, onSave, termEditor, onUndoable }: Props) {
  const t = useT();
  const range = useDateRange();
  const calendar: AcademicCalendar = state.academicCalendar ?? { events: [], source: '' };
  const [editing, setEditing] = useState<CalendarEvent | null>(null);
  const [showPast, setShowPast] = useState(false);
  const [proposals, setProposals] = useState<TermProposal[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const disabled = readOnly || busy;
  const now = today();
  const events = sortEvents(calendar.events);
  const upcoming = events.filter((e) => e.end >= now);
  const visible = showPast ? events : upcoming;
  const hiddenPast = events.length - upcoming.length;
  const nextEvent = upcoming[0] ?? null;
  const expanded = open || events.length === 0;

  async function commit(patch: { academicCalendar?: AcademicCalendar; terms?: AcademicTerm[] }, message: string) {
    if (patch.academicCalendar) {
      const parsed = academicCalendarSchema.safeParse(patch.academicCalendar);
      if (!parsed.success) {
        setError(parsed.error.issues[0]?.message ?? t('cal.errInvalid'));
        return false;
      }
      patch = { ...patch, academicCalendar: parsed.data };
    }
    setBusy(true);
    setError('');
    try {
      return await onSave(patch, message);
    } finally {
      setBusy(false);
    }
  }

  async function seed() {
    const { aguCalendar2026 } = await import('../lib/academic-calendar-seed');
    const seeded = aguCalendar2026();
    const have = new Set(calendar.events.map((e) => e.id));
    const ok = await commit(
      {
        academicCalendar: {
          source: calendar.source || seeded.source,
          events: [...calendar.events, ...seeded.events.filter((e) => !have.has(e.id))],
        },
      },
      t('cal.toastSeeded'),
    );
    if (ok) setOpen(true);
  }

  async function saveEvent(event: CalendarEvent) {
    const exists = calendar.events.some((e) => e.id === event.id);
    if (
      await commit(
        { academicCalendar: { ...calendar, events: exists ? calendar.events.map((e) => (e.id === event.id ? event : e)) : [...calendar.events, event] } },
        t('cal.toastSaved'),
      )
    ) {
      setOpen(true);
      setEditing(null);
    }
  }

  async function deleteEvent(event: CalendarEvent) {
    const index = calendar.events.findIndex((e) => e.id === event.id);
    const message = t('cal.toastDeleted');
    if (await commit({ academicCalendar: { ...calendar, events: calendar.events.filter((e) => e.id !== event.id) } }, message))
      onUndoable?.(message, (latest) => restoreCalendarEvent(latest, event, index, calendar.source));
  }

  const existingTerms = state.terms ?? [];
  const currentTerm = activeTerm(state);

  return (
    <details
      className={`card academic-calendar collapsible-card ${expanded ? 'is-open' : ''}`}
      data-testid="academic-calendar"
      open={expanded}
      onToggle={(e) => {
        if (events.length === 0) return;
        setOpen(e.currentTarget.open);
      }}
    >
      <summary
        className="collapsible-trigger"
        data-testid="academic-calendar-toggle"
        onClick={(e) => {
          if (events.length === 0) e.preventDefault();
        }}
      >
        <CalendarDays size={17} aria-hidden="true" className="collapsible-lead-icon" />
        <span className="collapsible-title-group">
          <span className="collapsible-title-row">
            <span className="collapsible-title">{t('cal.title')}</span>
            {events.length > 0 && (
              <span className="collapsible-count">{upcoming.length || events.length}</span>
            )}
          </span>
          {!expanded && (
            <small className="collapsible-preview">
              {nextEvent
                ? `${range(nextEvent.start, nextEvent.end)} · ${nextEvent.label}`
                : t('cal.activeTerm', { name: currentTerm.name })}
            </small>
          )}
        </span>
        <ChevronDown size={17} aria-hidden="true" className="collapsible-chevron" />
      </summary>

      <div className="collapsible-body">
          <div className="academic-calendar-subbar">
            <p className="helper">
              {t('cal.subtitle')}
              {calendar.source && ` · ${calendar.source}`}
            </p>
            <span className="academic-head-actions">
              {events.some((e) => e.kind === 'term') && (
                <button
                  type="button"
                  className="button secondary"
                  disabled={disabled}
                  onClick={() => setProposals(termProposals(calendar, existingTerms))}
                >
                  <CalendarSync size={15} /> {t('cal.syncTerms')}
                </button>
              )}
              {!editing && (
                <button
                  type="button"
                  className="button secondary"
                  disabled={disabled}
                  onClick={() =>
                    setEditing({
                      id: `ev-${crypto.randomUUID().slice(0, 8)}`,
                      kind: 'holiday',
                      label: '',
                      start: now,
                      end: now,
                    })
                  }
                >
                  <Plus size={15} /> {t('cal.add')}
                </button>
              )}
            </span>
          </div>

          {error && (
            <div className="error-banner" role="alert">
              <LocalText text={error} />
            </div>
          )}

          {events.length === 0 && (
            <div className="academic-empty">
              <p>{t('cal.empty')}</p>
              <button type="button" className="button primary" disabled={disabled} onClick={() => void seed()}>
                <CalendarDays size={16} /> {t('cal.seed')}
              </button>
            </div>
          )}

          {termEditor}

          {proposals && (
            <div className="calendar-proposals" data-testid="calendar-term-proposals">
              <h3>{t('cal.syncTitle')}</h3>
              <p className="helper">{t('cal.syncHelp')}</p>
              {proposals.length === 0 ? (
                <p className="helper">{t('cal.syncNone')}</p>
              ) : (
                <ul>
                  {proposals.map((p) => (
                    <li key={p.event.id}>
                      <strong>{p.match?.name ?? p.event.label}</strong>{' '}
                      {t('cal.syncRow', {
                        start: range(p.weekOneStart, p.weekOneStart),
                        weeks: p.totalWeeks,
                        breaks: p.breakWeeks.length ? p.breakWeeks.join(', ') : t('cal.syncNoBreak'),
                      })}
                      {p.match ? (
                        <small>
                          {' '}
                          {t('cal.syncWas', {
                            weeks: p.match.totalWeeks,
                            breaks: p.match.breakWeeks.length ? p.match.breakWeeks.join(', ') : t('cal.syncNoBreak'),
                          })}
                        </small>
                      ) : (
                        <small> {t('cal.syncNew')}</small>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              <div className="academic-form-actions">
                <button type="button" className="button secondary" onClick={() => setProposals(null)}>
                  {t('quick.cancel')}
                </button>
                <button
                  type="button"
                  className="button primary"
                  disabled={disabled || proposals.length === 0}
                  onClick={async () => {
                    if (await commit({ terms: applyTermProposals(existingTerms, proposals, now) }, t('cal.toastTermsSynced'))) setProposals(null);
                  }}
                >
                  {t('cal.syncApply')}
                </button>
              </div>
            </div>
          )}

          {editing && (
            <CalendarEventEditor event={editing} disabled={disabled} onCancel={() => setEditing(null)} onSave={(e) => void saveEvent(e)} />
          )}

          {visible.length > 0 && (
            <ul className="calendar-events">
              {visible.map((e) => (
                <li key={e.id} data-kind={e.kind} data-event={e.id} data-current={e.start <= now && now <= e.end ? '1' : '0'}>
                  <span className="calendar-date">{range(e.start, e.end)}</span>
                  <span className="calendar-kind" data-kind={e.kind}>
                    {t(KIND_KEYS[e.kind])}
                  </span>
                  <span className="calendar-label">
                    {e.label}
                    {e.fromTime && (
                      <small>
                        {t('cal.fromTime', { time: e.fromTime })}
                        {e.unconfirmed && ` · ${t('cal.unconfirmed')}`}
                      </small>
                    )}
                    {e.kind === 'makeup' && (
                      <small data-testid="makeup-follows">
                        {e.makeupFor ? t('cal.makeupFollows', { date: range(e.makeupFor, e.makeupFor) }) : t('cal.makeupUnset')}
                      </small>
                    )}
                  </span>
                  <span className="calendar-actions">
                    <button type="button" className="icon-button" aria-label={t('cal.edit', { label: e.label })} disabled={disabled} onClick={() => setEditing(e)}>
                      <Pencil size={14} />
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={t('cal.delete', { label: e.label })}
                      disabled={disabled}
                      onClick={() => void deleteEvent(e)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {events.length > 0 && (
            <p className="helper calendar-footer">
              {t('cal.activeTerm', { name: currentTerm.name })}
              {hiddenPast > 0 && (
                <>
                  {' · '}
                  <button type="button" className="text-button" onClick={() => setShowPast(!showPast)}>
                    {showPast ? t('cal.hidePast') : t('cal.showPast', { count: hiddenPast })}
                  </button>
                </>
              )}
            </p>
          )}
        </div>
    </details>
  );
}

function CalendarEventEditor({
  event,
  disabled,
  onCancel,
  onSave,
}: {
  event: CalendarEvent;
  disabled: boolean;
  onCancel: () => void;
  onSave: (event: CalendarEvent) => void;
}) {
  const t = useT();
  const [kind, setKind] = useState<CalendarKind>(event.kind);
  return (
    <form
      className="academic-form calendar-editor"
      data-testid="calendar-event-editor"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const text = (name: string) => String(f.get(name) ?? '').trim();
        const start = text('start');
        const next: CalendarEvent = { id: event.id, kind, label: text('label'), start, end: text('end') || start };
        const fromTime = text('fromTime');
        if ((kind === 'holiday' || kind === 'break') && fromTime) {
          next.fromTime = fromTime;
          if (event.unconfirmed && fromTime === event.fromTime) next.unconfirmed = true;
        }
        if (kind === 'makeup') next.makeupFor = text('makeupFor') || null;
        onSave(next);
      }}
    >
      <label className="field">
        <span>{t('cal.fKind')}</span>
        <select name="kind" value={kind} onChange={(e) => setKind(e.target.value as CalendarKind)}>
          {CALENDAR_KINDS.map((k) => (
            <option key={k} value={k}>
              {t(KIND_KEYS[k])}
            </option>
          ))}
        </select>
      </label>
      <label className="field academic-span-2">
        <span>{t('cal.fLabel')}</span>
        <input name="label" required maxLength={100} defaultValue={event.label} />
      </label>
      <label className="field">
        <span>{t('cal.fStart')}</span>
        <input name="start" type="date" required defaultValue={event.start} />
      </label>
      <label className="field">
        <span>{t('cal.fEnd')}</span>
        <input name="end" type="date" defaultValue={event.end} />
      </label>
      {(kind === 'holiday' || kind === 'break') && (
        <label className="field">
          <span>{t('cal.fFromTime')}</span>
          <input name="fromTime" type="time" defaultValue={event.fromTime ?? ''} />
          <small>{t('cal.fFromTimeHelp')}</small>
        </label>
      )}
      {kind === 'makeup' && (
        <label className="field">
          <span>{t('cal.fMakeupFor')}</span>
          <input name="makeupFor" type="date" defaultValue={event.makeupFor ?? ''} />
          <small>{t('cal.fMakeupForHelp')}</small>
        </label>
      )}
      <div className="academic-form-actions">
        <button type="button" className="button secondary" onClick={onCancel}>
          {t('quick.cancel')}
        </button>
        <button type="submit" className="button primary" disabled={disabled}>
          {t('quick.save')}
        </button>
      </div>
    </form>
  );
}
