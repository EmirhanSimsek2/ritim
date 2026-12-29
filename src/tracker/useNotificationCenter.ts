import { useEffect, useState } from 'react';
import { course } from '../lib/display';
import { goalsAt, readingGoalStatus } from '../lib/goals';
import { backupAgeDays, shouldRemindBackup, type BackupInfo } from '../lib/backup-reminder';
import { lowStockItems } from '../lib/inventory';
import type { InventoryClient } from '../lib/inventory-api';
import { isPastSuggestion } from '../lib/mail-actions';
import type { MailSuggestion } from '../lib/mail-suggestions';
import { today, type TrackerState } from '../lib/model';
import { readShowNotifications, writeShowNotifications } from '../lib/nav-prefs';
import {
  buildNotifications,
  dismissNotifications,
  readCategoryPrefs,
  readDismissed,
  visibleNotifications,
  writeCategoryPrefs,
  type CategoryPrefs,
} from '../lib/notifications';
import { staleActiveDays, upcomingExamsWithin } from '../lib/projects';
import { getSyncEngine } from '../lib/sync';
import type { ResolvedCourses } from './shared';

/**
 * v3.1 Paket 2: Bildirim Merkezi tercihleri (bölüm açık/kapalı, kategoriler, bugün kapatılanlar) ve
 * bildirim kaynağı sayaçları (kalıcı hatalı outbox işi, azalan envanter parçası).
 */
export function useNotificationCenter({ demo, inventoryClient }: { demo: boolean; inventoryClient: InventoryClient }) {
  // Varsayılan açık. Kapalıyken zil ve Günüm uyarı bantları görünmez.
  const [showNotifications, setShowNotifications] = useState(readShowNotifications);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifCategories, setNotifCategories] = useState<CategoryPrefs>(() => readCategoryPrefs());
  const [notifDismissed, setNotifDismissed] = useState(() => readDismissed(today()));
  const [syncFailedCount, setSyncFailedCount] = useState(0);
  const [noteConflictCount, setNoteConflictCount] = useState(0);
  const [lowStockCount, setLowStockCount] = useState(0);
  // Kalıcı hatalı kuyruk işi ve not çakışması sayıları (envanter çakışmaları kendi ekranında çözülür).
  useEffect(() => {
    if (demo) return;
    const engine = getSyncEngine();
    let alive = true;
    const refreshNoteConflicts = () => {
      void engine.noteConflicts().then(
        (list) => alive && setNoteConflictCount(list.length),
        () => undefined,
      );
    };
    void engine.failures().then(
      (list) => alive && setSyncFailedCount(list.length),
      () => undefined,
    );
    refreshNoteConflicts();
    const unsubscribe = engine.subscribe((status) => {
      if (!alive) return;
      setSyncFailedCount(status.failed);
      refreshNoteConflicts();
    });
    return () => {
      alive = false;
      unsubscribe();
    };
  }, [demo]);
  // Azalan parça sayısı (LowStockCard ile aynı yol: yerel önbellek, önizlemede bellek-içi liste).
  useEffect(() => {
    if (!showNotifications) return;
    let alive = true;
    const read = () => {
      const pending = inventoryClient.readCache
        ? inventoryClient.readCache().then((snap) => snap.items)
        : inventoryClient.list();
      void pending.then((items) => alive && setLowStockCount(lowStockItems(items).length)).catch(() => {});
    };
    read();
    const unsubscribe = inventoryClient.subscribe?.(read);
    return () => {
      alive = false;
      unsubscribe?.();
    };
  }, [inventoryClient, showNotifications]);
  function toggleShowNotifications(show: boolean) {
    writeShowNotifications(show);
    setShowNotifications(show);
    if (!show) setNotifOpen(false);
  }
  function toggleCategory(category: keyof CategoryPrefs, enabled: boolean) {
    const next = { ...notifCategories, [category]: enabled };
    writeCategoryPrefs(next);
    setNotifCategories(next);
  }
  function dismissNotifs(ids: string[], day: string) {
    setNotifDismissed((current) => dismissNotifications(ids, day, current));
  }
  return {
    showNotifications,
    toggleShowNotifications,
    notifOpen,
    setNotifOpen,
    notifCategories,
    toggleCategory,
    notifDismissed,
    dismissNotifs,
    syncFailedCount,
    noteConflictCount,
    lowStockCount,
  };
}

export type NotificationCenterState = ReturnType<typeof useNotificationCenter>;

/** Bildirim Merkezi'nde görünen liste (saf; her çizimde ucuz). */
export function trackerNotifications({
  state,
  allCourses,
  currentDay,
  now,
  isOffline,
  syncError,
  backupInfo,
  mailSuggestions,
  mailSilent,
  center,
}: {
  state: TrackerState;
  allCourses: ResolvedCourses;
  currentDay: string;
  now: number;
  isOffline: boolean;
  syncError: string;
  backupInfo: BackupInfo | null;
  mailSuggestions: MailSuggestion[];
  mailSilent: boolean;
  center: NotificationCenterState;
}) {
  const backupDue = !!backupInfo && !isOffline && shouldRemindBackup(backupInfo, now);
  const notifications = buildNotifications({
    mailSuggestions: mailSuggestions.filter((s) => !isPastSuggestion(s, currentDay)),
    upcomingExams: upcomingExamsWithin(state.exams, currentDay, 7).map((exam) => ({
      id: exam.id,
      label: exam.label,
      daysLeft: exam.daysLeft,
      courseName: course(exam.course, allCourses)?.name ?? exam.course,
    })),
    readingStatus: readingGoalStatus(state.days[currentDay]?.pages, goalsAt(state, currentDay)?.pages, {
      date: currentDay,
    }),
    backup: { due: backupDue, days: backupInfo ? backupAgeDays(backupInfo.lastAt, now) : null },
    sync: { failed: center.syncFailedCount, noteConflicts: center.noteConflictCount, error: !isOffline && !!syncError },
    staleProjects: (state.projects ?? []).flatMap((project) => {
      const days = staleActiveDays(project, now);
      return days === null ? [] : [{ id: project.id, name: project.name, days }];
    }),
    lowStockCount: center.lowStockCount,
    mailSilent,
  });
  return center.showNotifications
    ? visibleNotifications(notifications, center.notifDismissed, center.notifCategories, currentDay)
    : [];
}
