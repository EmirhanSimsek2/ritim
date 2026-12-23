import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import {
  Plus,
  MapPin,
  Layers,
  GripVertical,
  ChevronLeft,
  ChevronRight,
  X,
  Pencil,
  Trash2,
  Copy,
  Check,
  Play,
  Star,
  ArrowRight,
  CalendarDays,
  Clock3,
} from 'lucide-react';
import { activeCourses, resolveCourses } from './lib/academics';
import { useMediaQuery } from './lib/device';
import { focusDialogStart } from './lib/dialog-focus';
import {
  blankDay,
  dateSchema,
  formatDate,
  shiftDate,
  today,
  type TrackerState,
} from './lib/model';
import {
  adjustBlock,
  blockCategoryForPlan,
  blockSchema,
  blocksSchema,
  clock,
  conflictingBlock,
  copyableBlocks,
  dayExample,
  planKind,
  planTemplatesSchema,
  toMinutes,
  type PlanKind,
  type TimeBlock,
} from './lib/timeline';
import {
  applyPlanTemplate,
  movePlanBlock,
  setPlanOutcome,
} from './lib/plan-actions';
import { PlanDaySummary } from './components/PlanResults';
import PlanBacklog from './components/PlanBacklog';
import DailyStudyGoal from './components/DailyStudyGoal';
import {
  INTL_LOCALES,
  useLocale,
  useT,
  type MessageKey,
  LocalText
} from './i18n/index.ts';
import './timeline.css';

type Props = {
  state: TrackerState;
  date: string;
  onDate: (date: string) => void;
  save: (state: TrackerState, message?: string) => Promise<boolean>;
  saving: boolean;
  readOnly?: boolean;
  onEditing: (editing: boolean) => void;
  error: string;
  onStart: (block: TimeBlock) => Promise<void>;
};
type Draft = Partial<TimeBlock> & {
  lane: TimeBlock['lane'];
  start: number;
  end: number;
};
type Drag = {
  block: TimeBlock;
  mode: 'move' | 'start' | 'end';
  y: number;
  scroll: number;
  pointerY: number;
  current: TimeBlock;
};
const PX = 0.8;
/** From here up the agenda and the timeline are side by side; below it one of them is chosen. */
const SPLIT_VIEW = '(min-width: 1101px)';
/** How much text a block has room for: one line, or a one-line title with the time under it. */
function blockSize(minutes: number) {
  if (minutes < 45) return 'compact';
  if (minutes < 60) return 'compact compact-tall';
  return minutes < 90 ? 'snug' : '';
}
const WEEKDAY_KEYS: MessageKey[] = [
  'plan.weekday0',
  'plan.weekday1',
  'plan.weekday2',
  'plan.weekday3',
  'plan.weekday4',
  'plan.weekday5',
  'plan.weekday6',
];
function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}

export function BlockDialog({
  draft,
  date,
  state,
  saving,
  onClose,
  onSave,
  onDelete,
  errorMessage,
}: {
  draft: Draft;
  date: string;
  state: TrackerState;
  saving: boolean;
  onClose: () => void;
  onSave: (block: TimeBlock) => Promise<boolean>;
  onDelete?: () => Promise<void>;
  errorMessage: string;
}) {
  const t = useT();
  const { locale } = useLocale();
  const [error, setError] = useState('');
  const [flexible, setFlexible] = useState(draft.flexible ?? false);
  const [midnight, setMidnight] = useState(draft.end === 1440);
  const [kind, setKind] = useState<PlanKind>(() => planKind(draft.category));
  const [subject, setSubject] = useState(draft.subject ?? '');
  const location = draft.lane === 'location';
  const latest = useRef({ onClose, saving });
  latest.current = { onClose, saving };
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null,
      overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const root = document.querySelector<HTMLElement>('[data-block-dialog]');
    const items = () =>
      Array.from(
        root?.querySelectorAll<HTMLElement>(
          'button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),summary',
        ) ?? [],
      ).filter((item) => item.getClientRects().length > 0);
    focusDialogStart(root);
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !latest.current.saving)
        latest.current.onClose();
      if (event.key === 'Tab') {
        const list = items(),
          first = list[0],
          last = list.at(-1);
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener('keydown', key);
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener('keydown', key);
      previous?.focus();
    };
  }, []);
  async function submit(form: HTMLFormElement) {
    setError('');
    if (!location && !subject.trim()) {
      setError(t(kind === 'study' ? 'plan.pickCourse' : 'plan.pickActivity'));
      return;
    }
    const values = new FormData(form);
    const start = flexible ? 0 : toMinutes(String(values.get('start')));
    const end = flexible
      ? Number(values.get('minutes'))
      : midnight
        ? 1440
        : toMinutes(String(values.get('end')));
    const parsed = blockSchema.safeParse({
      ...draft,
      id: draft.id ?? crypto.randomUUID(),
      title: values.get('title'),
      start,
      end,
      category: location
        ? 'other'
        : blockCategoryForPlan(kind, subject, draft.category, draft.subject ?? ''),
      status: values.get('status') ?? draft.status ?? 'planned',
      approximate: values.get('approximate') === 'on',
      notes: values.get('notes') ?? '',
      place: values.get('place') ?? '',
      priority: values.get('priority') === 'on',
      flexible: !location && flexible,
      subject: location ? '' : subject,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? t('plan.checkTimes'));
      return;
    }
    if (date > today() && parsed.data.status !== 'planned') {
      setError(t('plan.futurePlanOnlyDialog'));
      return;
    }
    if (await onSave(parsed.data)) onClose();
  }
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) onClose();
      }}
    >
      <section
        className="modal plan-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="block-dialog-title"
        data-block-dialog
      >
        <header>
          <div>
            <span className="little-label">
              {formatDate(date, true, INTL_LOCALES[locale])}
            </span>
            <h2 id="block-dialog-title">
              {draft.id
                ? t('plan.dialogEdit')
                : location
                  ? t('plan.dialogAddLocation')
                  : t('plan.dialogAdd')}
            </h2>
          </div>
          <button
            className="icon-button"
            aria-label={t('plan.closeDialog')}
            onClick={onClose}
            disabled={saving}
          >
            <X size={21} />
          </button>
        </header>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submit(event.currentTarget);
          }}
        >
          {(error || errorMessage) && (
            <p className="error-banner" role="alert">
              <LocalText text={error || errorMessage} />
            </p>
          )}
          <Field
            label={location ? t('plan.locationName') : t('plan.whatToDo')}
          >
            <input
              name="title"
              required
              maxLength={100}
              defaultValue={draft.title ?? ''}
              placeholder={
                location
                  ? t('plan.locationPlaceholder')
                  : t('plan.titlePlaceholder')
              }
            />
          </Field>
          {!location && (
            <div className="form-grid">
              <Field label={t('plan.kind')}>
                <select
                  name="category"
                  value={kind}
                  onChange={(event) => {
                    const next = event.target.value as PlanKind;
                    setKind(next);
                    setSubject(
                      next === 'study'
                        ? draft.category === 'study'
                          ? (draft.subject ?? '')
                          : ''
                        : draft.category && draft.category !== 'study'
                          ? (draft.subject ?? '')
                          : '',
                    );
                  }}
                >
                  <option value="study">{t('plan.kindStudy')}</option>
                  <option value="activity">{t('plan.kindActivity')}</option>
                </select>
              </Field>
              <Field
                label={t(kind === 'study' ? 'plan.course' : 'plan.activity')}
              >
                <select
                  name="subject"
                  value={subject}
                  required
                  onChange={(event) => setSubject(event.target.value)}
                >
                  <option value="">
                    {t(
                      kind === 'study'
                        ? 'plan.selectCourse'
                        : 'plan.selectActivity',
                    )}
                  </option>
                  {kind === 'study'
                    ? activeCourses(state).map((item) => (
                        <option value={item.id} key={item.id}>
                          {item.name}
                        </option>
                      ))
                    : Array.from(
                        new Set([
                          ...state.activities,
                          ...(subject ? [subject] : []),
                        ]),
                      ).map((item) => <option key={item}>{item}</option>)}
                </select>
              </Field>
            </div>
          )}
          {!location && (
            <div className="segmented plan-schedule-mode">
              <button
                type="button"
                className={flexible ? 'selected' : ''}
                onClick={() => setFlexible(true)}
              >
                {t('plan.modeFlexible')}
              </button>
              <button
                type="button"
                className={!flexible ? 'selected' : ''}
                onClick={() => setFlexible(false)}
              >
                {t('plan.modeTimed')}
              </button>
            </div>
          )}
          {flexible && !location ? (
            <Field label={t('plan.minutesLabel')}>
              <input
                name="minutes"
                type="number"
                min="1"
                max="1440"
                step="1"
                required
                defaultValue={draft.end - draft.start}
              />
            </Field>
          ) : (
            <>
              <div className="form-grid">
                <Field label={t('plan.startLabel')}>
                  <input
                    name="start"
                    type="time"
                    required
                    defaultValue={clock(draft.start)}
                  />
                </Field>
                <Field label={t('plan.endLabel')}>
                  <input
                    name="end"
                    type="time"
                    required={!midnight}
                    disabled={midnight}
                    defaultValue={
                      draft.end === 1440 ? '00:00' : clock(draft.end)
                    }
                  />
                </Field>
              </div>
              <label className="timeline-check">
                <input
                  type="checkbox"
                  checked={midnight}
                  onChange={(event) => setMidnight(event.target.checked)}
                />
                {t('plan.endsMidnight')}
              </label>
            </>
          )}
          {!location && (
            <label className="timeline-check">
              <input
                name="priority"
                type="checkbox"
                defaultChecked={draft.priority ?? false}
              />
              {t('plan.priorityCheck')}
            </label>
          )}
          <details
            className="plan-extra"
            open={!!draft.place || !!draft.notes || draft.status === 'happened'}
          >
            <summary>{t('plan.moreDetails')}</summary>
            {!location && (
              <Field label={t('plan.placeOptional')}>
                <input
                  name="place"
                  maxLength={100}
                  defaultValue={draft.place ?? ''}
                  placeholder={t('plan.placePlaceholder')}
                />
              </Field>
            )}
            <Field label={t('plan.noteOptional')}>
              <textarea
                name="notes"
                rows={2}
                maxLength={1000}
                defaultValue={draft.notes ?? ''}
              />
            </Field>
            <Field label={t('plan.status')}>
              <select name="status" defaultValue={draft.status ?? 'planned'}>
                <option value="planned">{t('plan.statusPlanned')}</option>
                <option value="happened" disabled={date > today()}>
                  {t('plan.statusDone')}
                </option>
                {!location && (
                  <option value="missed" disabled={date > today()}>
                    {t('plan.statusMissed')}
                  </option>
                )}
                {!location && (
                  <option value="cancelled" disabled={date > today()}>
                    {t('plan.statusCancelled')}
                  </option>
                )}
              </select>
            </Field>
            {!flexible && (
              <label className="timeline-check">
                <input
                  name="approximate"
                  type="checkbox"
                  defaultChecked={draft.approximate ?? true}
                />
                {t('plan.approx')}
              </label>
            )}
          </details>
          <button className="button primary full" disabled={saving}>
            {saving ? t('plan.saving') : t('plan.saveTask')}
          </button>
          {onDelete && (
            <button
              type="button"
              className="text-button danger timeline-delete"
              disabled={saving}
              onClick={onDelete}
            >
              <Trash2 size={15} />
              {t('plan.deleteRecord')}
            </button>
          )}
        </form>
      </section>
    </div>
  );
}

export default function Timeline({
  state,
  date,
  onDate,
  save,
  saving,
  readOnly = false,
  onEditing,
  error,
  onStart,
}: Props) {
  const t = useT();
  const { locale } = useLocale();
  const intl = INTL_LOCALES[locale];
  // `duration()` (model.ts) Türkçe sabit birimler üretir; burada dile göre kurulur.
  const dur = (seconds: number) => {
    if (seconds > 0 && seconds < 60)
      return t('plan.durSec', { n: Math.round(seconds) });
    const m = Math.round(seconds / 60);
    return m >= 60
      ? t(m % 60 ? 'plan.durHourMin' : 'plan.durHour', {
          h: Math.floor(m / 60),
          m: m % 60,
        })
      : t('plan.durMin', { m });
  };
  const flexibleLabel = (block: { start: number; end: number }) =>
    t('plan.flexibleDur', { duration: dur((block.end - block.start) * 60) });
  const [draft, setDraft] = useState<Draft | null>(null),
    [localError, setLocalError] = useState('');
  const [preview, setPreview] = useState<TimeBlock[] | null>(null);
  const [view, setView] = useState<'agenda' | 'timeline'>('agenda'),
    [locations, setLocations] = useState(false);
  const split = useMediaQuery(SPLIT_VIEW);
  const showTimeline = split || view === 'timeline';
  const [copyDate, setCopyDate] = useState(() => shiftDate(date, 1)),
    [moving, setMoving] = useState<string | null>(null);
  const [drag, setDrag] = useState<TimeBlock | null>(null),
    [dragging, setDragging] = useState(false),
    [working, setWorking] = useState(false);
  const [backlogEditing, setBacklogEditing] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null),
    dragRef = useRef<Drag | null>(null),
    busy = useRef(false);
  const latest = useRef({ state, date, saving, readOnly });
  latest.current = { state, date, saving, readOnly };
  const blocks = state.days[date]?.blocks ?? [];
  const activities = blocks.filter((block) => block.lane === 'activity');
  const pending = activities.filter((block) => block.status === 'planned');
  const priorities = pending.filter((block) => block.priority);
  const scheduled = pending
    .filter((block) => !block.priority && !block.flexible)
    .sort((a, b) => a.start - b.start);
  const flexible = pending.filter((block) => !block.priority && block.flexible);
  const completed = activities.filter((block) => block.status === 'happened');
  const closed = activities.filter(
    (block) => block.status === 'missed' || block.status === 'cancelled',
  );
  const moved = (state.days[date]?.planMoves ?? []).filter(
    (item) =>
      item.block.lane === 'activity' &&
      !activities.some((block) => block.id === item.block.id),
  );
  const minute =
    Number(
      new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Europe/Istanbul',
        hour: '2-digit',
        hour12: false,
      }).format(new Date()),
    ) *
      60 +
    Number(
      new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Europe/Istanbul',
        minute: '2-digit',
      }).format(new Date()),
    );
  const next =
    [...priorities, ...pending.filter((block) => !block.priority)].find(
      (block) => block.flexible || date !== today() || block.end > minute,
    ) ?? pending[0];
  const navBusy = saving || working;
  const disabled = saving || working || readOnly;
  useEffect(() => {
    onEditing(
      !!draft || dragging || !!moving || !!preview || working || backlogEditing,
    );
    return () => onEditing(false);
  }, [
    !!draft,
    dragging,
    !!moving,
    !!preview,
    working,
    backlogEditing,
    onEditing,
  ]);
  useEffect(() => {
    setDraft(null);
    setMoving(null);
    setPreview(null);
    setLocalError('');
    setCopyDate(shiftDate(date, 1));
  }, [date]);
  useEffect(() => {
    if (showTimeline && scrollRef.current)
      scrollRef.current.scrollTop = 7 * 60 * PX;
  }, [showTimeline, split, date]);
  async function run(action: () => Promise<unknown>) {
    if (busy.current || latest.current.saving || latest.current.readOnly) return;
    busy.current = true;
    setWorking(true);
    setLocalError('');
    try {
      await action();
    } catch (cause) {
      setLocalError(
        cause instanceof Error ? cause.message : t('plan.errGeneric'),
      );
    } finally {
      busy.current = false;
      setWorking(false);
    }
  }
  async function store(next: TimeBlock[], message: string, targetDate = date) {
    const parsed = blocksSchema.safeParse(next);
    if (!parsed.success) {
      setLocalError(parsed.error.issues[0].message);
      return false;
    }
    if (
      targetDate > today() &&
      next.some((block) => block.status !== 'planned')
    ) {
      setLocalError(t('plan.errFutureOnlyPlan'));
      return false;
    }
    const current = latest.current.state,
      day = current.days[targetDate] ?? blankDay();
    return save(
      {
        ...current,
        days: {
          ...current.days,
          [targetDate]: { ...day, blocks: parsed.data },
        },
      },
      message,
    );
  }
  async function upsert(block: TimeBlock) {
    const current = latest.current.state.days[date]?.blocks ?? [];
    const previous = current.find((item) => item.id === block.id);
    if (
      previous &&
      previous.status !== block.status &&
      latest.current.state.timer?.planId === block.id &&
      latest.current.state.timer.planDate === date
    ) {
      setLocalError(t('plan.errFinishSession'));
      return false;
    }
    const clash = conflictingBlock(current, block);
    if (clash) {
      setLocalError(t('plan.errClash', { title: clash.title }));
      return false;
    }
    const moved =
      previous &&
      (previous.start !== block.start ||
        previous.end !== block.end ||
        !!previous.flexible !== !!block.flexible);
    const next = moved
      ? {
          ...block,
          original: previous.original ?? {
            date,
            start: previous.start,
            end: previous.end,
            flexible: !!previous.flexible,
          },
        }
      : block;
    return store(
      previous
        ? current.map((item) => (item.id === block.id ? next : item))
        : [...current, next],
      t('plan.msgSaved'),
    );
  }
  function add(lane: TimeBlock['lane'], start?: number, end?: number) {
    if (readOnly) return;
    setLocalError('');
    setDraft({
      lane,
      start: start ?? 9 * 60,
      end: end ?? (start ?? 9 * 60) + 45,
      flexible: lane === 'activity' && start === undefined,
    });
  }
  async function move(block: TimeBlock, targetDate: string, start?: number) {
    const nextState = movePlanBlock(
      latest.current.state,
      date,
      block.id,
      targetDate,
      start,
    );
    if (await save(nextState, t('plan.msgMoved'))) setMoving(null);
  }
  function beginDrag(
    event: ReactPointerEvent,
    block: TimeBlock,
    mode: Drag['mode'],
  ) {
    if (disabled) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      block,
      mode,
      y: event.clientY,
      pointerY: event.clientY,
      scroll: scrollRef.current?.scrollTop ?? 0,
      current: block,
    };
    setDrag(block);
    setDragging(true);
    setLocalError('');
  }
  const upsertRef = useRef(upsert);
  upsertRef.current = upsert;
  useEffect(() => {
    if (!dragging) return;
    let frame = 0;
    const update = () => {
      const item = dragRef.current,
        root = scrollRef.current;
      if (!item || !root) return;
      const nextBlock = adjustBlock(
        item.block,
        item.mode,
        (item.pointerY - item.y + root.scrollTop - item.scroll) / PX,
      );
      item.current = nextBlock;
      setDrag(nextBlock);
    };
    const movePointer = (event: PointerEvent) => {
      if (dragRef.current) {
        event.preventDefault();
        dragRef.current.pointerY = event.clientY;
        update();
      }
    };
    const finish = () => {
      const item = dragRef.current;
      dragRef.current = null;
      setDrag(null);
      setDragging(false);
      if (
        item &&
        (item.current.start !== item.block.start ||
          item.current.end !== item.block.end)
      )
        void run(() => upsertRef.current(item.current));
    };
    const cancel = () => {
      dragRef.current = null;
      setDrag(null);
      setDragging(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') cancel();
    };
    const scroll = () => {
      const item = dragRef.current,
        root = scrollRef.current;
      if (item && root) {
        const rect = root.getBoundingClientRect(),
          speed =
            item.pointerY < rect.top + 40
              ? -10
              : item.pointerY > rect.bottom - 40
                ? 10
                : 0;
        if (speed) {
          root.scrollTop += speed;
          update();
        }
      }
      frame = requestAnimationFrame(scroll);
    };
    frame = requestAnimationFrame(scroll);
    window.addEventListener('pointermove', movePointer, { passive: false });
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', key);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', movePointer);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', key);
    };
  }, [dragging]);
  async function copy() {
    if (!dateSchema.safeParse(copyDate).success || copyDate === date)
      throw Error(t('plan.errCopyDate'));
    const current = latest.current.state,
      source = copyableBlocks(current.days[date]?.blocks ?? []),
      target = current.days[copyDate]?.blocks ?? [];
    if (!source.length)
      throw Error(t('plan.errNothingToCopy'));
    const copies = source.map((block) => {
      const { original, templateSource, ...copyBlock } = block;
      return {
        ...copyBlock,
        id: crypto.randomUUID(),
        status: 'planned' as const,
      };
    });
    if (await store([...target, ...copies], t('plan.msgCopied'), copyDate))
      onDate(copyDate);
  }
  async function saveTemplate(form: HTMLFormElement) {
    const values = new FormData(form),
      current = latest.current.state,
      source = copyableBlocks(current.days[date]?.blocks ?? []);
    if (!source.length)
      throw Error(t('plan.errNothingToTemplate'));
    const template = {
      id: crypto.randomUUID(),
      name: String(values.get('name')).trim(),
      weekday: Number(values.get('weekday')),
      blocks: source,
    };
    const parsed = planTemplatesSchema.safeParse([
      ...(current.planTemplates ?? []),
      template,
    ]);
    if (!parsed.success) throw Error(parsed.error.issues[0].message);
    if (
      await save(
        { ...current, planTemplates: parsed.data },
        t('plan.msgTemplateSaved'),
      )
    )
      form.reset();
  }
  const gaps: { start: number; end: number }[] = [];
  let gapStart = 8 * 60;
  for (const block of [...activities]
    .filter(
      (item) =>
        item.status !== 'missed' &&
        item.status !== 'cancelled' &&
        !item.flexible &&
        item.end > 8 * 60 &&
        item.start < 22 * 60,
    )
    .sort((a, b) => a.start - b.start)) {
    if (block.start - gapStart >= 30)
      gaps.push({ start: gapStart, end: block.start });
    gapStart = Math.max(gapStart, block.end);
  }
  if (22 * 60 - gapStart >= 30) gaps.push({ start: gapStart, end: 22 * 60 });
  function outcome(block: TimeBlock, running: boolean) {
    if (date > today()) return null;
    return (
      <select
        className="plan-inline-outcome"
        aria-label={t('plan.outcomeAria', { title: block.title })}
        value={block.status}
        disabled={disabled || running}
        onChange={(event) => {
          const status = event.target.value as TimeBlock['status'];
          void run(async () => {
            await save(
              setPlanOutcome(latest.current.state, date, block.id, status),
              t('plan.msgOutcome'),
            );
          });
        }}
      >
        <option value="planned">
          {block.status === 'planned'
            ? t('plan.outcomePending')
            : t('plan.outcomeRevert')}
        </option>
        <option value="happened">{t('plan.statusDone')}</option>
        <option value="missed">{t('plan.statusMissed')}</option>
        <option value="cancelled">{t('plan.statusCancelled')}</option>
      </select>
    );
  }
  function item(block: TimeBlock) {
    const running =
      state.timer?.planId === block.id && state.timer.planDate === date;
    const records = state.entries.filter((entry) => entry.planId === block.id);
    const actual = records.reduce(
      (sum, entry) => sum + (entry.seconds ?? 0),
      0,
    );
    return (
      <article
        className={
          'plan-item' + (block.status === 'happened' ? ' is-complete' : '')
        }
        key={block.id}
        data-plan-id={block.id}
      >
        <div className="plan-item-main">
          <button
            className={
              'plan-complete' + (block.status === 'happened' ? ' checked' : '')
            }
            aria-label={t(
              block.status === 'happened'
                ? 'plan.undoComplete'
                : 'plan.complete',
              { title: block.title },
            )}
            disabled={disabled || date > today() || running}
            onClick={() =>
              void run(() =>
                upsert({
                  ...block,
                  status: block.status === 'happened' ? 'planned' : 'happened',
                }),
              )
            }
          >
            {block.status === 'happened' && <Check size={16} />}
          </button>
          <div className="plan-item-content">
            <button
              className="plan-title"
              onClick={() => {
                setLocalError('');
                setDraft(block);
              }}
              disabled={disabled}
            >
              {block.title}
            </button>
            <p>
              {block.flexible
                ? flexibleLabel(block)
                : `${clock(block.start)}–${clock(block.end)}`}
              {block.place && (
                <>
                  {' '}
                  · <MapPin size={12} />
                  {block.place}
                </>
              )}
              {block.subject && (
                <>
                  {' '}
                  ·{' '}
                  {resolveCourses(state).find((course) => course.id === block.subject)
                    ?.name ?? block.subject}
                </>
              )}
            </p>
            {!!records.length && (
              <small>
                {t('plan.recordedTime', { duration: dur(actual) })}
              </small>
            )}
            {records
              .filter(
                (record) =>
                  record.actualStartedAt !== undefined &&
                  record.actualEndedAt !== undefined,
              )
              .map((record) => (
                <small key={record.id}>
                  {new Date(record.actualStartedAt!).toLocaleString(intl, {
                    timeZone: 'Europe/Istanbul',
                    day: 'numeric',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}{' '}
                  –{' '}
                  {new Date(record.actualEndedAt!).toLocaleString(intl, {
                    timeZone: 'Europe/Istanbul',
                    day: 'numeric',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </small>
              ))}
            {block.original && (
              <small>
                {t('plan.firstPlan', {
                  date: formatDate(block.original.date, false, intl),
                  when: block.original.flexible
                    ? flexibleLabel(block.original)
                    : `${clock(block.original.start)}–${clock(block.original.end)}`,
                })}
              </small>
            )}
            {block.status === 'missed' && (
              <span className="plan-outcome-tag">
                <X size={13} />
                {t('plan.statusMissed')}
              </span>
            )}
            {block.status === 'cancelled' && (
              <span className="plan-outcome-tag">
                − {t('plan.statusCancelled')}
              </span>
            )}
          </div>
          {block.priority && (
            <Star className="plan-priority" size={16} fill="currentColor" />
          )}
          <button
            className="icon-button"
            aria-label={t('plan.edit', { title: block.title })}
            disabled={disabled}
            onClick={() => {
              setLocalError('');
              setDraft(block);
            }}
          >
            <Pencil size={16} />
          </button>
        </div>
        {block.status === 'planned' && (
          <div className="plan-item-actions">
            <button
              className="button secondary"
              disabled={
                disabled || date !== today() || (!!state.timer && !running)
              }
              onClick={() => void run(() => onStart(block))}
            >
              <Play size={14} />
              {running ? t('plan.resume') : t('plan.start')}
            </button>
            <button
              className="text-button"
              disabled={disabled || running}
              onClick={() => setMoving(moving === block.id ? null : block.id)}
            >
              {t('plan.postpone')} <ArrowRight size={14} />
            </button>
            {outcome(block, running)}
          </div>
        )}
        {block.status !== 'planned' && (
          <div className="plan-item-actions">{outcome(block, running)}</div>
        )}
        {moving === block.id && (
          <form
            className="plan-move-form"
            onSubmit={(event) => {
              event.preventDefault();
              const values = new FormData(event.currentTarget);
              void run(() =>
                move(
                  block,
                  String(values.get('date')),
                  block.flexible
                    ? undefined
                    : toMinutes(String(values.get('start'))),
                ),
              );
            }}
          >
            <Field label={t('plan.newDay')}>
              <input
                name="date"
                type="date"
                required
                defaultValue={date}
                autoFocus
              />
            </Field>
            {!block.flexible && (
              <Field label={t('plan.startLabel')}>
                <input
                  name="start"
                  type="time"
                  required
                  defaultValue={clock(block.start)}
                />
              </Field>
            )}
            <button className="button secondary" disabled={disabled}>
              {t('plan.move')}
            </button>
            <button
              type="button"
              className="text-button"
              disabled={disabled}
              onClick={() => void run(() => move(block, shiftDate(date, 1)))}
            >
              {t('plan.moveTomorrow')}
            </button>
            <button
              type="button"
              className="text-button"
              onClick={() => setMoving(null)}
            >
              {t('plan.cancel')}
            </button>
          </form>
        )}
      </article>
    );
  }
  const displayed = blocks
    .filter((block) => !block.flexible)
    .map((block) => (drag?.id === block.id ? drag : block));
  const dragClash = drag ? conflictingBlock(blocks, drag) : undefined;
  const timelineCard = (
    <section
      className={
        'card timeline-card' + (!locations ? ' activity-only' : '')
      }
    >
      <div className="card-heading">
        <h2>{formatDate(date, true, intl)}</h2>
        <div className="timeline-jump">
          {[
            { key: 'plan.jumpMorning', hour: 7 },
            { key: 'plan.jumpNoon', hour: 12 },
            { key: 'plan.jumpEvening', hour: 18 },
          ].map((jump) => (
            <button
              key={jump.key}
              onClick={() =>
                scrollRef.current?.scrollTo({
                  top: jump.hour * 60 * PX,
                  behavior: 'smooth',
                })
              }
            >
              {t(jump.key as MessageKey)}
            </button>
          ))}
        </div>
      </div>
      <div className="plan-location-controls">
        <label className="timeline-check">
          <input
            type="checkbox"
            checked={locations}
            onChange={(event) => setLocations(event.target.checked)}
          />
          {t('plan.showLocations')}
          {blocks.some((block) => block.lane === 'location')
            ? t('plan.locationCount', {
                count: blocks.filter((block) => block.lane === 'location')
                  .length,
              })
            : ''}
        </label>
        {locations && (
          <button
            className="text-button"
            disabled={disabled}
            onClick={() => add('location')}
          >
            <MapPin size={15} />
            {t('plan.dialogAddLocation')}
          </button>
        )}
      </div>
      <div className="timeline-column-headings">
        <span>{t('plan.hourCol')}</span>
        {locations && (
          <strong>
            <MapPin size={15} />
            {t('plan.whereAmI')}
          </strong>
        )}
        <strong>
          <Layers size={15} />
          {t('plan.myTasks')}
        </strong>
      </div>
      <div
        className={'timeline-scroll' + (dragging ? ' is-dragging' : '')}
        ref={scrollRef}
        aria-label={t('plan.timelineAria')}
      >
        <div className="timeline-board" style={{ height: 1440 * PX + 24 }}>
          <div className="timeline-hours">
            {Array.from({ length: 25 }, (_, hour) => (
              <span key={hour} style={{ top: hour * 60 * PX }}>
                {clock(hour * 60)}
              </span>
            ))}
          </div>
          {(locations
            ? (['location', 'activity'] as const)
            : (['activity'] as const)
          ).map((lane) => (
            <div
              className={'timeline-lane ' + lane}
              key={lane}
              data-lane={lane}
              style={{ height: 1440 * PX }}
              onDoubleClick={(event) => {
                if (event.target !== event.currentTarget || disabled)
                  return;
                const start = Math.max(
                  0,
                  Math.min(
                    1395,
                    Math.floor(
                      (event.clientY -
                        event.currentTarget.getBoundingClientRect().top) /
                        PX /
                        15,
                    ) * 15,
                  ),
                );
                add(lane, start, start + 45);
              }}
            >
              {displayed
                .filter((block) => block.lane === lane)
                .map((block) => (
                  <article
                    key={block.id}
                    data-block-id={block.id}
                    className={`time-block category-${block.category} ${block.status} ${drag?.id === block.id ? 'moving' : ''} ${drag?.id === block.id && dragClash ? 'conflict' : ''} ${blockSize(block.end - block.start)}`}
                    style={{
                      top: block.start * PX,
                      height: (block.end - block.start) * PX,
                    }}
                    title={`${block.title} · ${clock(block.start)}–${clock(block.end)}`}
                  >
                    <button
                      className="block-resize top"
                      disabled={disabled}
                      aria-label={t('plan.blockResizeStart', {
                        title: block.title,
                      })}
                      onPointerDown={(event) =>
                        beginDrag(event, block, 'start')
                      }
                      onKeyDown={(event) => {
                        if (
                          event.key === 'ArrowUp' ||
                          event.key === 'ArrowDown'
                        ) {
                          event.preventDefault();
                          void run(() =>
                            upsert(
                              adjustBlock(
                                block,
                                'start',
                                event.key === 'ArrowUp' ? -15 : 15,
                              ),
                            ),
                          );
                        }
                      }}
                    />
                    <div className="block-content">
                      <button
                        className="block-edit"
                        aria-label={t('plan.blockEdit', {
                          title: block.title,
                        })}
                        disabled={disabled}
                        onClick={() => {
                          setLocalError('');
                          setDraft(block);
                        }}
                      >
                        <strong>{block.title}</strong>
                        <span>
                          {clock(block.start)}–{clock(block.end)}
                        </span>
                        {block.end - block.start >= 75 && (
                          <small>
                            {block.status === 'happened'
                              ? t('plan.statusDone')
                              : t('plan.statusPlanned')}
                          </small>
                        )}
                      </button>
                      <button
                        className="block-move"
                        disabled={disabled}
                        aria-label={t('plan.blockMove', {
                          title: block.title,
                        })}
                        onPointerDown={(event) =>
                          beginDrag(event, block, 'move')
                        }
                        onKeyDown={(event) => {
                          if (
                            event.key === 'ArrowUp' ||
                            event.key === 'ArrowDown'
                          ) {
                            event.preventDefault();
                            void run(() =>
                              upsert(
                                adjustBlock(
                                  block,
                                  'move',
                                  (event.key === 'ArrowUp' ? -1 : 1) *
                                    (event.shiftKey ? 60 : 15),
                                ),
                              ),
                            );
                          }
                        }}
                      >
                        <GripVertical size={16} />
                      </button>
                    </div>
                    <button
                      className="block-resize bottom"
                      disabled={disabled}
                      aria-label={t('plan.blockResizeEnd', {
                        title: block.title,
                      })}
                      onPointerDown={(event) =>
                        beginDrag(event, block, 'end')
                      }
                      onKeyDown={(event) => {
                        if (
                          event.key === 'ArrowUp' ||
                          event.key === 'ArrowDown'
                        ) {
                          event.preventDefault();
                          void run(() =>
                            upsert(
                              adjustBlock(
                                block,
                                'end',
                                event.key === 'ArrowUp' ? -15 : 15,
                              ),
                            ),
                          );
                        }
                      }}
                    />
                  </article>
                ))}
            </div>
          ))}
        </div>
      </div>
      <p className="helper timeline-instructions">
        {t('plan.instructions')}
      </p>
      {!split && !!flexible.length && (
        <button className="text-button" onClick={() => setView('agenda')}>
          {t('plan.flexibleSeeAgenda', {
            count: pending.filter((block) => block.flexible).length,
          })}{' '}
          <ArrowRight size={15} />
        </button>
      )}
    </section>
  );
  return (
    <div className="timeline-page">
      <div className="timeline-toolbar">
        <div className="date-nav">
          <button
            className="icon-button"
            aria-label={t('plan.prevDay')}
            disabled={navBusy || dragging}
            onClick={() => onDate(shiftDate(date, -1))}
          >
            <ChevronLeft size={18} />
          </button>
          <input
            aria-label={t('plan.dayInput')}
            type="date"
            value={date}
            disabled={navBusy || dragging}
            onChange={(event) => {
              if (dateSchema.safeParse(event.target.value).success)
                onDate(event.target.value);
            }}
          />
          <button
            className="icon-button"
            aria-label={t('plan.nextDay')}
            disabled={navBusy || dragging}
            onClick={() => onDate(shiftDate(date, 1))}
          >
            <ChevronRight size={18} />
          </button>
          {date !== today() && (
            <button className="text-button" onClick={() => onDate(today())}>
              {t('plan.todayBtn')}
            </button>
          )}
        </div>
        <button
          className="button primary"
          disabled={disabled}
          onClick={() => add('activity')}
        >
          <Plus size={17} />
          {t('plan.addTask')}
        </button>
      </div>
      {!split && (
        <div className="plan-view-controls">
          <div className="segmented">
            <button
              className={view === 'agenda' ? 'selected' : ''}
              onClick={() => setView('agenda')}
              aria-pressed={view === 'agenda'}
            >
              {t('plan.viewAgenda')}
            </button>
            <button
              className={view === 'timeline' ? 'selected' : ''}
              onClick={() => setView('timeline')}
              aria-pressed={view === 'timeline'}
            >
              {t('plan.viewTimeline')}
            </button>
          </div>
        </div>
      )}
      <div className="plan-split">
        <div>
          <PlanDaySummary state={state} date={date} />
          <DailyStudyGoal state={state} date={date} />
          {!draft && (localError || error) && (
            <p role="alert" className="error-banner">
              <LocalText text={localError || error} />
            </p>
          )}
          {preview && (
            <section className="card plan-example">
              <div className="card-heading">
                <h2>{t('plan.exampleTitle')}</h2>
              </div>
              {preview.map((block) => (
                <p key={block.id}>
                  {clock(block.start)}–{clock(block.end)} · {block.title}
                </p>
              ))}
              <div className="plan-item-actions">
                <button
                  className="button primary"
                  disabled={disabled}
                  onClick={() =>
                    void run(async () => {
                      if (
                        await store(
                          [
                            ...(latest.current.state.days[date]?.blocks ?? []),
                            ...preview,
                          ],
                          t('plan.msgExampleAdded'),
                        )
                      )
                        setPreview(null);
                    })
                  }
                >
                  {t('plan.addThisPlan')}
                </button>
                <button
                  className="text-button"
                  disabled={disabled}
                  onClick={() => setPreview(null)}
                >
                  {t('plan.cancel')}
                </button>
              </div>
            </section>
          )}
          {next && (
            <section className="card plan-next">
              <div>
                <span className="little-label">
                  {date === today() ? t('plan.nextLabel') : t('plan.dayTaskLabel')}
                </span>
                <h2>{next.title}</h2>
                <p>
                  {next.flexible
                    ? flexibleLabel(next)
                    : `${clock(next.start)}–${clock(next.end)}`}
                  {next.place ? ` · ${next.place}` : ''}
                </p>
              </div>
              <button
                className="button primary"
                disabled={
                  disabled ||
                  date !== today() ||
                  (!!state.timer && state.timer.planId !== next.id)
                }
                onClick={() => void run(() => onStart(next))}
              >
                <Play size={16} />
                {state.timer?.planId === next.id && state.timer.planDate === date
                  ? t('plan.resume')
                  : t('plan.start')}
              </button>
            </section>
          )}
          {(split || view === 'agenda') && (
            <section className="card plan-agenda">
              {!!priorities.length && (
                <div className="plan-group">
                  <h2>
                    <Star size={17} />
                    {t('plan.groupPriorities')}
                  </h2>
                  {priorities.map(item)}
                </div>
              )}
              {!!scheduled.length && (
                <div className="plan-group">
                  <h2>
                    <Clock3 size={17} />
                    {t('plan.groupTimed')}
                  </h2>
                  {scheduled.map(item)}
                </div>
              )}
              {!!flexible.length && (
                <div className="plan-group">
                  <h2>
                    <Layers size={17} />
                    {t('plan.modeFlexible')}
                  </h2>
                  {flexible.map(item)}
                </div>
              )}
              {!pending.length && (
                <div className="plan-empty">
                  <Check size={26} />
                  <h2>
                    {activities.length || moved.length
                      ? t('plan.emptyDoneTitle')
                      : t('plan.emptyTitle')}
                  </h2>
                  <p>
                    {activities.length || moved.length
                      ? t('plan.emptyDoneHelp')
                      : t('plan.emptyHelp')}
                  </p>
                  {!activities.length && !moved.length && (
                    <button
                      className="button secondary"
                      disabled={disabled}
                      onClick={() => add('activity')}
                    >
                      <Plus size={16} />
                      {t('plan.addFirst')}
                    </button>
                  )}
                </div>
              )}
              {!!completed.length && (
                <details className="plan-completed">
                  <summary>
                    {t('plan.completedSummary', { count: completed.length })}
                  </summary>
                  {completed.map(item)}
                </details>
              )}
              {!!closed.length && (
                <details className="plan-closed">
                  <summary>
                    {t('plan.closedSummary', { count: closed.length })}
                  </summary>
                  {closed.map(item)}
                </details>
              )}
              {!!moved.length && (
                <details className="plan-closed">
                  <summary>
                    {t('plan.movedSummary', { count: moved.length })}
                  </summary>
                  {moved.map(({ block, to }) => (
                    <div key={block.id} className="plan-moved-item">
                      <div>
                        <strong>{block.title}</strong>
                        <small>
                          {t('plan.movedTo', {
                            date: formatDate(to, false, intl),
                          })}
                        </small>
                      </div>
                      <button className="text-button" onClick={() => onDate(to)}>
                        {t('plan.openDay')} <ArrowRight size={14} />
                      </button>
                    </div>
                  ))}
                </details>
              )}
            </section>
          )}
          {date === today() && (
            <PlanBacklog
              state={state}
              save={save}
              disabled={disabled}
              onEditing={setBacklogEditing}
            />
          )}
          {!split && showTimeline && timelineCard}
          <section className="card plan-gaps">
            <div className="card-heading">
              <div>
                <h2>{t('plan.gapsTitle')}</h2>
                <p>{t('plan.gapsHelp')}</p>
              </div>
            </div>
            <div>
              {gaps.length ? (
                gaps.map((gap) => (
                  <button
                    className="button secondary"
                    key={gap.start}
                    disabled={disabled}
                    onClick={() =>
                      add('activity', gap.start, Math.min(gap.end, gap.start + 45))
                    }
                  >
                    {clock(gap.start)}–{clock(gap.end)} <Plus size={14} />
                  </button>
                ))
              ) : (
                <p className="helper">{t('plan.gapsNone')}</p>
              )}
            </div>
            {!!pending.filter((block) => block.flexible).length && (
              <p className="helper">{t('plan.gapsFlexible')}</p>
            )}
          </section>
          <details className="card plan-tools">
            <summary>
              <CalendarDays size={18} />
              {t('plan.toolsSummary')}
            </summary>
            <div className="plan-template-list">
              {(state.planTemplates ?? []).map((template) => (
                <div key={template.id}>
                  <span>
                    <strong>{template.name}</strong>
                    <small>
                      {t('plan.templateMeta', {
                        weekday: t(WEEKDAY_KEYS[template.weekday]),
                        count: template.blocks.length,
                      })}
                    </small>
                  </span>
                  <div className="plan-template-actions">
                    <button
                      className="button secondary"
                      disabled={disabled}
                      onClick={() =>
                        void run(async () => {
                          await save(
                            applyPlanTemplate(
                              latest.current.state,
                              date,
                              template.id,
                            ),
                            t('plan.msgTemplateApplied'),
                          );
                        })
                      }
                    >
                      {t('plan.applyToday')}
                    </button>
                    <button
                      className="icon-button danger"
                      aria-label={t('plan.deleteTemplateAria', {
                        name: template.name,
                      })}
                      disabled={disabled}
                      onClick={() => {
                        if (confirm(t('plan.confirmDeleteTemplate')))
                          void run(async () => {
                            const current = latest.current.state;
                            await save(
                              {
                                ...current,
                                planTemplates: (current.planTemplates ?? []).filter(
                                  (item) => item.id !== template.id,
                                ),
                              },
                              t('plan.msgTemplateDeleted'),
                            );
                          });
                      }}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
            {!!blocks.length && (
              <>
                <form
                  className="plan-template-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const form = event.currentTarget;
                    void run(() => saveTemplate(form));
                  }}
                >
                  <h3>{t('plan.saveAsTemplate')}</h3>
                  <Field label={t('plan.templateName')}>
                    <input
                      name="name"
                      required
                      maxLength={100}
                      placeholder={t('plan.templatePlaceholder')}
                    />
                  </Field>
                  <Field label={t('plan.weekdayLabel')}>
                    <select
                      name="weekday"
                      defaultValue={new Date(date + 'T12:00Z').getUTCDay()}
                    >
                      {WEEKDAY_KEYS.map((key, index) => (
                        <option value={index} key={key}>
                          {t(key)}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <button className="button secondary" disabled={disabled}>
                    <Check size={16} />
                    {t('plan.saveTemplate')}
                  </button>
                </form>
                <div className="timeline-copy">
                  <div>
                    <h3>{t('plan.copyTitle')}</h3>
                  </div>
                  <Field label={t('plan.copyDateLabel')}>
                    <input
                      type="date"
                      value={copyDate}
                      onChange={(event) => setCopyDate(event.target.value)}
                    />
                  </Field>
                  <button
                    className="button secondary"
                    disabled={disabled}
                    onClick={() => void run(copy)}
                  >
                    <Copy size={16} />
                    {t('plan.copyButton')}
                  </button>
                </div>
              </>
            )}
            {!blocks.length && !(state.planTemplates ?? []).length && (
              <div className="plan-empty">
                <p>{t('plan.templateEmptyHelp')}</p>
                <button
                  className="text-button"
                  disabled={disabled}
                  onClick={() => setPreview(dayExample())}
                >
                  {t('plan.reviewExample')}
                </button>
              </div>
            )}
          </details>
        </div>
        {split && timelineCard}
      </div>
      {draft && (
        <BlockDialog
          key={draft.id ?? 'new'}
          draft={draft}
          date={date}
          state={state}
          saving={disabled}
          errorMessage={localError || error}
          onClose={() => {
            setDraft(null);
            setLocalError('');
          }}
          onSave={async (block) => {
            if (busy.current) return false;
            busy.current = true;
            setWorking(true);
            try {
              return await upsert(block);
            } catch (cause) {
              setLocalError(
                cause instanceof Error ? cause.message : t('plan.errSaveTask'),
              );
              return false;
            } finally {
              busy.current = false;
              setWorking(false);
            }
          }}
          onDelete={
            draft.id
              ? async () => {
                  if (confirm(t('plan.confirmDeletePlan')))
                    await run(async () => {
                      const currentBlocks =
                        latest.current.state.days[date]?.blocks ?? [];
                      if (
                        latest.current.state.timer?.planId === draft.id &&
                        latest.current.state.timer?.planDate === date
                      ) {
                        throw Error(t('plan.errFinishBeforeDelete'));
                      }
                      if (
                        await store(
                          currentBlocks.filter(
                            (block) => block.id !== draft.id,
                          ),
                          t('plan.msgDeleted'),
                        )
                      ) {
                        setDraft(null);
                        setLocalError('');
                      }
                    });
                }
              : undefined
          }
        />
      )}
    </div>
  );
}
