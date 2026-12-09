import { useState, type FormEvent } from 'react';
import { Archive, ArchiveRestore, Check, Pencil, Plus, Trash2, Trophy, X } from 'lucide-react';
import { INTL_LOCALES, LocalText, useLocale, useT, type MessageKey } from '../i18n/index.ts';
import {
  MILESTONE_PERIODS,
  addMilestoneCompletion,
  exampleMilestoneGoal,
  milestoneGoalsSchema,
  milestoneProgress,
  mondayOf,
  recentPeriodHistory,
  removeMilestoneCompletion,
  type MilestoneGoal,
  type MilestonePeriod,
  type MilestoneTerm,
} from '../lib/milestone-goals';
import { PROJECT_KINDS, type Project, type ProjectKind } from '../lib/projects';
import '../goals.css';

type Props = {
  goals: readonly MilestoneGoal[];
  projects: readonly Pick<Project, 'id' | 'name' | 'status' | 'kind'>[];
  term: MilestoneTerm | null;
  today: string;
  readOnly?: boolean;
  onSave: (next: MilestoneGoal[], message: string) => Promise<boolean>;
};

const PERIOD_KEYS: Record<MilestonePeriod, MessageKey> = {
  weekly: 'milestone.period.weekly',
  monthly: 'milestone.period.monthly',
  term: 'milestone.period.term',
  once: 'milestone.period.once',
};
const KIND_KEYS: Record<ProjectKind, MessageKey> = {
  school: 'proj.kindSchool',
  hardware: 'proj.kindHardware',
  software: 'proj.kindSoftware',
  other: 'proj.kindOther',
};

const newId = () =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

type Draft = { title: string; period: MilestonePeriod; targetCount: string; unit: string; kind: '' | ProjectKind };
const EMPTY_DRAFT: Draft = { title: '', period: 'monthly', targetCount: '1', unit: '', kind: '' };

/** v3.1 Paket 3: Hedeflerim › Çıktı & Görev Hedefleri (süre hedeflerinden bağımsız, kendi başına kullanılabilir). */
export default function MilestoneGoalsSection({ goals, projects, term, today, readOnly = false, onSave }: Props) {
  const t = useT();
  const intl = INTL_LOCALES[useLocale().locale];
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [logging, setLogging] = useState<string | null>(null);
  const [logDate, setLogDate] = useState(today);
  const [logNote, setLogNote] = useState('');
  const [logProject, setLogProject] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const active = goals.filter((g) => !g.archived);
  const archived = goals.filter((g) => g.archived);
  const disabled = readOnly || busy;

  async function commit(next: MilestoneGoal[], message: string) {
    const parsed = milestoneGoalsSchema.safeParse(next);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? t('milestone.errInvalid'));
      return false;
    }
    setBusy(true);
    setError('');
    try {
      return await onSave(parsed.data, message);
    } finally {
      setBusy(false);
    }
  }

  function startNew() {
    setDraft(EMPTY_DRAFT);
    setEditing('new');
    setError('');
  }
  function startEdit(goal: MilestoneGoal) {
    setDraft({
      title: goal.title,
      period: goal.period,
      targetCount: String(goal.targetCount),
      unit: goal.unit,
      kind: goal.linkedProjectKind ?? '',
    });
    setEditing(goal.id);
    setError('');
  }

  async function submitGoal(event: FormEvent) {
    event.preventDefault();
    const base = {
      title: draft.title.trim(),
      period: draft.period,
      targetCount: Number(draft.targetCount),
      unit: draft.unit.trim(),
      linkedProjectKind: draft.kind || undefined,
    };
    const next =
      editing === 'new'
        ? [...goals, { id: newId(), ...base, completions: [], archived: false, createdAt: Date.now() }]
        : goals.map((g) => (g.id === editing ? { ...g, ...base } : g));
    if (await commit(next, editing === 'new' ? t('milestone.toastAdded') : t('milestone.toastSaved'))) setEditing(null);
  }

  function startLog(goal: MilestoneGoal) {
    setLogging(goal.id);
    setLogDate(today);
    setLogNote('');
    setLogProject('');
    setError('');
  }

  async function submitLog(event: FormEvent, goal: MilestoneGoal) {
    event.preventDefault();
    if (logDate > today) {
      setError(t('milestone.errFuture'));
      return;
    }
    const project = projects.find((p) => p.id === logProject);
    const next = addMilestoneCompletion(goals, goal.id, {
      id: newId(),
      date: logDate,
      note: (logNote.trim() || project?.name || '').slice(0, 80),
      ...(project ? { projectId: project.id } : {}),
    });
    if (await commit(next, t('milestone.toastLogged'))) setLogging(null);
  }

  const periodLabel = (goal: MilestoneGoal) => {
    const base = t(PERIOD_KEYS[goal.period]);
    if (goal.period === 'monthly')
      return `${base} · ${new Intl.DateTimeFormat(intl, { month: 'long', year: 'numeric' }).format(new Date(today + 'T12:00:00Z'))}`;
    if (goal.period === 'weekly')
      return `${base} · ${new Intl.DateTimeFormat(intl, { day: 'numeric', month: 'short' }).format(new Date(mondayOf(today) + 'T12:00:00Z'))}`;
    if (goal.period === 'term' && term) return `${base} · ${term.name}`;
    return base;
  };
  const historyLabel = (goal: MilestoneGoal, key: string) =>
    goal.period === 'monthly'
      ? new Intl.DateTimeFormat(intl, { month: 'short' }).format(new Date(key + '-15T12:00:00Z'))
      : new Intl.DateTimeFormat(intl, { day: 'numeric', month: 'short' }).format(new Date(key + 'T12:00:00Z'));

  const goalForm = (
    <form className="milestone-form" onSubmit={(e) => void submitGoal(e)} data-testid="milestone-goal-form">
      <label className="field">
        <span>{t('milestone.fTitle')}</span>
        <input
          value={draft.title}
          maxLength={80}
          required
          placeholder={t('milestone.fTitlePh')}
          onChange={(e) => setDraft({ ...draft, title: e.target.value })}
        />
      </label>
      <div className="milestone-form-grid">
        <label className="field">
          <span>{t('milestone.fPeriod')}</span>
          <select value={draft.period} onChange={(e) => setDraft({ ...draft, period: e.target.value as MilestonePeriod })}>
            {MILESTONE_PERIODS.map((p) => (
              <option key={p} value={p}>
                {t(PERIOD_KEYS[p])}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>{t('milestone.fTarget')}</span>
          <input
            type="number"
            min={1}
            max={100}
            required
            value={draft.targetCount}
            onChange={(e) => setDraft({ ...draft, targetCount: e.target.value })}
          />
        </label>
        <label className="field">
          <span>{t('milestone.fUnit')}</span>
          <input
            value={draft.unit}
            maxLength={20}
            required
            placeholder={t('milestone.fUnitPh')}
            onChange={(e) => setDraft({ ...draft, unit: e.target.value })}
          />
        </label>
        <label className="field">
          <span>{t('milestone.fKind')}</span>
          <select value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as Draft['kind'] })}>
            <option value="">{t('milestone.fKindNone')}</option>
            {PROJECT_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(KIND_KEYS[k])}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="helper">{t('milestone.fKindHelp')}</p>
      <div className="milestone-form-actions">
        <button type="submit" className="button primary" disabled={disabled}>
          <Check size={16} /> {editing === 'new' ? t('milestone.add') : t('milestone.save')}
        </button>
        <button type="button" className="button secondary" onClick={() => setEditing(null)}>
          {t('milestone.cancel')}
        </button>
      </div>
    </form>
  );

  return (
    <section className="card milestone-section" data-testid="milestone-goals">
      <div className="card-heading">
        <div>
          <h2>{t('milestone.title')}</h2>
          <p>{t('milestone.subtitle')}</p>
        </div>
        {editing !== 'new' && (
          <button type="button" className="button secondary" disabled={disabled} onClick={startNew}>
            <Plus size={16} /> {t('milestone.new')}
          </button>
        )}
      </div>

      {error && (
        <div className="error-banner" role="alert">
          <LocalText text={error} />
        </div>
      )}
      {editing === 'new' && goalForm}

      {active.length === 0 && editing !== 'new' && (
        <div className="milestone-empty">
          <p>{t('milestone.empty')}</p>
          <button
            type="button"
            className="text-button"
            disabled={disabled}
            onClick={() => void commit([...goals, exampleMilestoneGoal(newId(), Date.now())], t('milestone.toastAdded'))}
          >
            <Trophy size={15} /> {t('milestone.example')}
          </button>
        </div>
      )}

      <ul className="milestone-list">
        {active.map((goal) => {
          if (editing === goal.id) return <li key={goal.id}>{goalForm}</li>;
          const progress = milestoneProgress(goal, today, term);
          const history = recentPeriodHistory(goal, today, 6, term);
          const usedProjects = new Set(goal.completions.map((c) => c.projectId).filter(Boolean));
          const doneProjects = projects.filter(
            (p) => p.status === 'done' && !usedProjects.has(p.id) && (!goal.linkedProjectKind || p.kind === goal.linkedProjectKind),
          );
          return (
            <li key={goal.id} className="milestone-card" data-milestone={goal.id} data-met={progress.met ? '1' : '0'}>
              <div className="milestone-top">
                <div className="milestone-name">
                  <strong>{goal.title}</strong>
                  <span className="milestone-badge">{periodLabel(goal)}</span>
                </div>
                <span className={`milestone-progress${progress.met ? ' met' : ''}`} data-testid="milestone-progress">
                  {progress.met && <Check size={15} aria-hidden="true" />}
                  {t('milestone.progress', { done: progress.done, target: progress.target, unit: goal.unit })}
                </span>
              </div>

              {history.length > 1 && (
                <ol className="milestone-history" aria-label={t('milestone.historyAria')}>
                  {history.map((h) => (
                    <li key={h.key} data-state={h.state} className={h.current ? 'current' : undefined}>
                      <span>{historyLabel(goal, h.key)}</span>
                      <b>{h.state === 'met' ? '✓' : h.current || h.done > 0 ? `${h.done}/${goal.targetCount}` : '—'}</b>
                    </li>
                  ))}
                </ol>
              )}

              {progress.completionsInPeriod.length > 0 && (
                <ul className="milestone-completions">
                  {progress.completionsInPeriod.map((c) => (
                    <li key={c.id}>
                      <span>
                        {new Intl.DateTimeFormat(intl, { day: 'numeric', month: 'short' }).format(new Date(c.date + 'T12:00:00Z'))}
                        {c.note ? ` · ${c.note}` : ''}
                      </span>
                      <button
                        type="button"
                        className="icon-button"
                        disabled={disabled}
                        aria-label={t('milestone.removeLog')}
                        title={t('milestone.removeLog')}
                        onClick={() =>
                          void commit(removeMilestoneCompletion(goals, goal.id, c.id), t('milestone.toastRemoved'))
                        }
                      >
                        <X size={14} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              {logging === goal.id ? (
                <form className="milestone-log" onSubmit={(e) => void submitLog(e, goal)} data-testid="milestone-log-form">
                  <label className="field">
                    <span>{t('milestone.logDate')}</span>
                    <input type="date" value={logDate} max={today} required onChange={(e) => setLogDate(e.target.value)} />
                  </label>
                  <label className="field">
                    <span>{t('milestone.logNote')}</span>
                    <input
                      value={logNote}
                      maxLength={80}
                      placeholder={t('milestone.logNotePh')}
                      onChange={(e) => setLogNote(e.target.value)}
                    />
                  </label>
                  {doneProjects.length > 0 && (
                    <label className="field">
                      <span>{t('milestone.logProject')}</span>
                      <select value={logProject} onChange={(e) => setLogProject(e.target.value)}>
                        <option value="">{t('milestone.logProjectNone')}</option>
                        {doneProjects.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <div className="milestone-form-actions">
                    <button type="submit" className="button primary" disabled={disabled}>
                      <Check size={16} /> {t('milestone.logSave')}
                    </button>
                    <button type="button" className="button secondary" onClick={() => setLogging(null)}>
                      {t('milestone.cancel')}
                    </button>
                  </div>
                </form>
              ) : (
                <div className="milestone-actions">
                  <button type="button" className="text-button" disabled={disabled} onClick={() => startLog(goal)}>
                    <Plus size={15} /> {t('milestone.log')}
                  </button>
                  <span className="milestone-tools">
                    <button
                      type="button"
                      className="icon-button"
                      disabled={disabled}
                      aria-label={t('milestone.edit')}
                      title={t('milestone.edit')}
                      onClick={() => startEdit(goal)}
                    >
                      <Pencil size={15} />
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      disabled={disabled}
                      aria-label={t('milestone.archive')}
                      title={t('milestone.archive')}
                      onClick={() =>
                        void commit(
                          goals.map((g) => (g.id === goal.id ? { ...g, archived: true } : g)),
                          t('milestone.toastArchived'),
                        )
                      }
                    >
                      <Archive size={15} />
                    </button>
                    {confirmDelete === goal.id ? (
                      <>
                        <button
                          type="button"
                          className="text-button milestone-danger"
                          disabled={disabled}
                          onClick={() =>
                            void commit(goals.filter((g) => g.id !== goal.id), t('milestone.toastDeleted')).then(() =>
                              setConfirmDelete(null),
                            )
                          }
                        >
                          {t('milestone.confirmDelete')}
                        </button>
                        <button type="button" className="text-button" onClick={() => setConfirmDelete(null)}>
                          {t('milestone.cancel')}
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="icon-button"
                        disabled={disabled}
                        aria-label={t('milestone.delete')}
                        title={t('milestone.delete')}
                        onClick={() => setConfirmDelete(goal.id)}
                      >
                        <Trash2 size={15} />
                      </button>
                    )}
                  </span>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {archived.length > 0 && (
        <div className="milestone-archived">
          <button type="button" className="text-button" aria-expanded={showArchived} onClick={() => setShowArchived((v) => !v)}>
            {t('milestone.archived', { count: archived.length })}
          </button>
          {showArchived && (
            <ul>
              {archived.map((goal) => (
                <li key={goal.id}>
                  <span>{goal.title}</span>
                  <button
                    type="button"
                    className="text-button"
                    disabled={disabled}
                    onClick={() =>
                      void commit(
                        goals.map((g) => (g.id === goal.id ? { ...g, archived: false } : g)),
                        t('milestone.toastRestored'),
                      )
                    }
                  >
                    <ArchiveRestore size={15} /> {t('milestone.restore')}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
