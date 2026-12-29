import { activeTerm, resolveCourses } from './lib/academics';
import { localizedSubject } from './lib/display';
import FocusView from './components/FocusView';
import OfflineBanner from './components/OfflineBanner';
import { shouldRemindBackup, snoozeBackup } from './lib/backup-reminder';
import ErrorBoundary from './components/ErrorBoundary';
import BrandMark from './components/BrandMark';
import TabLoading from './components/TabLoading';
import QuickCapture from './components/QuickCapture';
import CommandPalette from './components/CommandPalette';
import { readShowHabits, readShowLowStock, writeShowHabits, writeShowLowStock } from './lib/nav-prefs';
import type { NotificationAction } from './lib/notifications';
import './notifications.css';
import { MINI_FOCUS_FORM_SIZE, MINI_FOCUS_TITLE, isMiniFocusWindow } from './lib/focus-window';
import { createMemoryNotesClient } from './lib/notes-api';
import { createOfflineNotesClient } from './lib/notes-offline';
import { createMemoryInventoryClient } from './lib/inventory-api';
import { createOfflineInventoryClient } from './lib/inventory-offline';
import { getSyncEngine } from './lib/sync';
import { isReadOnlyOfflineTab } from './lib/state-cache';
import { scrollPageToTop } from './lib/mobile-viewport';
import { useMediaQuery } from './lib/device';
import {
  closeCaptureOverlay,
  parseQuickCaptureParam,
  resolveQuickCaptureIntent,
  type QuickCaptureMode,
} from './lib/quick-capture';
import type { Note } from './lib/notes';
import { requestSettingsGroup } from './lib/settings-target';
import { isExamPast, sortExams } from './lib/exams';
import { version as appVersion } from '../package.json';
import { useLocalizeText, useT } from './i18n/index.ts';
import { syncStatusKey } from './lib/load-status';
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import {
  blankDay,
  dateSchema,
  elapsed,
  followToday,
  shiftDate,
  summarise,
  today,
  weekStart,
  type Entry,
  type Exam,
} from './lib/model';
import LazyTab from './tracker/LazyTab';
import { HEAD_KEYS, NAV_DEFS } from './tracker/nav';
import { SchoolHub, SyncPill, TrackerSidebar, TrackerTopbar } from './tracker/TrackerNav';
import { isSchoolPlace, readSchoolPlace, writeSchoolPlace } from './tracker/school-place';
import { placeFromSearch, placeOf, targetOf, type Place } from './tracker/tab-url';
import { useTabHistory } from './tracker/useTabHistory';
import { TOP_MENU_QUERY } from './tracker/useNavFit';
import TodayView from './tracker/TodayView';
import ExamCard from './tracker/ExamCard';
import RecordNotices from './tracker/RecordNotices';
import TrackerModal, { type Modal } from './tracker/TrackerModal';
import { demoStateForLocation, useTrackerSync } from './tracker/useTrackerSync';
import { useAppearanceSync } from './tracker/useAppearanceSync';
import { trackerNotifications, useNotificationCenter } from './tracker/useNotificationCenter';
import { useQuickCapture, type QuickOverlay } from './tracker/useQuickCapture';
import { useMailSuggestions } from './tracker/useMailSuggestions';
import { useSuggestionFocus } from './tracker/useSuggestionFocus';
import { useProjectActions } from './tracker/useProjectActions';
import { useTimerActions } from './tracker/useTimerActions';
import { useEntryForms } from './tracker/useEntryForms';
import type { GradesSection, UndoableItem, UndoableNotice } from './tracker/types';
import { useDiscardGuard } from './tracker/useDiscardGuard';
import { useModalFocusTrap } from './tracker/useModalFocusTrap';

// §0.8: Notlar & Fikirler sekmesi ve yalnızca bu sekmenin kullandığı modüller sekme açılınca yüklenir.
const NotesView = lazy(() => import('./notes/NotesView'));
// §9.2: Envanter sekmesi de sekme açılınca yüklenir.
const InventoryView = lazy(() => import('./inventory/InventoryView'));
// Projeler sekmesi (envanterden parça aktarma) de sekme açılınca yüklenir.
const ProjectsView = lazy(() => import('./projects/ProjectsView'));
// Sekmeye özel görünümler de ilk açılış paketinden çıkarıldı (Gün planı ~28 kB, Alışkanlıklar ~21 kB küçültülmüş).
// Service Worker dist/ altındaki tüm parçaları önceden önbelleğe aldığı için çevrimdışı da açılırlar.
const Timeline = lazy(() => import('./Timeline'));
const Habits = lazy(() => import('./Habits'));
// Haftalık bakış açılış sekmesi değil; kendi kartlarıyla (plan sonuçları, alışkanlık özeti) birlikte tembel yüklenir.
const ReviewView = lazy(() => import('./tracker/ReviewView'));
const CoursesView = lazy(() => import('./components/CoursesView'));
const CoursePhotosSection = lazy(() => import('./components/CoursePhotosSection'));
const MailSuggestionsCard = lazy(() => import('./components/MailSuggestionsCard'));
const GoalsView = lazy(() => import('./components/GoalsView'));
const GradesView = lazy(() => import('./grades/GradesView'));
// Desktop focus window only (Kıvılcım hotkey): never part of the normal app's first load.
const loadMiniFocus = () => import('./components/MiniFocus');
const MiniFocus = lazy(loadMiniFocus);
const AcademicView = lazy(() => import('./academic/AcademicView'));
const AcademicCalendarCard = lazy(() => import('./academic/AcademicCalendarCard'));
const SettingsView = lazy(() => import('./components/SettingsView'));
const NotificationCenter = lazy(() => import('./components/NotificationCenter'));

/**
 * Uygulama kabuğu: sekme / tarih / modal / hızlı yakalama arayüz durumunu tutar ve iş mantığını
 * `src/tracker/use*.ts` hook'larından toplar. Hook'lar birbirini içe aktarmaz; bağlantılar buradan verilir.
 */
export default function Tracker({
  demo = false,
  initialQuickCapture = null,
  onQuickCaptureConsumed,
}: {
  demo?: boolean;
  initialQuickCapture?: QuickCaptureMode | null;
  onQuickCaptureConsumed?: () => void;
}) {
  const t = useT();
  const lt = useLocalizeText();
  const [showHabits, setShowHabits] = useState(readShowHabits);
  const [showLowStock, setShowLowStock] = useState(readShowLowStock);
  const ALL_NAV_ITEMS = NAV_DEFS.map((n) => ({ id: n.id, label: t(n.key), icon: n.icon, group: n.group }));
  const NAV_ITEMS = ALL_NAV_ITEMS.filter((n) => n.id !== 'habits' || showHabits);
  function toggleShowHabits(next: boolean) {
    setShowHabits(next);
    writeShowHabits(next);
  }
  function toggleShowLowStock(next: boolean) {
    setShowLowStock(next);
    writeShowLowStock(next);
  }
  // Desktop focus window (Kıvılcım hotkey): only the Focus card, no navigation chrome.
  const [miniFocus] = useState(() => {
    const mini = isMiniFocusWindow(location.pathname, location.search);
    // Fetch the mini view's chunk alongside the state instead of after it.
    if (mini) void loadMiniFocus();
    return mini;
  });
  // From 721px the bell / search / sync buttons share the menu row; phones keep them in the top bar.
  const topMenu = useMediaQuery(TOP_MENU_QUERY, true);
  // The address changes with the open tab; "reset demo" needs the one the page was opened with.
  const [openedSearch] = useState(() => location.search);
  const { suggestionFocus, focusSuggestion, clearSuggestionFocus } = useSuggestionFocus(openedSearch);
  const [tab, setTab] = useState(() => targetOf(placeFromSearch(openedSearch)).tab),
    [demoResetKey, setDemoResetKey] = useState(0),
    [date, setDate] = useState(today),
    [week, setWeek] = useState(() => weekStart(today())),
    [modal, setModal] = useState<Modal>(() =>
      demo && new URLSearchParams(location.search).get('duzenle') === '1'
        ? { type: 'goals' }
        : null,
    ),
    [now, setNow] = useState(Date.now());
  const [habitEditing, setHabitEditing] = useState(false);
  const notesClient = useMemo(
    () => (demo ? createMemoryNotesClient() : createOfflineNotesClient({ sync: getSyncEngine() })),
    [demo],
  );
  const inventoryClient = useMemo(
    () => (demo ? createMemoryInventoryClient() : createOfflineInventoryClient({ sync: getSyncEngine() })),
    [demo],
  );
  const [inventoryAddRequested, setInventoryAddRequested] = useState(false);
  const handleInventoryAddHandled = useCallback(() => setInventoryAddRequested(false), []);
  const [quickOverlay, setQuickOverlay] = useState<QuickOverlay>(() => {
    const mode = demo
      ? parseQuickCaptureParam(location.search)
      : (initialQuickCapture ?? resolveQuickCaptureIntent(location.search));
    return mode ? { type: 'capture', mode } : null;
  });
  const [focusNote, setFocusNote] = useState<{
    id: string;
    archived: boolean;
    nonce: number;
  } | null>(null);
  // Projeler › "Notları aç": Notlar sekmesi bu alana süzülerek açılır.
  const [focusSpace, setFocusSpace] = useState<{ key: string; nonce: number } | null>(null);
  // Günüm › Odak projeleri: seçilen proje Projeler sekmesinde doğrudan açılır.
  const [focusProjectId, setFocusProjectId] = useState<string | null>(null);

  const sync = useTrackerSync({ demo, editing: !!modal || habitEditing || !!quickOverlay });
  const { data, revision, loading, saving, error, setError, toast, setToast, syncError } = sync;
  const { browserOnline, isOffline, lastSyncedAt, backupInfo, setBackupInfo, busy, latest, load, save } = sync;
  const allCourses = resolveCourses(data);
  const subj = (e: { kind: string; subject: string }) => localizedSubject(e, t, allCourses);
  const notif = useNotificationCenter({ demo, inventoryClient });
  const appearance = useAppearanceSync({ demo, data, isOffline, latest, save, setToast });
  const quick = useQuickCapture({
    demo,
    data,
    notesClient,
    quickOverlay,
    setQuickOverlay,
    modalOpen: !!modal,
    shortcutsEnabled: !miniFocus,
    busy,
    latest,
    setToast,
    onQuickCaptureConsumed,
  });
  const closeModal = useCallback(() => {
    setModal(null);
    setError('');
  }, [setError]);
  // The school hub row opens the syllabus directly, so this lives above GradesView.
  const [gradesSection, setGradesSection] = useState<GradesSection>(
    () => targetOf(placeFromSearch(openedSearch)).gradesSection,
  );
  const place = placeOf(tab, gradesSection);
  useEffect(() => {
    if (isSchoolPlace(place)) writeSchoolPlace(place);
  }, [place]);
  function navigate(next: string) {
    openPlace(next);
  }
  function openPlace(next: Place) {
    const target = targetOf(next);
    if (target.tab !== 'projects') setFocusProjectId(null);
    if (target.tab !== 'courses') clearSuggestionFocus();
    setTab(target.tab);
    setGradesSection(target.gradesSection);
    closeModal();
    scrollPageToTop();
  }
  function openProject(projectId: string | null) {
    setFocusProjectId(projectId);
    navigate('projects');
  }
  function changeDate(next: string) {
    if (!dateSchema.safeParse(next).success) return;
    setDate(next);
    setWeek(weekStart(next));
  }
  function openEntry(entry?: Entry, fromTimer = false, timerId?: string) {
    if (isOffline) return;
    setQuickOverlay(null);
    setModal({ type: 'entry', entry, fromTimer, timerId });
  }
  const mail = useMailSuggestions({
    demo,
    isOffline,
    showNotifications: notif.showNotifications,
    data,
    latest,
    save,
    setError,
    setToast,
    setModal,
    saveQuickTextNote: quick.saveQuickTextNote,
    onOpenProject: openProject,
  });
  const projects = useProjectActions({
    isOffline,
    date,
    isFutureDay: date > today(),
    busy,
    latest,
    save,
    setError,
    setToast,
  });
  // Undo for deletes made inside lazy tabs (grades, calendar, schedule). `restore` runs on the latest state,
  // so later edits are kept.
  const [undoable, setUndoable] = useState<UndoableItem[]>([]);
  const undoSeq = useRef(0);
  const showUndoable: UndoableNotice = (message, restore) => {
    setToast('');
    setUndoable((list) => [...list, { id: ++undoSeq.current, message, restore }].slice(-3));
  };
  const dismissUndoable = (id: number) => setUndoable((list) => list.filter((item) => item.id !== id));
  async function undoItem(item: UndoableItem) {
    const current = latest.current.data;
    if (isOffline || busy.current || !current) return;
    const restored = item.restore(current);
    // Nothing to put back: the item is already there again.
    if (!Object.keys(restored).length || (await save({ ...current, ...restored }, t('notice.restored')))) dismissUndoable(item.id);
  }
  const timerActions = useTimerActions({ isOffline, date, latest, save, setError, navigate, openEntry });
  const forms = useEntryForms({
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
    timerKind: timerActions.timerKind,
    setTimerSubject: timerActions.setTimerSubject,
    resolveMailSuggestion: mail.resolveMailSuggestion,
  });
  const guard = useDiscardGuard(modal, closeModal, busy);
  useModalFocusTrap(modal, guard.escape, busy);
  /** Back closes what is open on top of the page, but never drops what was typed into it. */
  function mayLeave() {
    if (modal) return guard.requestClose();
    if (quickOverlay?.type === 'capture' && quickOverlay.mode === 'voice') return false;
    if (document.querySelector('.main [role="dialog"] :is(input,select,textarea,[contenteditable="true"])')) return false;
    setQuickOverlay(null);
    notif.setNotifOpen(false);
    return true;
  }
  useTabHistory({ place, enabled: !miniFocus, mayLeave, onOpen: openPlace });
  // Palette › "Start focus": the Focus tab opens with its start button focused, so Enter starts the timer.
  const [focusStart, setFocusStart] = useState(0);
  useEffect(() => {
    if (focusStart) document.querySelector<HTMLElement>('.focus-card form .button.primary')?.focus();
  }, [focusStart]);
  const hasRunningTimer = Boolean(data?.timer && data.timer.runningSince !== null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    if (hasRunningTimer) {
      tick();
      const id = setInterval(tick, 1000);
      return () => clearInterval(id);
    }
    const id = setInterval(tick, 60_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [hasRunningTimer]);
  // Day rollover: a window left open overnight (desktop app / PWA) must not stay on the old day.
  const lastToday = useRef(today());
  useEffect(() => {
    const previous = lastToday.current,
      current = today();
    if (current === previous) return;
    lastToday.current = current;
    const next = followToday(date, previous, current);
    if (next !== date) changeDate(next);
  }, [now, date]);
  useEffect(() => {
    if (miniFocus) document.title = MINI_FOCUS_TITLE;
  }, [miniFocus]);
  // The entry form that "Finish" opens does not fit the mini window: grow it while a modal is open, then
  // restore the user's compact size. Edge app windows allow resizeTo; elsewhere it is a harmless no-op.
  const miniSizeBeforeModal = useRef<{ width: number; height: number } | null>(null);
  useEffect(() => {
    if (!miniFocus) return;
    if (modal && !miniSizeBeforeModal.current) {
      miniSizeBeforeModal.current = { width: window.outerWidth, height: window.outerHeight };
      window.resizeTo(
        Math.max(window.outerWidth, MINI_FOCUS_FORM_SIZE.width),
        Math.max(window.outerHeight, MINI_FOCUS_FORM_SIZE.height),
      );
    } else if (!modal && miniSizeBeforeModal.current) {
      const { width, height } = miniSizeBeforeModal.current;
      miniSizeBeforeModal.current = null;
      window.resizeTo(width, height);
    }
  }, [miniFocus, modal]);
  // A small window must not flash the full-size load screen: show the empty clock until the state arrives.
  if (miniFocus && loading && !data && !error)
    return (
      <div className="app-shell mini-focus" data-testid="mini-focus-loading">
        <main className="mini-focus-main">
          <span className="mini-focus-time mini-focus-time-loading" aria-label={t('shell.loadingRecords')}>
            --:--
          </span>
        </main>
      </div>
    );
  if (loading && !data)
    return (
      <main className="load-screen">
        <BrandMark />
        <h1>Ritim</h1>
        <p>{t('shell.loadingRecords')}</p>
        {error && (
          <>
            <p role="alert">{lt(error)}</p>
            <button onClick={() => load(false, false, true)}>{t('shell.retry')}</button>
            <button
              onClick={() =>
                window.dispatchEvent(new Event('ritim-session-expired'))
              }
            >
              {t('shell.signIn')}
            </button>
          </>
        )}
      </main>
    );
  if (!data)
    return (
      <main className="load-screen">
        <h1>{t('shell.connectFail')}</h1>
        <p role="alert">{lt(error)}</p>
        <button onClick={() => load(false, false, true)}>{t('shell.retry')}</button>
      </main>
    );
  const state = data;
  const day = state.days[date] ?? blankDay(),
    weekEnd = shiftDate(week, 6),
    report = summarise(state, week, weekEnd);
  const syncLabel = t(syncStatusKey({ demo, isOffline, browserOnline, saving, syncError }));
  const timer = state.timer,
    elapsedMs = elapsed(timer, now),
    timerReady = !!timer && timer.mode === 'pomo' && elapsedMs >= 1500000;
  const currentDay = today();
  const termWeekOne = activeTerm(state).weekOneStart;
  const exams = sortExams(state.exams, allCourses, termWeekOne);
  const upcoming = exams.filter((e) => !isExamPast(e, currentDay, termWeekOne));
  // v3.1 Paket 2: Bildirim Merkezi listesi (saf; her çizimde ucuz).
  const visibleNotifs = trackerNotifications({
    state,
    allCourses,
    currentDay,
    now,
    isOffline,
    syncError,
    backupInfo,
    mailSuggestions: mail.mailSuggestions,
    mailSilent: mail.mailSilent,
    center: notif,
  });
  const urgentNotifs = visibleNotifs.some((n) => n.level === 'urgent');
  function handleNotificationAction(action: NotificationAction) {
    notif.setNotifOpen(false);
    if (action.kind === 'navigate') {
      if (action.settingsGroup) requestSettingsGroup(action.settingsGroup);
      navigate(action.tab);
      if (action.suggestionId) focusSuggestion(action.suggestionId);
    } else if (action.kind === 'reading') {
      changeDate(currentDay);
      navigate('today');
      if (!isOffline) setModal({ type: 'reading' });
    } else if (action.kind === 'backup') void sync.exportData();
    else if (action.kind === 'snoozeBackup')
      setBackupInfo((info) => (info ? { ...info, snoozeUntil: snoozeBackup() } : info));
  }
  const dismissNotifs = (ids: string[]) => notif.dismissNotifs(ids, currentDay);
  function openInventoryFromPalette(add: boolean) {
    setQuickOverlay(null);
    setInventoryAddRequested(add);
    navigate('inventory');
  }
  function openNoteFromPalette(note: Note) {
    setQuickOverlay(null);
    setFocusNote((prev) => ({
      id: note.id,
      archived: note.archived,
      nonce: (prev?.nonce ?? 0) + 1,
    }));
    navigate('notes');
  }
  function resetDemo() {
    sync.replaceState(demoStateForLocation(openedSearch), 0);
    forms.resetDeletedEntries();
    setUndoable([]);
    notesClient.reset?.();
    inventoryClient.reset?.();
    quick.resetPaletteNotes();
    setFocusNote(null);
    setDemoResetKey((n) => n + 1);
    setToast('');
    setError('');
  }
  // Dersler & takvim sekmesi de aynı kartı kullanır (render prop).
  function examCard(e: Exam) {
    return (
      <ExamCard
        key={e.id}
        exam={e}
        courses={allCourses}
        disabled={saving || isOffline}
        onEdit={(exam) => setModal({ type: 'exam', exam })}
      />
    );
  }
  const offlineBanner = (
    <OfflineBanner
      syncedAt={lastSyncedAt}
      checking={sync.checkingConnection}
      serverDown={browserOnline}
      onRetry={() => void load(true, false, true)}
    />
  );
  const errorBanner = !modal && error && (
    <div className="error-banner" role="alert">
      <span>{lt(error)}</span>
      <button className="icon-button" onClick={() => setError('')} aria-label={t('shell.dismissAlert')}>
        <X size={17} />
      </button>
    </div>
  );
  const focusView = (
    <FocusView
      state={state}
      timer={timer}
      elapsedMs={elapsedMs}
      timerReady={timerReady}
      timerMode={timerActions.timerMode}
      timerKind={timerActions.timerKind}
      timerSubject={timerActions.timerSubject}
      saving={saving}
      readOnly={isOffline}
      setTimerMode={timerActions.setTimerMode}
      setTimerKind={timerActions.setTimerKind}
      setTimerSubject={timerActions.setTimerSubject}
      toggleTimer={timerActions.toggleTimer}
      finishTimer={timerActions.finishTimer}
      startTimer={timerActions.startTimer}
      onManualEntry={() => openEntry()}
      onCancel={timerActions.cancelTimer}
      onStartPlanned={(block) => {
        timerActions.startPlannedBlock(block, currentDay).catch((e: unknown) => {
          setError(e instanceof Error ? e.message : t('trk.saveFailed'));
        });
      }}
    />
  );
  const recordNotices = !modal && !habitEditing && (
    <RecordNotices
      deletedEntries={forms.deletedEntries}
      toast={toast}
      courses={allCourses}
      saving={saving}
      readOnly={isOffline}
      onUndo={forms.undoEntry}
      onDismiss={forms.dismissDeletedEntry}
      undoable={undoable}
      onUndoItem={(item) => void undoItem(item)}
      onDismissItem={dismissUndoable}
    />
  );
  const trackerModal = modal && (
    <TrackerModal
      modal={modal}
      state={state}
      day={day}
      date={date}
      error={error}
      saving={saving}
      readOnly={isOffline}
      navItems={NAV_ITEMS}
      tab={tab}
      handlers={forms.handlers}
      onNavigate={navigate}
      onClose={guard.requestClose}
      onClearError={() => setError('')}
      guard={guard}
    />
  );
  const quickCapture = (
    <QuickCapture
      mode={quickOverlay?.type === 'capture' ? quickOverlay.mode : null}
      onOpenMode={(mode) => {
        if (modal) return;
        setQuickOverlay({ type: 'capture', mode });
      }}
      onClose={() => setQuickOverlay(closeCaptureOverlay)}
      onSaveTextNote={quick.saveQuickTextNote}
      onAttachAudio={quick.attachQuickAudio}
      projectSpaces={state.projectSpaces}
      courses={allCourses}
    />
  );
  if (miniFocus)
    return (
      <div className="app-shell mini-focus" data-testid="mini-focus">
        <main className="mini-focus-main">
          <Suspense fallback={null}>
            <MiniFocus
              state={state}
              timer={timer}
              elapsedMs={elapsedMs}
              timerReady={timerReady}
              timerMode={timerActions.timerMode}
              timerKind={timerActions.timerKind}
              timerSubject={timerActions.timerSubject}
              saving={saving}
              readOnly={isOffline}
              error={!modal && error ? lt(error) : ''}
              onDismissError={() => setError('')}
              setTimerMode={timerActions.setTimerMode}
              setTimerKind={timerActions.setTimerKind}
              setTimerSubject={timerActions.setTimerSubject}
              toggleTimer={timerActions.toggleTimer}
              finishTimer={timerActions.finishTimer}
              startTimer={timerActions.startTimer}
              onCancel={timerActions.cancelTimer}
            />
          </Suspense>
        </main>
        {trackerModal}
      </div>
    );
  const pill = {
    showNotifications: notif.showNotifications,
    notifOpen: notif.notifOpen,
    notifCount: visibleNotifs.length,
    notifUrgent: urgentNotifs,
    saving,
    isOffline,
    syncError,
    syncLabel,
    onToggleNotifications: () => notif.setNotifOpen((open) => !open),
    onOpenSettings: () => navigate('settings'),
  };
  return (
    <div className="app-shell">
      <TrackerSidebar
        demo={demo}
        navItems={NAV_ITEMS}
        tab={tab}
        timerActive={!!timer}
        onNavigate={navigate}
        onOpenSchool={() => openPlace(readSchoolPlace())}
        onOpenMore={(tabs) => setModal(tabs ? { type: 'navigation', tabs } : { type: 'navigation' })}
      >
        {topMenu && <SyncPill {...pill} onOpenSearch={() => setQuickOverlay({ type: 'palette' })} />}
      </TrackerSidebar>
      <main className="main">
        {!topMenu && (
          <TrackerTopbar
            demo={demo}
            tabLabel={ALL_NAV_ITEMS.find((n) => n.id === tab)?.label}
            {...pill}
            onRefresh={() => load(true, false, true)}
          />
        )}
        <div className="page-content">
          {demo && (
            <section className="demo-banner" role="status">
              <div>
                <strong>{t('demo.title')}</strong>
                <p>{t('demo.body')}</p>
              </div>
              <button type="button" className="button secondary" onClick={resetDemo}>
                {t('demo.reset')}
              </button>
              <a className="text-button" href="/">
                {t('demo.back')}
              </a>
            </section>
          )}
          {isOffline && isReadOnlyOfflineTab(tab) && offlineBanner}
          {errorBanner}
          {/* v3.1 Paket 2: Günüm'deki yedek bandı Bildirim Merkezi'ne taşındı (bölüm gizliyse hiç gösterilmez). */}
          <div className="page-heading">
            <div>
              <h1>
                {tab === 'today'
                  ? t(date === today() ? 'head.today.now' : 'head.today.other')
                  : HEAD_KEYS[tab] && t(HEAD_KEYS[tab])}
              </h1>
            </div>
          </div>
          {isSchoolPlace(place) && <SchoolHub place={place} navItems={ALL_NAV_ITEMS} phone={!topMenu} onOpen={openPlace} />}
          {tab === 'planner' && (
            <LazyTab scope="planner">
              <Timeline
                state={state}
                date={date}
                onDate={changeDate}
                save={save}
                saving={saving}
                readOnly={isOffline}
                onEditing={setHabitEditing}
                error={error}
                onStart={timerActions.startPlannedBlock}
              />
            </LazyTab>
          )}
          {tab === 'habits' && (
            <LazyTab scope="habits">
              <Habits
                state={state}
                date={date}
                onDate={changeDate}
                save={save}
                saving={saving}
                readOnly={isOffline}
                error={error}
                onEditing={setHabitEditing}
              />
            </LazyTab>
          )}
          {tab === 'today' && (
            <TodayView
              demo={demo}
              state={state}
              date={date}
              day={day}
              week={week}
              report={report}
              upcoming={upcoming}
              elapsedMs={elapsedMs}
              saving={saving}
              readOnly={isOffline}
              showNotifications={notif.showNotifications}
              urgentMailCount={mail.urgentMailCount}
              showHabits={showHabits}
              showLowStock={showLowStock}
              inventoryClient={inventoryClient}
              examCard={examCard}
              onNavigate={navigate}
              onChangeDate={changeDate}
              onOpenEntry={(entry) => openEntry(entry)}
              onDeleteEntry={forms.removeEntry}
              onOpenModal={(type) => setModal({ type })}
              onSleepFeel={(feel) => void forms.saveSleepFeel(feel)}
              onChangeLearning={projects.changeLearning}
              onCompleteProjectStep={(project, stepId) => void projects.completeProjectStep(project, stepId)}
              onAddProjectToPlan={(project) => void projects.addProjectToTodayPlan(project)}
              onOpenProject={openProject}
            />
          )}
          {tab === 'focus' && focusView}
          {tab === 'review' && (
            <LazyTab scope="review">
              <ReviewView
                state={state}
                week={week}
                report={report}
                onChangeWeek={setWeek}
                onChangeDate={changeDate}
                onNavigate={navigate}
              />
            </LazyTab>
          )}
          {tab === 'courses' && (
            <LazyTab scope="courses">
              <CoursesView
                state={state}
                exams={exams}
                examCard={examCard}
                demo={demo}
                readOnly={isOffline}
                saving={saving}
                onAddExam={() => setModal({ type: 'exam' })}
                onOpenProject={(id) => openProject(id)}
                onSaveState={save}
                onStudyCourse={(id) => {
                  timerActions.setTimerKind('study');
                  timerActions.setTimerSubject(id);
                  navigate('focus');
                }}
                mailSection={
                  mail.mailSuggestions.length > 0 || mail.mailResolved.length > 0 ? (
                    <Suspense fallback={null}>
                      <MailSuggestionsCard
                        suggestions={mail.mailSuggestions}
                        courses={allCourses}
                        readOnly={isOffline}
                        busyId={mail.mailBusyId}
                        focus={suggestionFocus}
                        onAddExam={mail.openExamFromMail}
                        exams={state.exams}
                        onUpdateExam={mail.updateExamFromMail}
                        onAddTime={(s) => mail.updateExamFromMail(s, true)}
                        onAddNote={mail.saveNoteFromMail}
                        onDismiss={mail.dismissMailSuggestion}
                        scheduleSlots={state.scheduleSlots ?? []}
                        recentResolved={mail.mailResolved}
                        onCrossDay={(s) => void mail.crossDayFromMail(s)}
                        onCrossWeek={(s) => void mail.crossWeekFromMail(s)}
                        onOpenProject={(s) => void mail.openProjectFromMail(s)}
                        onAddToPlan={(s, day) => void mail.addMailToPlan(s, day)}
                        onUndo={(s) => void mail.undoMailSuggestion(s)}
                      />
                    </Suspense>
                  ) : null
                }
                onUndoable={showUndoable}
                calendarSection={(termEditor) => (
                  <Suspense fallback={null}>
                    <AcademicCalendarCard
                      state={state}
                      readOnly={isOffline}
                      onSave={(patch, message) => save({ ...latest.current.data!, ...patch }, message)}
                      termEditor={termEditor}
                      onUndoable={showUndoable}
                    />
                  </Suspense>
                )}
                photosSection={
                  <Suspense fallback={null}>
                    <CoursePhotosSection
                      state={state}
                      demo={demo}
                      readOnly={isOffline}
                      onNotice={setToast}
                    />
                  </Suspense>
                }
              />
            </LazyTab>
          )}
          {tab === 'grades' && (
            <LazyTab scope="grades">
              <GradesView
                state={state}
                demo={demo}
                readOnly={isOffline}
                onSave={(next, message, syncedCourses) =>
                  save(
                    {
                      ...latest.current.data!,
                      gradebook: next,
                      ...(syncedCourses ? { courses: syncedCourses } : {}),
                    },
                    message,
                  )
                }
                onSaveSyllabi={(next, message) => save({ ...latest.current.data!, syllabi: next }, message)}
                section={gradesSection}
                onSectionChange={setGradesSection}
                onUndoable={showUndoable}
              />
            </LazyTab>
          )}
          {tab === 'academic' && (
            <LazyTab scope="academic">
              <AcademicView
                state={state}
                demo={demo}
                readOnly={isOffline}
                onSave={(next, message) => save({ ...latest.current.data!, academic: next }, message)}
              />
            </LazyTab>
          )}
          {tab === 'goals' && (
            <LazyTab scope="goals">
              <GoalsView
                state={state}
                day={day}
                date={date}
                readOnly={isOffline}
                onEditGoals={() => setModal({ type: 'goals' })}
                onSaveMilestones={(next, message) =>
                  save({ ...latest.current.data!, milestoneGoals: next }, message)
                }
              />
            </LazyTab>
          )}
          {tab === 'notes' && (
            <ErrorBoundary scope="notes">
              <Suspense fallback={<TabLoading label={t('tabLoading.notes')} />}>
                <NotesView
                  demo={demo}
                  client={notesClient}
                  projectSpaces={state.projectSpaces}
                  courses={resolveCourses(state)}
                  savingSpaces={saving}
                  resetKey={demoResetKey}
                  refreshKey={quick.notesRefreshKey}
                  focusNote={focusNote}
                  focusSpace={focusSpace}
                  onProjectSpaceAction={isOffline ? undefined : projects.changeProjectSpace}
                  projects={state.projects ?? []}
                  onOpenProject={openProject}
                  onAddTaskToPlan={isOffline ? undefined : projects.addTaskToTodayPlan}
                  onEditingChange={setHabitEditing}
                  onNotice={setToast}
                  onOpenSettings={() => {
                    requestSettingsGroup('connections');
                    navigate('settings');
                  }}
                />
              </Suspense>
            </ErrorBoundary>
          )}
          {tab === 'inventory' && (
            <ErrorBoundary scope="inventory">
              <Suspense fallback={<TabLoading label={t('tabLoading.inventory')} />}>
                <InventoryView
                  client={inventoryClient}
                  resetKey={demoResetKey}
                  addRequested={inventoryAddRequested}
                  onAddRequestHandled={handleInventoryAddHandled}
                  onNotice={setToast}
                />
              </Suspense>
            </ErrorBoundary>
          )}
          {tab === 'projects' && projects.milestoneBridge.length > 0 && (
            <div className="milestone-bridge" role="status" data-testid="milestone-bridge">
              <span>
                {t('milestone.bridgeText', {
                  project: projects.milestoneBridge[0].projectName,
                  goal: projects.milestoneBridge[0].goalTitle,
                })}
              </span>
              <span className="milestone-bridge-actions">
                <button
                  type="button"
                  className="button primary"
                  disabled={saving || isOffline}
                  onClick={() => void projects.acceptMilestoneBridge()}
                >
                  {t('milestone.bridgeYes')}
                </button>
                <button type="button" className="button secondary" onClick={projects.skipMilestoneBridge}>
                  {t('milestone.bridgeSkip')}
                </button>
              </span>
            </div>
          )}
          {tab === 'projects' && (
            <ErrorBoundary scope="projects">
              <Suspense fallback={<TabLoading label={t('tabLoading.projects')} />}>
                <ProjectsView
                  key={demoResetKey}
                  projects={state.projects ?? []}
                  wipLimit={state.projectWipLimit}
                  onSaveWipLimit={(limit) => save({ ...latest.current.data!, projectWipLimit: limit }, t('proj.toastWipSaved'))}
                  courses={resolveCourses(state)}
                  exams={state.exams}
                  projectSpaces={state.projectSpaces}
                  initialSelectedId={focusProjectId}
                  onOpenNotes={(spaceId) => {
                    setFocusSpace((prev) => ({ key: `project:${spaceId}`, nonce: (prev?.nonce ?? 0) + 1 }));
                    navigate('notes');
                  }}
                  onAddToPlan={projects.addProjectToTodayPlan}
                  inventoryClient={inventoryClient}
                  readOnly={isOffline}
                  saving={saving}
                  onSaveProjects={projects.saveProjectsWithBridge}
                  onSaveProjectsAndSpaces={projects.saveProjectsAndSpaces}
                  onOpenInventory={() => navigate('inventory')}
                  onNotice={setToast}
                />
              </Suspense>
            </ErrorBoundary>
          )}
          {tab === 'settings' && (
            <LazyTab scope="settings">
            <SettingsView
              state={state}
              revision={revision}
              demo={demo}
              saving={saving}
              readOnly={isOffline}
              lastSyncedAt={lastSyncedAt}
              syncError={syncError}
              syncLabel={syncLabel}
              exportData={sync.exportData}
              logout={sync.logout}
              onEditActivities={() => setModal({ type: 'activities' })}
              showHabits={showHabits}
              onToggleShowHabits={toggleShowHabits}
              showLowStock={showLowStock}
              showNotifications={notif.showNotifications}
              onToggleShowNotifications={notif.toggleShowNotifications}
              onPushAppearance={demo ? undefined : () => void appearance.forcePushAppearance()}
              hasAppearanceBackup={appearance.hasAppearanceBackup}
              onRestoreAppearance={() => void appearance.restoreAppearanceBackup()}
              onToggleShowLowStock={toggleShowLowStock}
              reload={load}
              sync={demo ? undefined : getSyncEngine()}
              backup={
                backupInfo
                  ? { lastAt: backupInfo.lastAt, stale: shouldRemindBackup({ ...backupInfo, snoozeUntil: 0 }, now) }
                  : undefined
              }
            />
            </LazyTab>
          )}
          <footer>
            Ritim <span className="app-version">v{appVersion}</span>
          </footer>
        </div>
      </main>
      {recordNotices}
      {notif.showNotifications && notif.notifOpen && (
        <Suspense fallback={null}>
          <NotificationCenter
            notifications={visibleNotifs}
            categories={notif.notifCategories}
            onToggleCategory={notif.toggleCategory}
            onAction={handleNotificationAction}
            onDismiss={(id) => dismissNotifs([id])}
            onDismissAll={() => dismissNotifs(visibleNotifs.map((n) => n.id))}
            onHideSection={() => {
              notif.toggleShowNotifications(false);
              setToast(t('notif.hiddenToast'));
            }}
            onClose={() => notif.setNotifOpen(false)}
          />
        </Suspense>
      )}
      {quickCapture}
      <CommandPalette
        open={quickOverlay?.type === 'palette'}
        navItems={NAV_ITEMS}
        notes={quick.paletteNotes}
        loadingNotes={quick.paletteLoading}
        notesError={quick.paletteError}
        onClose={() => setQuickOverlay(null)}
        onNavigate={(nextTab) => {
          setQuickOverlay(null);
          navigate(nextTab);
        }}
        onQuickCapture={(mode) => setQuickOverlay({ type: 'capture', mode })}
        onSelectNote={openNoteFromPalette}
        onOpenInventory={() => openInventoryFromPalette(false)}
        onAddInventoryItem={() => openInventoryFromPalette(true)}
        onAddEntry={() => openEntry()}
        addEntryDisabled={isOffline}
        onStartFocus={() => {
          setQuickOverlay(null);
          navigate('focus');
          setFocusStart((n) => n + 1);
        }}
      />
      {trackerModal}
    </div>
  );
}
