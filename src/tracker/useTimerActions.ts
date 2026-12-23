import { useState } from 'react';
import { useT } from '../i18n/index.ts';
import { elapsed, today, type Entry } from '../lib/model';
import { startPlanTimer } from '../lib/plan-actions';
import type { TimeBlock } from '../lib/timeline';
import type { LatestRef, Notify, SaveState } from './types';

type TimerActionsInput = {
  isOffline: boolean;
  date: string;
  latest: LatestRef;
  save: SaveState;
  setError: Notify;
  navigate: (tab: string) => void;
  /** Biten zamanlayıcıdan kayıt formunu açar (`fromTimer` + `timerId` ile). */
  openEntry: (entry?: Entry, fromTimer?: boolean, timerId?: string) => void;
};

/** Odak sekmesindeki zamanlayıcı seçimleri ve başlat / planlı blok / duraklat / bitir / iptal işleyicileri. */
export function useTimerActions({ isOffline, date, latest, save, setError, navigate, openEntry }: TimerActionsInput) {
  const t = useT();
  const [timerKind, setTimerKind] = useState<'study' | 'activity'>('study'),
    [timerSubject, setTimerSubject] = useState('de'),
    [timerMode, setTimerMode] = useState<'free' | 'pomo'>('free');
  async function startTimer(form: HTMLFormElement) {
    if (isOffline) return;
    const current = latest.current.data!;
    if (current.timer) return;
    const f = new FormData(form);
    await save(
      {
        ...current,
        timer: {
          id: crypto.randomUUID(),
          kind: timerKind,
          subject: timerSubject,
          topic: String(f.get('topic')),
          method: timerKind === 'study' ? String(f.get('method')) : '',
          mode: timerMode,
          accumulated: 0,
          runningSince: Date.now(),
          startedAt: Date.now(),
          date: today(),
        },
      },
      t('trk.timerStarted'),
    );
  }
  /** `planDate` defaults to the day shown in the app; Focus passes today. */
  async function startPlannedBlock(block: TimeBlock, planDate = date) {
    const current = latest.current.data!;
    if (current.timer?.planId === block.id && current.timer.planDate === planDate) {
      navigate('focus');
      return;
    }
    if (isOffline) return;
    // Timeline.run awaits this callback and displays plan validation errors.
    const next = startPlanTimer(current, planDate, block.id);
    if (await save(next, t('trk.plannedStarted'))) navigate('focus');
  }
  async function toggleTimer() {
    if (isOffline) return;
    const current = latest.current.data!,
      active = current.timer;
    if (!active) return;
    await save(
      {
        ...current,
        timer: {
          ...active,
          accumulated: elapsed(active),
          runningSince: active.runningSince !== null ? null : Date.now(),
        },
      },
      active.runningSince === null ? t('trk.timerResumed') : t('trk.timerPaused'),
    );
  }
  async function finishTimer() {
    if (isOffline) return;
    const current = latest.current.data!,
      active = current.timer;
    if (!active) return;
    const finishedAt = Date.now(),
      ms = elapsed(active, finishedAt);
    if (ms < 1000) {
      setError(t('trk.timerTooShort'));
      return;
    }
    const paused = { ...active, accumulated: ms, runningSince: null };
    if (
      active.runningSince !== null &&
      !(await save(
        { ...current, timer: paused },
        t('trk.timerReady'),
      ))
    )
      return;
    openEntry(
      {
        ...(active.startedAt !== undefined
          ? { actualStartedAt: active.startedAt, actualEndedAt: finishedAt }
          : {}),
        id: crypto.randomUUID(),
        date: active.date,
        kind: active.kind,
        subject: active.subject,
        seconds: Math.max(1, Math.round(ms / 1000)),
        topic: active.topic,
        method: active.method,
        focus: null,
        learning: '',
        result: '',
        attempted: null,
        correct: null,
        obstacle: '',
      },
      true,
      active.id,
    );
  }
  async function cancelTimer() {
    if (isOffline) return;
    if (confirm(t('focus.confirmCancel')))
      await save(
        { ...latest.current.data!, timer: null },
        t('focus.msgCancelled'),
      );
  }
  return {
    timerKind,
    setTimerKind,
    timerSubject,
    setTimerSubject,
    timerMode,
    setTimerMode,
    startTimer,
    startPlannedBlock,
    toggleTimer,
    finishTimer,
    cancelTimer,
  };
}
