import { useState, type RefObject } from 'react';
import { INTL_LOCALES, useLocale, useT } from '../i18n/index.ts';
import { resolveCourses } from '../lib/academics';
import { goalsFromForm, scheduleGoals } from '../lib/goals';
import {
  blankDay,
  daySchema,
  entrySchema,
  examSchema,
  formatDate,
  getSleepError,
  today,
  type Day,
  type Entry,
  type Exam,
} from '../lib/model';
import { recordPlanSession } from '../lib/plan-actions';
import { clearReadingDay } from '../lib/reading';
import type { Modal } from './TrackerModal';
import type { LatestRef, Notify, SaveState } from './types';
import type { ResolveMailSuggestion } from './useMailSuggestions';

const numberOrNull = (s: string) => (s === '' ? null : Number(s));

export type DeletedEntry = { entry: Entry; index: number };

type EntryFormsInput = {
  isOffline: boolean;
  date: string;
  modal: Modal;
  setModal: (modal: Modal) => void;
  busy: RefObject<boolean>;
  latest: LatestRef;
  save: SaveState;
  setError: Notify;
  setToast: Notify;
  /** Silme onayında kaydın ders/faaliyet adı (yerelleştirilmiş). */
  subj: (entry: { kind: string; subject: string }) => string;
  /** Faaliyet listesi değişince seçili faaliyet zamanlayıcısı ilk faaliyete döner. */
  timerKind: 'study' | 'activity';
  setTimerSubject: (subject: string) => void;
  /** Mail önerisinden açılan sınav kaydedilince öneri kabul edilmiş sayılır. */
  resolveMailSuggestion: ResolveMailSuggestion;
};

/**
 * Modal formlarının gönderim işleyicileri (kayıt, gün, okuma, hedef, sınav, faaliyet) ile kayıt silme ve
 * geri alma. Hepsi güncel durumu `latest`ten okur, gelecek tarih ve uyku doğrulamalarını korur.
 */
export function useEntryForms({
  isOffline,
  date,
  modal,
  setModal,
  busy,
  latest,
  save,
  setError,
  setToast,
  subj,
  timerKind,
  setTimerSubject,
  resolveMailSuggestion,
}: EntryFormsInput) {
  const t = useT();
  const intl = INTL_LOCALES[useLocale().locale];
  const [deletedEntries, setDeletedEntries] = useState<DeletedEntry[]>([]);
  /** Returns true only when the record was deleted (not on cancel or a failed save). */
  async function removeEntry(entry: Entry): Promise<boolean> {
    if (busy.current || isOffline) return false;
    const current = latest.current.data!;
    const index = current.entries.findIndex((e) => e.id === entry.id),
      stored = current.entries[index];
    if (!stored) return false;
    if (
      !confirm(
        t('trk.entryConfirmDelete', {
          label: `${formatDate(stored.date, true, intl)} · ${subj(stored)}${stored.topic ? ' · ' + stored.topic : ''}`,
        }),
      )
    )
      return false;
    const deleted = await save(
      {
        ...current,
        entries: current.entries.filter((e) => e.id !== stored.id),
      },
      t('trk.entryDeleted'),
    );
    if (deleted) {
      setToast('');
      setDeletedEntries((items) => [...items, { entry: stored, index }]);
    }
    return deleted;
  }
  async function deleteEntry(entry: Entry) {
    if (await removeEntry(entry)) setModal(null);
  }
  async function undoEntry(item: DeletedEntry) {
    if (busy.current || isOffline) return;
    const current = latest.current.data!;
    if (current.entries.some((e) => e.id === item.entry.id)) {
      setError(t('trk.entryExists'));
      return;
    }
    const entries = [...current.entries];
    entries.splice(Math.min(item.index, entries.length), 0, item.entry);
    if (await save({ ...current, entries }, t('trk.entryRestored')))
      setDeletedEntries((items) =>
        items.filter((i) => i.entry.id !== item.entry.id),
      );
  }
  function dismissDeletedEntry(entryId: string) {
    setDeletedEntries((items) => items.filter((i) => i.entry.id !== entryId));
  }
  async function submitEntry(form: HTMLFormElement) {
    if (isOffline) return;
    const f = new FormData(form),
      fromTimer = modal?.type === 'entry' && modal.fromTimer,
      old =
        modal?.type === 'entry' && !modal.fromTimer ? modal.entry : undefined;
    const current = latest.current.data!;
    if (fromTimer) {
      if (!current.timer) {
        setError(t('trk.timerAlreadyEnded'));
        return;
      }
      if (modal.timerId && current.timer.id !== modal.timerId) {
        setError(t('trk.timerReplaced'));
        return;
      }
    }
    const linked = fromTimer ? current.timer : old;
    const kind = String(f.get('kind')) as Entry['kind'];
    const parsed = entrySchema.safeParse({
      id: old?.id ?? crypto.randomUUID(),
      date: f.get('date'),
      kind,
      subject: f.get('subject'),
      seconds:
        kind === 'activity' && f.get('durationMode') === 'unknown'
          ? null
          : Math.round(Number(f.get('minutes')) * 60),
      topic: f.get('topic') ?? '',
      method: kind === 'study' ? (f.get('method') ?? '') : '',
      focus:
        kind === 'study' ? numberOrNull(String(f.get('focus') ?? '')) : null,
      learning: kind === 'study' ? (f.get('learning') ?? '') : '',
      result: f.get('result') ?? '',
      attempted:
        kind === 'study'
          ? numberOrNull(String(f.get('attempted') ?? ''))
          : null,
      correct:
        kind === 'study' ? numberOrNull(String(f.get('correct') ?? '')) : null,
      obstacle: f.get('obstacle') ?? '',
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0].message);
      return;
    }
    if (parsed.data.date > today()) {
      setError(t('trk.futureSession'));
      return;
    }
    const draftEntry = modal?.type === 'entry' ? modal.entry : undefined;
    const entry = {
      ...parsed.data,
      ...(linked?.planId && linked.planDate
        ? { planId: linked.planId, planDate: linked.planDate }
        : {}),
      ...(draftEntry?.actualStartedAt !== undefined &&
      draftEntry.actualEndedAt !== undefined
        ? {
            actualStartedAt: draftEntry.actualStartedAt,
            actualEndedAt: draftEntry.actualEndedAt,
          }
        : {}),
    };
    const next = {
      ...current,
      entries: old
        ? current.entries.map((e) => (e.id === old.id ? entry : e))
        : [...current.entries, entry],
      timer: fromTimer ? null : current.timer,
    };
    try {
      const result = fromTimer
        ? recordPlanSession(current, entry, String(f.get('planOutcome') ?? ''))
        : next;
      if (await save(result)) setModal(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('trk.completeFailed'));
    }
  }
  async function clearReading(form: HTMLFormElement) {
    if (isOffline) return;
    if (date > today()) {
      setError(t('trk.futureReading'));
      return;
    }
    const current = { ...blankDay(), ...latest.current.data!.days[date] };
    if (
      !confirm(
        t('trk.readingConfirmClear', {
          date: formatDate(date, true, intl),
          pages: current.pages ?? 0,
        }),
      )
    )
      return;
    const next = clearReadingDay(current);
    if (
      await save(
        {
          ...latest.current.data!,
          days: { ...latest.current.data!.days, [date]: next },
        },
        t('trk.readingCleared'),
      )
    ) {
      (form.elements.namedItem('pages') as HTMLInputElement).value = '';
      (form.elements.namedItem('book') as HTMLInputElement).value = '';
    }
  }
  async function submitDay(form: HTMLFormElement) {
    if (isOffline) return;
    if (date > today()) {
      setError(t('trk.futureDiary'));
      return;
    }
    const f = new FormData(form),
      current = latest.current.data!;
    const next: Day = {
      ...blankDay(),
      ...current.days[date],
      bedtime: String(f.get('bedtime')),
      wake: String(f.get('wake')),
      sleepDate: String(f.get('sleepDate')),
      amEnergy: numberOrNull(String(f.get('amEnergy'))),
      amMood: numberOrNull(String(f.get('amMood'))),
      pmEnergy: numberOrNull(String(f.get('pmEnergy'))),
      pmMood: numberOrNull(String(f.get('pmMood'))),
      notes: String(f.get('notes')),
    };
    const parsedDay = daySchema.safeParse(next);
    if (!parsedDay.success) {
      setError(parsedDay.error.issues[0].message);
      return;
    }
    const sleepError = getSleepError(next, date);
    if (sleepError) {
      setError(sleepError);
      return;
    }
    if (
      await save({
        ...current,
        days: { ...current.days, [date]: parsedDay.data },
      })
    )
      setModal(null);
  }
  /** One-tap rating of the shown night; the rest of the day record is kept. */
  async function saveSleepFeel(feel: Pick<Day, 'sleepQuality' | 'sleepTrouble'>) {
    if (busy.current || isOffline || date > today()) return;
    const current = latest.current.data!;
    await save(
      { ...current, days: { ...current.days, [date]: { ...blankDay(), ...current.days[date], ...feel } } },
      t('sleepNight.saved'),
    );
  }
  async function submitReading(form: HTMLFormElement) {
    if (isOffline) return;
    if (date > today()) {
      setError(t('trk.futureReading'));
      return;
    }
    const f = new FormData(form),
      current = latest.current.data!;
    const next = {
      ...blankDay(),
      ...current.days[date],
      pages: numberOrNull(String(f.get('pages'))),
      book: String(f.get('book')),
    };
    const parsedDay = daySchema.safeParse(next);
    if (!parsedDay.success) {
      setError(parsedDay.error.issues[0].message);
      return;
    }
    if (
      await save(
        { ...current, days: { ...current.days, [date]: parsedDay.data } },
        t('trk.readingSaved'),
      )
    )
      setModal(null);
  }
  async function submitGoals(form: HTMLFormElement) {
    if (isOffline) return;
    try {
      const current = latest.current.data!;
      const goal = goalsFromForm(new FormData(form), resolveCourses(current));
      if (
        await save(
          scheduleGoals(current, goal),
          t('trk.goalsSaved'),
        )
      )
        setModal(null);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : t('trk.goalsFailed'),
      );
    }
  }
  async function submitExam(form: HTMLFormElement) {
    if (isOffline) return;
    const f = new FormData(form),
      old = modal?.type === 'exam' ? modal.exam : undefined,
      draft = modal?.type === 'exam' ? modal.draft : undefined,
      fromMailId = modal?.type === 'exam' ? modal.fromMailId : undefined;
    const parsed = examSchema.safeParse({
      id: old?.id ?? crypto.randomUUID(),
      course: f.get('course'),
      label: f.get('label'),
      start: f.get('start'),
      end: f.get('end'),
      note: f.get('note'),
      source: old?.source ?? draft?.source ?? 'Kişisel kayıt',
      // Empty inputs mean "not set": omit the optional fields instead of storing ''.
      time: f.get('time') || undefined,
      kind: f.get('kind') || undefined,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0].message);
      return;
    }
    const current = latest.current.data!;
    if (
      await save({
        ...current,
        exams: old
          ? current.exams.map((e) => (e.id === old.id ? parsed.data : e))
          : [...current.exams, parsed.data],
      })
    ) {
      setModal(null);
      if (fromMailId) void resolveMailSuggestion(fromMailId, 'accepted', { recordSaved: true });
    }
  }
  async function deleteExam(exam: Exam) {
    if (isOffline) return;
    const current = latest.current.data!;
    if (
      confirm(t('trk.examDeleteConfirm')) &&
      (await save(
        {
          ...current,
          exams: current.exams.filter(
            (e) => e.id !== exam.id,
          ),
        },
        t('trk.examDeleted'),
      ))
    )
      setModal(null);
  }
  async function submitActivities(form: HTMLFormElement) {
    if (isOffline) return;
    const f = new FormData(form),
      activities = Array.from(
        new Set(
          String(f.get('activities'))
            .split('\n')
            .map((a) => a.trim())
            .filter(Boolean),
        ),
      );
    if (
      !activities.length ||
      activities.length > 50 ||
      activities.some((a) => a.length > 100)
    ) {
      setError(t('trk.actInvalid'));
      return;
    }
    if (await save({ ...latest.current.data!, activities })) {
      setModal(null);
      if (timerKind === 'activity')
        setTimerSubject(activities[0]);
    }
  }
  return {
    deletedEntries,
    resetDeletedEntries: () => setDeletedEntries([]),
    dismissDeletedEntry,
    removeEntry,
    undoEntry,
    saveSleepFeel,
    /** TrackerModal'ın form işleyicileri. */
    handlers: {
      submitEntry,
      deleteEntry,
      submitReading,
      clearReading,
      submitDay,
      submitGoals,
      submitExam,
      deleteExam,
      submitActivities,
    },
  };
}
