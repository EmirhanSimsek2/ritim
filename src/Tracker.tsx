import { activeCourses, activeTerm, resolveCourses, skipCourseSlotsForWeek } from './lib/academics';
import { course, decimal, localizedDuration, localizedSubject } from './lib/display';
import Empty from './components/Empty';
import FocusView from './components/FocusView';
import { LEARNING_KEYS } from './lib/study';
import { Field } from './components/FormFields';
import EntryForm from './components/EntryForm';
import DayForm from './components/DayForm';
import ReadingForm from './components/ReadingForm';
import GoalsForm from './components/GoalsForm';
import { goalsAt, goalsForWeek, goalsFromForm, readingGoalStatus, scheduleGoals } from './lib/goals';
import OfflineBanner from './components/OfflineBanner';
import {
  backupAgeDays,
  markBackup,
  readBackupInfo,
  shouldRemindBackup,
  snoozeBackup,
  type BackupInfo,
} from './lib/backup-reminder';
import ErrorBoundary from './components/ErrorBoundary';
import TabLoading from './components/TabLoading';
import QuickCapture from './components/QuickCapture';
import CommandPalette from './components/CommandPalette';
import {
  readShowHabits,
  readShowLowStock,
  readShowNotifications,
  writeShowHabits,
  writeShowLowStock,
  writeShowNotifications,
} from './lib/nav-prefs';
import {
  buildNotifications,
  dismissNotifications,
  readCategoryPrefs,
  readDismissed,
  visibleNotifications,
  writeCategoryPrefs,
  type CategoryPrefs,
  type NotificationAction,
} from './lib/notifications';
import { lowStockItems } from './lib/inventory';
import { addMilestoneCompletion, matchingGoalsForProject } from './lib/milestone-goals';
import {
  backupLocalAppearance,
  clearAppearanceBackup,
  decideAppearanceSync,
  readAppearanceBackup,
  readAppearanceMarker,
  readLocalAppearance,
  sameAppearance,
  writeAppearanceMarker,
  writeLocalAppearance,
  type AppearanceValues,
} from './lib/appearance-sync';
import './notifications.css';
import {
  createApiNotesClient,
  createEmptyNote,
  createMemoryNotesClient,
} from './lib/notes-api';
import { createMemoryInventoryClient } from './lib/inventory-api';
import { createOfflineInventoryClient } from './lib/inventory-offline';
import { attachMediaToNote } from './lib/voice';
import { deleteMedia, uploadMedia } from './lib/media';
import { getSyncEngine } from './lib/sync';
import { countPendingOutbox, deleteLocalDb, unsealLocalDb } from './lib/local-db';
import {
  clearStateCache,
  isBrowserOnline,
  isReadOnlyOfflineTab,
  readStateCache,
  type CachedTrackerState,
  writeStateCache,
} from './lib/state-cache';
import {
  clearPendingQuickCapture,
  closeCaptureOverlay,
  hasQuickCaptureParam,
  matchGlobalShortcut,
  nextOverlayOnPaletteShortcut,
  parseQuickCaptureParam,
  resolveQuickCaptureIntent,
  stripQuickCaptureParam,
  type QuickCaptureMode,
} from './lib/quick-capture';
import { buildQuickTextNote, type Note } from './lib/notes';
import { buildMailPlanBlock, isMailSyncSilent } from './lib/mail-actions';
import type { MailSuggestion } from './lib/mail-suggestions';
import { resolveMailSuggestionRemote } from './lib/mail-suggestions-api';
import { sortExams } from './lib/exams';
import { clearReadingDay } from './lib/reading';
import { version as appVersion } from '../package.json';
import { demoState } from './lib/demo';
import { INTL_LOCALES, useLocale, useLocalizeText, useT, type MessageKey } from './i18n/index.ts';
import { recordPlanSession, startPlanTimer } from './lib/plan-actions';
import LearningsCard, { WeekLearningsCard } from './components/LearningsCard';
import LearningReviewCard from './components/LearningReviewCard';
import LowStockCard from './components/LowStockCard';
import ActiveProjectsCard from './components/ActiveProjectsCard';
import SleepFocusCard from './components/SleepFocusCard';
import { updateLearnings, type LearningAction } from './lib/learnings';
import type { ProjectSpaceAction } from './lib/project-spaces';
import { blocksSchema, type TimeBlock } from './lib/timeline';
import {
  buildProjectPlanBlock,
  createProject,
  markProjectStepDone,
  projectsSchema,
  staleActiveDays,
  upcomingExamsWithin,
  upsertProject,
  type Project,
} from './lib/projects';

import { getPatch } from './lib/patch';
import { fetchJson } from './lib/api';
import { isTransientFailure, keepShownDataSilently, syncStatusKey } from './lib/load-status';
import { collectBackupNotes, collectBackupInventory } from './lib/export-backup';

import {
  Fragment,
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  Boxes,
  FolderKanban,
  LayoutDashboard,
  Timer,
  ChartNoAxesCombined,
  BookOpen,
  Target,
  Plus,
  ChevronLeft,
  ChevronRight,
  ArrowUpRight,
  ArrowRight,
  Play,
  X,
  Moon,
  Sun,
  Smile,
  BookOpenText,
  Clock3,
  Check,
  Pencil,
  Trash2,
  RefreshCw,
  CalendarDays,
  Activity,
  CircleHelp,
  CloudCheck,
  LoaderCircle,
  Sprout,
  CalendarRange,
  Settings,
  Menu,
  CloudAlert,
  CloudOff,
  Mail,
  Bell,
  NotebookPen,
} from 'lucide-react';
import {
  blankDay,
  dateSchema,
  elapsed,
  entrySchema,
  daySchema,
  examSchema,
  formatDate,
  getSleepHours,
  getSleepError,
  shiftDate,
  summarise,
  today,
  weekStart,
  type TrackerState,
  type ProjectSpace,
  type Entry,
  type Day,
  type Exam,
} from './lib/model';

type Modal =
  | { type: 'entry'; entry?: Entry; fromTimer?: boolean; timerId?: string }
  | { type: 'day' }
  | { type: 'reading' }
  | { type: 'goals' }
  | { type: 'exam'; exam?: Exam; draft?: Partial<Exam>; fromMailId?: string }
  | { type: 'activities' }
  | { type: 'navigation' }
  | null;
type QuickOverlay =
  | { type: 'capture'; mode: QuickCaptureMode }
  | { type: 'palette' }
  | null;
// `label` Türkçe kaynak metindir; görünen etiket `key` ile seçili dile çevrilir (bkz. NAV_ITEMS bileşende).
const NAV_DEFS: {
  id: string;
  label: string;
  key: MessageKey;
  icon: typeof LayoutDashboard;
  group: 'daily' | 'workshop' | 'system';
}[] = [
  { id: 'today', label: 'Günüm', key: 'nav.today', icon: LayoutDashboard, group: 'daily' },
  { id: 'planner', label: 'Gün planı', key: 'nav.planner', icon: CalendarRange, group: 'daily' },
  { id: 'focus', label: 'Odaklan', key: 'nav.focus', icon: Timer, group: 'daily' },
  { id: 'habits', label: 'Alışkanlıklar', key: 'nav.habits', icon: Sprout, group: 'daily' },
  { id: 'review', label: 'Haftalık bakış', key: 'nav.review', icon: ChartNoAxesCombined, group: 'daily' },
  { id: 'courses', label: 'Dersler & takvim', key: 'nav.courses', icon: BookOpen, group: 'daily' },
  { id: 'goals', label: 'Hedeflerim', key: 'nav.goals', icon: Target, group: 'daily' },
  { id: 'notes', label: 'Notlar & Fikirler', key: 'nav.notes', icon: NotebookPen, group: 'workshop' },
  { id: 'inventory', label: 'Envanter', key: 'nav.inventory', icon: Boxes, group: 'workshop' },
  { id: 'projects', label: 'Projeler', key: 'nav.projects', icon: FolderKanban, group: 'workshop' },
  { id: 'settings', label: 'Hesap ve ayarlar', key: 'nav.settings', icon: Settings, group: 'system' },
];
const HEAD_KEYS: Record<string, MessageKey> = {
  planner: 'head.planner',
  focus: 'head.focus',
  habits: 'head.habits',
  review: 'head.review',
  courses: 'head.courses',
  goals: 'head.goals',
  notes: 'head.notes',
  settings: 'head.settings',
};
type StateResponse = { data: TrackerState; revision: number; error?: string };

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
const HabitWeekOverview = lazy(() => import('./Habits').then((m) => ({ default: m.HabitWeekOverview })));
const PlanWeekResults = lazy(() => import('./components/PlanResults'));
const CoursesView = lazy(() => import('./components/CoursesView'));
const CoursePhotosSection = lazy(() => import('./components/CoursePhotosSection'));
const MailSuggestionsCard = lazy(() => import('./components/MailSuggestionsCard'));
const GoalsView = lazy(() => import('./components/GoalsView'));
const SettingsView = lazy(() => import('./components/SettingsView'));
const NotificationCenter = lazy(() => import('./components/NotificationCenter'));

/** Tembel sekme: yüklenirken palet uyumlu gösterge, çalışma hatasında yalnızca o bölümün hata ekranı. */
function LazyTab({ scope, children }: { scope: string; children: ReactNode }) {
  return (
    <ErrorBoundary scope={scope}>
      <Suspense fallback={<TabLoading />}>{children}</Suspense>
    </ErrorBoundary>
  );
}
// Gezinme çubuğunda ikincil sayılan, mobilde "Diğer" altına giren sekmeler.
const SECONDARY_TABS = ['habits', 'review', 'courses', 'notes', 'inventory', 'projects', 'settings'];

const numberOrNull = (s: string) => (s === '' ? null : Number(s));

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
  const { locale } = useLocale();
  const intl = INTL_LOCALES[locale];
  // Süre ve faaliyet adları seçili dile göre (model.ts'deki duration() Türkçe sabit birim üretir).
  const dur = (seconds: number) => localizedDuration(seconds, t);
  // `load` kararlı kalmalı (dil değişince yeniden yükleme tetiklenmesin); güncel t ref'ten okunur.
  const tRef = useRef(t);
  tRef.current = t;
  const [showHabits, setShowHabits] = useState(readShowHabits);
  const [showLowStock, setShowLowStock] = useState(readShowLowStock);
  // v3.1 Paket 2: Bildirim Merkezi (varsayılan açık). Kapalıyken zil ve Günüm uyarı bantları görünmez.
  const [showNotifications, setShowNotifications] = useState(readShowNotifications);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifCategories, setNotifCategories] = useState<CategoryPrefs>(() => readCategoryPrefs());
  const [notifDismissed, setNotifDismissed] = useState(() => readDismissed(today()));
  const [syncFailedCount, setSyncFailedCount] = useState(0);
  // v3.1 Paket 6: görünüm senkronu — açılışta bir kez karar, sonra yerel değişiklikler hesaba yazılır.
  const appearanceSync = useRef<{ started: boolean; baseline: AppearanceValues | null; pushing: boolean }>({
    started: false,
    baseline: null,
    pushing: false,
  });
  const [hasAppearanceBackup, setHasAppearanceBackup] = useState(() => readAppearanceBackup() !== null);
  const [lowStockCount, setLowStockCount] = useState(0);
  // v3.1 Paket 3: tamamlanan proje → eşleşen çıktı hedefine sayılsın mı? (onaylı köprü kuyruğu)
  const [milestoneBridge, setMilestoneBridge] = useState<
    { projectId: string; projectName: string; goalId: string; goalTitle: string }[]
  >([]);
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
  const [data, setData] = useState<TrackerState | null>(null),
    [revision, setRevision] = useState(0),
    [loading, setLoading] = useState(true),
    [saving, setSaving] = useState(false),
    [error, setError] = useState(''),
    [toast, setToast] = useState(''),
    [syncError, setSyncError] = useState('');
  const allCourses = resolveCourses(data);
  const subj = (e: { kind: string; subject: string }) => localizedSubject(e, t, allCourses);
  const [browserOnline, setBrowserOnline] = useState(isBrowserOnline),
    [fromCache, setFromCache] = useState(false),
    [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null),
    [checkingConnection, setCheckingConnection] = useState(false);
  const isOffline = !demo && (!browserOnline || fromCache);
  // §11.4: son yedek bu cihazda tutulur; önizlemede hatırlatıcı yok (örnek veriler).
  const [backupInfo, setBackupInfo] = useState<BackupInfo | null>(() => (demo ? null : readBackupInfo()));
  const [deletedEntries, setDeletedEntries] = useState<
    { entry: Entry; index: number }[]
  >([]);
  const [tab, setTab] = useState(() => {
      const section = new URLSearchParams(location.search).get('bolum');
      if (section === 'gun-plani') return 'planner';
      if (section === 'aliskanliklar') return 'habits';
      if (section === 'dersler') return 'courses';
      if (section === 'hedefler') return 'goals';
      if (section === 'notlar') return 'notes';
      if (section === 'envanter') return 'inventory';
      if (section === 'projeler') return 'projects';
      return 'today';
    }),
    [demoResetKey, setDemoResetKey] = useState(0),
    [date, setDate] = useState(today),
    [week, setWeek] = useState(() => weekStart(today())),
    [modal, setModal] = useState<Modal>(() =>
      demo && new URLSearchParams(location.search).get('duzenle') === '1'
        ? { type: 'goals' }
        : null,
    ),
    [now, setNow] = useState(Date.now());
  const [timerKind, setTimerKind] = useState<'study' | 'activity'>('study'),
    [timerSubject, setTimerSubject] = useState('de'),
    [timerMode, setTimerMode] = useState<'free' | 'pomo'>('free');
  const [habitEditing, setHabitEditing] = useState(false);
  const notesClient = useMemo(
    () => (demo ? createMemoryNotesClient() : createApiNotesClient()),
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
  const quickConsumedRef = useRef(false);
  const [notesRefreshKey, setNotesRefreshKey] = useState(0);
  const [focusNote, setFocusNote] = useState<{
    id: string;
    archived: boolean;
    nonce: number;
  } | null>(null);
  // Projeler › "Notları aç": Notlar sekmesi bu alana süzülerek açılır.
  const [focusSpace, setFocusSpace] = useState<{ key: string; nonce: number } | null>(null);
  // Günüm › Odak projeleri: seçilen proje Projeler sekmesinde doğrudan açılır.
  const [focusProjectId, setFocusProjectId] = useState<string | null>(null);
  const [paletteNotes, setPaletteNotes] = useState<Note[]>([]);
  const [paletteLoading, setPaletteLoading] = useState(false);
  const [paletteError, setPaletteError] = useState('');
  const [mailSuggestions, setMailSuggestions] = useState<MailSuggestion[]>([]);
  // Günüm bandı yalnızca acil önerilerde görünür; sayı da yalnızca acilleri gösterir (toplamı değil).
  const urgentMailCount = mailSuggestions.filter((s) => s.urgency === 'high').length;
  const [mailBusyId, setMailBusyId] = useState<string | null>(null);
  // v3.1 Paket 4: son 14 günde çözülen öneriler (geri al) ve "mail aktarımı 2+ gündür sessiz" uyarısı.
  const [mailResolved, setMailResolved] = useState<MailSuggestion[]>([]);
  const [mailSilent, setMailSilent] = useState(false);
  const loadMailSuggestions = useCallback(async () => {
    if (demo || !isBrowserOnline()) return;
    try {
      const { response, data } = await fetchJson<{
        suggestions?: MailSuggestion[];
        recentResolved?: MailSuggestion[];
      }>('/api/mail-suggestions?includeResolved=1', { method: 'GET' }, '');
      if (response.ok && Array.isArray(data.suggestions)) {
        setMailSuggestions(data.suggestions);
        setMailResolved(Array.isArray(data.recentResolved) ? data.recentResolved : []);
      }
    } catch {
      // Ağ hatası ana akışı bloklamaz
    }
  }, [demo]);
  useEffect(() => {
    if (demo || isOffline) return;
    void loadMailSuggestions();
  }, [demo, isOffline, loadMailSuggestions]);
  // v3.1 Paket 4: etkin mail-ingest anahtarı 48 saattir hiç istek almadıysa Bildirim Merkezi uyarır.
  useEffect(() => {
    if (demo || isOffline || !showNotifications) return;
    let alive = true;
    void fetchJson<{ devices?: { scopes?: string[]; createdAt: number; lastUsedAt: number | null }[] }>(
      '/api/devices',
      { method: 'GET' },
      '',
    )
      .then(({ response, data }) => {
        if (!alive || !response.ok || !Array.isArray(data.devices)) return;
        const mailKeys = data.devices.filter((d) => d.scopes?.includes('mail-ingest'));
        setMailSilent(mailKeys.length > 0 && mailKeys.every((d) => isMailSyncSilent(d.lastUsedAt, d.createdAt)));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [demo, isOffline, showNotifications]);
  // §7.3: Oturum açıkken outbox senkronizasyonu (açılış, online olayı, 30 sn). Önizlemede ağ yok.
  useEffect(() => {
    if (demo) return;
    unsealLocalDb(); // Aynı sekmede çıkış → yeniden giriş: yerel veritabanı yeniden yazılabilir.
    const engine = getSyncEngine();
    engine.start();
    return () => engine.stop();
  }, [demo]);
  // v3.1 Paket 2: Bildirim Merkezi için kalıcı hatalı kuyruk işi sayısı (Ayarlar › Senkron ile aynı kaynak).
  useEffect(() => {
    if (demo) return;
    const engine = getSyncEngine();
    let alive = true;
    void engine.failures().then(
      (list) => alive && setSyncFailedCount(list.length),
      () => undefined,
    );
    const unsubscribe = engine.subscribe((status) => alive && setSyncFailedCount(status.failed));
    return () => {
      alive = false;
      unsubscribe();
    };
  }, [demo]);
  // v3.1 Paket 6: görünüm tercihlerini hesaba yazar (sessiz kayıt; meşgulse sonraki denemede tekrar).
  async function pushAppearance(values: AppearanceValues) {
    const current = latest.current.data;
    if (!current || demo || appearanceSync.current.pushing) return false;
    appearanceSync.current.pushing = true;
    try {
      const updatedAt = Date.now();
      const ok = await save({ ...current, appearance: { values, updatedAt } }, '');
      if (ok) {
        writeAppearanceMarker(updatedAt);
        appearanceSync.current.baseline = values;
      }
      return ok;
    } finally {
      appearanceSync.current.pushing = false;
    }
  }
  // Açılışta bir kez: hesaptaki kopya bu cihazın son eşitlemesinden yeniyse uygula (yerel yedek alınır ve sayfa
  // bir kez yenilenir; tema/dil/kart tercihleri ilk boyamada okunduğu için), yerelde değişiklik varsa hesaba yaz.
  useEffect(() => {
    // Çevrimdışı önbellekten açılışta karar verilmez: hesaptaki kopya eski olabilir.
    if (demo || !data || isOffline || appearanceSync.current.started) return;
    appearanceSync.current.started = true;
    const local = readLocalAppearance();
    const decision = decideAppearanceSync(data.appearance, local, readAppearanceMarker());
    appearanceSync.current.baseline = local;
    if (decision.kind === 'apply') {
      backupLocalAppearance(local, Date.now());
      writeLocalAppearance(decision.values);
      writeAppearanceMarker(decision.updatedAt);
      appearanceSync.current.baseline = decision.values;
      setHasAppearanceBackup(readAppearanceBackup() !== null);
      // Sonsuz yenileme olmasın: aynı uzak sürüm için oturumda en çok bir kez.
      let reloaded = false;
      try {
        reloaded = sessionStorage.getItem('ritim-appearance-reload') === String(decision.updatedAt);
        sessionStorage.setItem('ritim-appearance-reload', String(decision.updatedAt));
      } catch {}
      if (!reloaded) location.reload();
    } else if (decision.kind === 'mark') {
      writeAppearanceMarker(decision.updatedAt);
    } else if (decision.kind === 'push') {
      void pushAppearance(decision.values);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, demo, isOffline]);
  // Yerel görünüm değişiklikleri (tema, Tema Stüdyosu, dil, kart anahtarları, Gmail hesabı) 15 sn'de bir kontrol edilir.
  useEffect(() => {
    if (demo) return;
    const id = setInterval(() => {
      const sync = appearanceSync.current;
      if (!sync.started || sync.pushing || !isBrowserOnline()) return;
      const local = readLocalAppearance();
      if (sync.baseline && sameAppearance(local, sync.baseline)) return;
      // Başka cihaz bu oturum sırasında daha yeni bir görünüm yazdıysa ezme: sonraki açılışta o uygulanır.
      const remote = latest.current.data?.appearance;
      if (remote && remote.updatedAt > readAppearanceMarker()) return;
      void pushAppearance(local);
    }, 15_000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [demo]);
  // v3.1 Paket 2: azalan parça sayısı (LowStockCard ile aynı yol: yerel önbellek, önizlemede bellek-içi liste).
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
  // §4.3 & §7.4: ?hizli= parametresi ve bekleyen kısayol yalnızca veriler yüklenip
  // yakalama arayüzü hazır olduğunda temizlenir; oturum düşerse giriş sonrasında korunur.
  useEffect(() => {
    if (!data || quickConsumedRef.current) return;
    quickConsumedRef.current = true;
    if (hasQuickCaptureParam(location.search)) {
      history.replaceState(
        null,
        '',
        stripQuickCaptureParam(location.pathname, location.search, location.hash),
      );
    }
    if (!demo) {
      clearPendingQuickCapture();
      onQuickCaptureConsumed?.();
    }
  }, [data, demo, onQuickCaptureConsumed]);
  useEffect(() => {
    history.replaceState(
      null,
      '',
      location.pathname + location.search,
    );
  }, [tab]);
  const busy = useRef(false),
    editing = useRef(false),
    loadingInFlight = useRef(false),
    loadAbort = useRef<AbortController | null>(null),
    inFlightSeq = useRef(0),
    stateSeq = useRef(0),
    latest = useRef({ data, revision });
  latest.current = { data, revision };
  editing.current = !!modal || habitEditing || !!quickOverlay;
  const closeModal = useCallback(() => {
    setModal(null);
    setError('');
  }, []);
  const cancelInFlightLoad = useCallback(() => {
    inFlightSeq.current++;
    loadingInFlight.current = false;
    const controller = loadAbort.current;
    loadAbort.current = null;
    controller?.abort();
  }, []);
  const load = useCallback(
    async (silent = false, force = false, restart = false) => {
      if (demo) {
        setData(
          (current) =>
            current ??
            demoState(
              new URLSearchParams(location.search).get('bolum') === 'gun-plani',
              new URLSearchParams(location.search).get('bolum') === 'hedefler',
            ),
        );
        setLoading(false);
        return true;
      }
      if (!isBrowserOnline() && !restart && latest.current.data) return false;
      if (
        (busy.current && !force) ||
        (silent && editing.current && !force) ||
        (loadingInFlight.current && !force && !restart)
      )
        return false;
      if (loadingInFlight.current) cancelInFlightLoad();
      loadingInFlight.current = true;
      const controller = new AbortController();
      loadAbort.current = controller;
      const loadId = ++inFlightSeq.current,
        seq = ++stateSeq.current;
      if (!silent) setLoading(true);
      setCheckingConnection(true);
      let httpStatus: number | undefined;
      // Yerel önbellekteki son durumu salt-okunur olarak gösterir (çevrimdışı ya da sunucuya ulaşılamıyor).
      const showCached = (cached: CachedTrackerState) => {
        setData(cached.data);
        setRevision(cached.revision);
        latest.current = { data: cached.data, revision: cached.revision };
        setLastSyncedAt(cached.syncedAt);
        setFromCache(true);
        setError('');
        setSyncError('');
      };
      try {
        if (!isBrowserOnline() && !restart) {
          if (latest.current.data) return false;
          const cached = await readStateCache();
          if (seq !== stateSeq.current) return false;
          if (cached) {
            showCached(cached);
            return true;
          }
          setSyncError(tRef.current('sync.offline'));
          setError(tRef.current('shell.offlineNoCache'));
          return false;
        }
        const { response: r, data: p } = await fetchJson<StateResponse>(
          '/api/state',
          { cache: 'no-store', signal: controller.signal },
          tRef.current('shell.recordsLoadFail'),
          15000,
        );
        httpStatus = r.status;
        if (r.status === 401) {
          void clearStateCache();
          window.dispatchEvent(new Event('ritim-session-expired'));
        }
        if (!r.ok) throw Error(p.error);
        if (!p.data || !Number.isSafeInteger(p.revision))
          throw Error(tRef.current('shell.invalidResponse'));
        if (
          seq !== stateSeq.current ||
          (!force && (busy.current || (silent && editing.current)))
        )
          return false;
        const syncedAt = Date.now();
        setData(p.data);
        setRevision(p.revision);
        latest.current = { data: p.data, revision: p.revision };
        setLastSyncedAt(syncedAt);
        setFromCache(false);
        setBrowserOnline(true);
        setError('');
        setSyncError('');
        void writeStateCache(p.data, p.revision, syncedAt);
        return true;
      } catch (e) {
        const message =
          e instanceof Error ? e.message : tRef.current('shell.recordsLoadFail');
        if (seq === stateSeq.current) {
          const failure = { online: isBrowserOnline(), httpStatus };
          const offlineOrTransient = isTransientFailure(failure);
          if (offlineOrTransient && !latest.current.data) {
            const cached = await readStateCache();
            if (seq !== stateSeq.current) return false;
            if (cached) {
              showCached(cached);
              return true;
            }
          }
          if (
            offlineOrTransient &&
            latest.current.data &&
            keepShownDataSilently(failure)
          ) {
            setFromCache(true);
            setSyncError('');
            setError('');
            return false;
          }
          setSyncError(message);
          if (force || !(silent && editing.current)) setError(message);
        }
        return false;
      } finally {
        if (loadId === inFlightSeq.current) {
          loadingInFlight.current = false;
          loadAbort.current = null;
          setLoading(false);
          setCheckingConnection(false);
        }
      }
    },
    [demo, cancelInFlightLoad],
  );
  useEffect(() => {
    load();
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    const poll = setInterval(() => {
      if (document.visibilityState === 'visible') load(true);
    }, 30000);
    const visible = () => {
      if (document.visibilityState === 'visible') load(true);
    };
    document.addEventListener('visibilitychange', visible);
    const onOffline = () => {
      if (demo) return;
      setBrowserOnline(false);
      setError('');
    };
    const onOnline = () => {
      if (demo) return;
      setBrowserOnline(true);
      void load(true);
    };
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      clearInterval(timer);
      clearInterval(poll);
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
      cancelInFlightLoad();
    };
  }, [demo, load, cancelInFlightLoad]);
  useEffect(() => {
    if (!toast) return;
    const timeoutId = setTimeout(() => setToast(''), 4000);
    return () => clearTimeout(timeoutId);
  }, [toast]);
  useEffect(() => {
    if (quickOverlay?.type !== 'palette') return;
    const controller = new AbortController();
    setPaletteLoading(true);
    setPaletteError('');
    notesClient
      .list(controller.signal)
      .then((loaded) => {
        if (!controller.signal.aborted) setPaletteNotes(loaded);
      })
      .catch((cause) => {
        if (!controller.signal.aborted) {
          setPaletteError(
            cause instanceof Error ? cause.message : tRef.current('quick.notesLoadFailed'),
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setPaletteLoading(false);
      });
    return () => controller.abort();
  }, [quickOverlay, notesClient]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const shortcut = matchGlobalShortcut(event);
      if (!shortcut || busy.current) return;
      if (shortcut === 'command-palette') {
        event.preventDefault();
        if (modal) return;
        setQuickOverlay((current) => nextOverlayOnPaletteShortcut(current, false));
        return;
      }
      if (shortcut === 'quick-note') {
        if (modal) return;
        event.preventDefault();
        setQuickOverlay({ type: 'capture', mode: 'note' });
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [modal]);
  useEffect(() => {
    if (!modal) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    const items = () =>
      Array.from(
        dialog?.querySelectorAll<HTMLElement>(
          'button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),summary',
        ) ?? [],
      ).filter((el) => el.getClientRects().length > 0);
    items()[0]?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy.current) {
        closeModal();
        return;
      }
      if (e.key === 'Tab') {
        const list = items(),
          first = list[0],
          last = list[list.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener('keydown', key);
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener('keydown', key);
      previousFocus?.focus();
    };
  }, [modal, closeModal]);
  async function save(next: TrackerState, message = t('save.default')) {
    if (demo) {
      const nextRevision = latest.current.revision + 1;
      setData(next);
      setRevision(nextRevision);
      latest.current = { data: next, revision: nextRevision };
      setError('');
      setToast(t('demo.prefix', { message }));
      return true;
    }
    if (busy.current) return false;
    busy.current = true;
    stateSeq.current++;
    cancelInFlightLoad();
    setSaving(true);
    setError('');
    try {
      const { response: r, data: p } = await fetchJson<{ revision: number }>('/api/state', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          patch: getPatch(latest.current.data!, next),
          revision: latest.current.revision,
        }),
      }, t('trk.saveFailed'));
      if (r.status === 401) {
        void clearStateCache();
        window.dispatchEvent(new Event('ritim-session-expired'));
      }
      if (r.status === 409) {
        const refreshed = await load(true, true);
        if (refreshed) {
          setError(
            `${p.error || t('trk.conflictDefault')} ${t('trk.conflictSuffix')}`,
          );
        }
        return false;
      }
      if (!r.ok) throw Error(p.error);
      if (!Number.isSafeInteger(p.revision))
        throw Error(t('trk.saveUnverified'));
      setData(next);
      setRevision(p.revision);
      latest.current = { data: next, revision: p.revision };
      const syncedAt = Date.now();
      setLastSyncedAt(syncedAt);
      void writeStateCache(next, p.revision, syncedAt);
      setSyncError('');
      setToast(message);
      return true;
    } catch (e) {
      const message = e instanceof Error ? e.message : t('trk.saveFailed');
      setError(message);
      setSyncError(message);
      return false;
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }
  function navigate(next: string) {
    if (next !== 'projects') setFocusProjectId(null);
    setTab(next);
    closeModal();
    window.scrollTo({ top: 0 });
  }
  function changeDate(next: string) {
    if (!dateSchema.safeParse(next).success) return;
    setDate(next);
    setWeek(weekStart(next));
  }
  async function logout() {
    if (demo) {
      location.assign('/');
      return;
    }
    if ((await countPendingOutbox()) > 0) {
      if (!confirm(t('trk.logoutConfirm'))) {
        return;
      }
    }
    try {
      // Çıkışta bu cihazdaki Web Push aboneliğini sunucudan ve tarayıcıdan temizle.
      if ('serviceWorker' in navigator && 'PushManager' in window) {
        try {
          const reg = await navigator.serviceWorker.getRegistration();
          const sub = await reg?.pushManager?.getSubscription();
          if (sub) {
            const endpoint = sub.endpoint;
            await sub.unsubscribe().catch(() => {});
            await fetch('/api/push/unsubscribe', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ endpoint }),
            }).catch(() => {});
          }
        } catch {
          // Abonelik iptali çıkışı engellememeli
        }
      }
      const r = await fetch('/api/logout', { method: 'POST' });
      if (!r.ok) throw Error();
      getSyncEngine().stop();
      clearPendingQuickCapture();
      await deleteLocalDb();
      window.dispatchEvent(new Event('ritim-session-expired'));
    } catch {
      setError(t('trk.logoutFailed'));
    }
  }
  async function exportData() {
    if (!data) return;
    // Önizlemede ağ çağrısı yok; notlar canlı hesaptan, sahneleriyle birlikte eklenir (§3.1).
    let notes: Awaited<ReturnType<typeof collectBackupNotes>> = [];
    let inventory: Awaited<ReturnType<typeof collectBackupInventory>> = [];
    if (!demo) {
      try {
        notes = await collectBackupNotes();
        inventory = await collectBackupInventory();
      } catch {
        setError(t('trk.exportExtrasFailed'));
        return;
      }
    }
    const url = URL.createObjectURL(
      new Blob(
        [
          JSON.stringify(
            { exportedAt: new Date().toISOString(), revision, data, notes, inventory },
            null,
            2,
          ),
        ],
        { type: 'application/json' },
      ),
    );
    const a = document.createElement('a');
    a.href = url;
    a.download = `ritim-yedek-${today()}.json`;
    a.click();
    if (!demo) setBackupInfo(markBackup());
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  if (loading && !data)
    return (
      <main className="load-screen">
        <span className="brand-mark">p.</span>
        <h1>PID</h1>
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
    isFutureDay = date > today(),
    daily = summarise(state, date, date),
    weekEnd = shiftDate(week, 6),
    report = summarise(state, week, weekEnd),
    previous = summarise(state, shiftDate(week, -7), shiftDate(week, -1));
  const syncLabel = t(syncStatusKey({ demo, isOffline, browserOnline, saving, syncError }));
  const timer = state.timer,
    elapsedMs = elapsed(timer, now),
    timerReady = !!timer && timer.mode === 'pomo' && elapsedMs >= 1500000;
  const exams = sortExams(state.exams, allCourses, activeTerm(state).weekOneStart);
  const upcoming = exams.filter(
    (e) => !e.start || (e.end || e.start) >= today(),
  );
  const weekGoals = goalsForWeek(state, week);
  // v3.1 Paket 2: Bildirim Merkezi listesi (saf; her çizimde ucuz).
  const currentDay = today();
  const backupDue = !!backupInfo && !isOffline && shouldRemindBackup(backupInfo, now);
  const notifications = buildNotifications({
    mailSuggestions,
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
    sync: { failed: syncFailedCount, error: !isOffline && !!syncError },
    staleProjects: (state.projects ?? []).flatMap((project) => {
      const days = staleActiveDays(project, now);
      return days === null ? [] : [{ id: project.id, name: project.name, days }];
    }),
    lowStockCount,
    mailSilent,
  });
  const visibleNotifs = showNotifications
    ? visibleNotifications(notifications, notifDismissed, notifCategories, currentDay)
    : [];
  const urgentNotifs = visibleNotifs.some((n) => n.level === 'urgent');
  function handleNotificationAction(action: NotificationAction) {
    setNotifOpen(false);
    if (action.kind === 'navigate') navigate(action.tab);
    else if (action.kind === 'reading') {
      changeDate(currentDay);
      navigate('today');
      if (!isOffline) setModal({ type: 'reading' });
    } else if (action.kind === 'backup') void exportData();
    else if (action.kind === 'snoozeBackup')
      setBackupInfo((info) => (info ? { ...info, snoozeUntil: snoozeBackup() } : info));
  }
  function dismissNotifs(ids: string[]) {
    setNotifDismissed((current) => dismissNotifications(ids, currentDay, current));
  }
  async function saveProjectsWithBridge(next: Project[], message: string) {
    return saveProjectStateWithBridge({ projects: next }, message);
  }
  // Proje + not alanı birlikte (oluştur & bağla): tek atomik save, kilometre taşı köprüsü korunur.
  async function saveProjectsAndSpaces(projects: Project[], projectSpaces: ProjectSpace[], message: string) {
    return saveProjectStateWithBridge({ projects, projectSpaces }, message);
  }
  async function saveProjectStateWithBridge(
    patch: { projects: Project[]; projectSpaces?: ProjectSpace[] },
    message: string,
  ) {
    const next = patch.projects;
    const before = latest.current.data!.projects ?? [];
    const ok = await save({ ...latest.current.data!, ...patch }, message);
    if (ok) {
      const goals = latest.current.data?.milestoneGoals;
      const queue = next
        .filter((p) => p.status === 'done' && before.find((old) => old.id === p.id)?.status !== 'done')
        .flatMap((p) =>
          matchingGoalsForProject(goals, p).map((g) => ({
            projectId: p.id,
            projectName: p.name,
            goalId: g.id,
            goalTitle: g.title,
          })),
        );
      if (queue.length) setMilestoneBridge(queue);
    }
    return ok;
  }
  async function acceptMilestoneBridge() {
    const item = milestoneBridge[0];
    if (!item) return;
    const current = latest.current.data!;
    const goals = addMilestoneCompletion(current.milestoneGoals ?? [], item.goalId, {
      id: crypto.randomUUID(),
      date: today(),
      note: item.projectName.slice(0, 80),
      projectId: item.projectId,
    });
    const ok = await save({ ...current, milestoneGoals: goals }, t('milestone.bridgeToast', { goal: item.goalTitle }));
    if (ok) setMilestoneBridge((queue) => queue.slice(1));
  }
  async function forcePushAppearance() {
    const ok = await pushAppearance(readLocalAppearance());
    setToast(ok ? t('appearance.toastPushed') : t('appearance.toastFailed'));
  }
  async function restoreAppearanceBackup() {
    const backup = readAppearanceBackup();
    if (!backup) return;
    writeLocalAppearance(backup.values);
    clearAppearanceBackup();
    setHasAppearanceBackup(false);
    if (await pushAppearance(backup.values)) location.reload();
    else setToast(t('appearance.toastFailed'));
  }
  function toggleShowNotifications(show: boolean) {
    writeShowNotifications(show);
    setShowNotifications(show);
    if (!show) setNotifOpen(false);
  }
  function openEntry(entry?: Entry, fromTimer = false, timerId?: string) {
    if (isOffline) return;
    setQuickOverlay(null);
    setModal({ type: 'entry', entry, fromTimer, timerId });
  }
  // Önizlemede (demo) bildirimin başına "Önizleme · " eklenir.
  const quickToast = (message: string) => (demo ? t('demo.prefix', { message }) : message);
  // Kıvılcım bir alana kaydedildiyse bildirim alan adını söyler; yoksa gelen kutusu metni kalır.
  function quickSpaceToast(note: Note, spaceKey: MessageKey, inboxKey: MessageKey) {
    // notes/filter burada statik içe aktarılmaz (§0.8: Tracker src/notes/ modüllerini ana pakete çekmez).
    const current = latest.current.data;
    const space = note.space;
    const name =
      current && space
        ? space.type === 'project'
          ? current.projectSpaces?.find((item) => item.id === space.id)?.name
          : resolveCourses(current).find((course) => course.id === space.id)?.name
        : undefined;
    return name ? t(spaceKey, { space: name }) : t(inboxKey);
  }
  async function saveQuickTextNote(note: Note) {
    const result = await notesClient.save(note, 0);
    if (!result.ok) {
      return { ok: false as const, error: result.error };
    }
    setNotesRefreshKey((n) => n + 1);
    setPaletteNotes((prev) => [
      result.note,
      ...prev.filter((item) => item.id !== result.note.id),
    ]);
    setToast(quickToast(quickSpaceToast(result.note, 'quick.toastNoteSpace', 'quick.toastNote')));
    return { ok: true as const, note: result.note };
  }
  async function attachQuickAudio(
    note: Note,
    media: Note['media'][number],
    blob: Blob,
  ) {
    // Önizlemede (demo) ağ yok: yükleme atlanır, yalnızca bellek-içi nota eklenir.
    if (!demo) {
      const uploaded = await uploadMedia({
        id: media.id,
        noteId: note.id,
        kind: 'audio',
        name: media.name,
        mime: media.mime,
        blob,
        queueOffline: true,
      });
      if (!uploaded.ok) return { ok: false as const, error: uploaded.error };
    }
    const next = attachMediaToNote(note, media);
    if (!next) {
      if (!demo) void deleteMedia(media.id);
      return { ok: false as const, error: t('quick.audioAttachFailed') };
    }
    const result = await notesClient.save(next, note.version);
    if (!result.ok) {
      if (!demo) void deleteMedia(media.id);
      return { ok: false as const, error: result.error };
    }
    setNotesRefreshKey((n) => n + 1);
    setPaletteNotes((prev) => [
      result.note,
      ...prev.filter((item) => item.id !== result.note.id),
    ]);
    setToast(quickToast(quickSpaceToast(result.note, 'quick.toastVoiceSpace', 'quick.toastVoice')));
    return { ok: true as const };
  }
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
  async function changeLearning(action: LearningAction) {
    if (busy.current || isFutureDay || isOffline) return false;
    try {
      const current = latest.current.data!;
      return await save(
        updateLearnings(current, date, action),
        action.type === 'remove' ? t('trk.learningRemoved') : t('trk.learningSaved'),
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('trk.learningFailed'));
      return false;
    }
  }
  async function changeProjectSpace(action: ProjectSpaceAction) {
    if (busy.current || isOffline) return false;
    try {
      const { updateProjectSpaces } = await import('./lib/project-spaces');
      if (busy.current) return false;
      const current = latest.current.data!;
      const next = updateProjectSpaces(current, action);
      const message =
        action.type !== 'archive' && action.createProject
          ? t('trk.spaceProjectCreated')
          : action.type === 'create'
          ? t('trk.spaceCreated')
          : action.type === 'archive'
            ? action.archived
              ? t('trk.spaceArchived')
              : t('trk.spaceUnarchived')
            : t('trk.spaceUpdated');
      return await save(next, message);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('trk.spaceFailed'));
      return false;
    }
  }
  async function completeProjectStep(project: Project, stepId: string) {
    if (busy.current || isOffline) return false;
    const current = latest.current.data!;
    const currentProjects = current.projects ?? [];
    const live = currentProjects.find((p) => p.id === project.id);
    if (!live) return false;
    const updated = markProjectStepDone(live, stepId, Date.now());
    if (updated === live) return true;
    return save({ ...current, projects: upsertProject(currentProjects, updated) }, t('proj.toastStepDone'));
  }
  async function addProjectToTodayPlan(project: Project) {
    if (busy.current || isOffline) return false;
    const current = latest.current.data!;
    const targetDate = today();
    const targetDay = current.days[targetDate] ?? blankDay();
    const blockId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `pb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const block = buildProjectPlanBlock(project, blockId, {
      validCourseIds: activeCourses(current).map((c) => c.id),
      fallbackActivity: current.activities.includes('Kişisel proje') ? 'Kişisel proje' : current.activities[0],
    });
    const parsed = blocksSchema.safeParse([...(targetDay.blocks ?? []), block]);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setToast(issue?.code === 'too_big' ? t('proj.planFull') : lt(issue?.message ?? t('proj.planFull')));
      return false;
    }
    return save(
      { ...current, days: { ...current.days, [targetDate]: { ...targetDay, blocks: parsed.data } } },
      t('proj.toastAddedToPlan', { name: project.name }),
    );
  }
  async function removeEntry(entry: Entry) {
    if (busy.current || isOffline) return;
    const current = latest.current.data!;
    const index = current.entries.findIndex((e) => e.id === entry.id),
      stored = current.entries[index];
    if (!stored) return;
    if (
      !confirm(
        t('trk.entryConfirmDelete', {
          label: `${formatDate(stored.date, true, intl)} · ${subj(stored)}${stored.topic ? ' · ' + stored.topic : ''}`,
        }),
      )
    )
      return;
    if (
      await save(
        {
          ...current,
          entries: current.entries.filter((e) => e.id !== stored.id),
        },
        t('trk.entryDeleted'),
      )
    ) {
      setToast('');
      setDeletedEntries((items) => [...items, { entry: stored, index }]);
    }
  }
  async function undoEntry(item: { entry: Entry; index: number }) {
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
  /**
   * `recordSaved`: öneriden sınav/not zaten kaydedildi. Durum güncellenemezse öneri bu oturumda yine de
   * gizlenir (ikinci kez eklenip kopya kayıt oluşmasın); sonraki açılışta görünürse kullanıcı yoksayabilir.
   */
  async function resolveMailSuggestion(
    id: string,
    status: 'accepted' | 'dismissed',
    { recordSaved = false }: { recordSaved?: boolean } = {},
  ) {
    if (demo || isOffline) return false;
    setMailBusyId(id);
    try {
      const result = await resolveMailSuggestionRemote(id, status, t('mail.errResolve'));
      if (!result.ok) {
        if (recordSaved) {
          setMailSuggestions((prev) => prev.filter((item) => item.id !== id));
          setError(t('mail.errResolveSaved'));
        } else {
          setError(result.error);
        }
        return false;
      }
      setMailSuggestions((prev) => prev.filter((item) => item.id !== id));
      const resolvedItem = mailSuggestions.find((item) => item.id === id);
      if (resolvedItem) {
        setMailResolved((prev) =>
          [{ ...resolvedItem, status, resolvedAt: Date.now() }, ...prev.filter((item) => item.id !== id)].slice(0, 20),
        );
      }
      return true;
    } finally {
      setMailBusyId((prev) => (prev === id ? null : prev));
    }
  }
  // v3.1 Paket 4: geri al — öneri bekleyenlere döner; kabulde eklenen kayıt/çizim yerinde kalır.
  async function undoMailSuggestion(suggestion: MailSuggestion) {
    if (demo || isOffline || mailBusyId === suggestion.id) return;
    setMailBusyId(suggestion.id);
    try {
      const result = await resolveMailSuggestionRemote(suggestion.id, 'pending', t('mail.errResolve'));
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setMailResolved((prev) => prev.filter((item) => item.id !== suggestion.id));
      setMailSuggestions((prev) =>
        [...prev.filter((item) => item.id !== suggestion.id), { ...suggestion, status: 'pending' as const, resolvedAt: null }].sort(
          (a, b) => (a.urgency === b.urgency ? b.receivedAt - a.receivedAt : a.urgency === 'high' ? -1 : 1),
        ),
      );
      setToast(t('mail.toastUndone'));
    } finally {
      setMailBusyId((prev) => (prev === suggestion.id ? null : prev));
    }
  }
  async function crossWeekFromMail(suggestion: MailSuggestion) {
    if (isOffline || !suggestion.courseId || mailBusyId === suggestion.id) return;
    const current = latest.current.data!;
    const week = weekStart(suggestion.startDate ?? today());
    const { skips, count } = skipCourseSlotsForWeek(
      current.scheduleWeekSkips,
      current.scheduleSlots ?? [],
      suggestion.courseId,
      week,
    );
    if (count === 0) return;
    const ok = await save(
      { ...current, scheduleWeekSkips: skips },
      t('mail.toastWeekCrossed', { date: formatDate(week, false, intl), count }),
    );
    if (ok) await resolveMailSuggestion(suggestion.id, 'accepted', { recordSaved: true });
  }
  async function openProjectFromMail(suggestion: MailSuggestion) {
    if (isOffline || mailBusyId === suggestion.id) return;
    const current = latest.current.data!;
    const id = crypto.randomUUID();
    const validCourse = suggestion.courseId && activeCourses(current).some((c) => c.id === suggestion.courseId);
    const project: Project = {
      ...createProject(suggestion.title.slice(0, 60), Date.now(), id, { status: 'idea', kind: 'school' }),
      note: suggestion.summary.slice(0, 1000),
      ...(validCourse ? { courseId: suggestion.courseId! } : {}),
      ...(suggestion.startDate ? { dueDate: suggestion.startDate } : {}),
    };
    const parsed = projectsSchema.safeParse([...(current.projects ?? []), project]);
    if (!parsed.success) {
      setError(lt(parsed.error.issues[0]?.message ?? t('mail.errResolve')));
      return;
    }
    const ok = await save({ ...current, projects: parsed.data }, t('mail.toastProjectOpened'));
    if (!ok) return;
    await resolveMailSuggestion(suggestion.id, 'accepted', { recordSaved: true });
    setFocusProjectId(id);
    navigate('projects');
  }
  async function addMailToPlan(suggestion: MailSuggestion) {
    if (isOffline || mailBusyId === suggestion.id) return;
    const current = latest.current.data!;
    const targetDate = today();
    const targetDay = current.days[targetDate] ?? blankDay();
    const block = buildMailPlanBlock(suggestion, crypto.randomUUID(), {
      validCourseIds: activeCourses(current).map((c) => c.id),
      fallbackActivity: current.activities.includes('Kişisel proje') ? 'Kişisel proje' : current.activities[0],
    });
    const parsed = blocksSchema.safeParse([...(targetDay.blocks ?? []), block]);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setError(issue?.code === 'too_big' ? t('proj.planFull') : lt(issue?.message ?? t('proj.planFull')));
      return;
    }
    const ok = await save(
      { ...current, days: { ...current.days, [targetDate]: { ...targetDay, blocks: parsed.data } } },
      t('mail.toastAddedToPlan'),
    );
    if (ok) await resolveMailSuggestion(suggestion.id, 'accepted', { recordSaved: true });
  }
  function openExamFromMail(suggestion: MailSuggestion) {
    if (isOffline) return;
    const noteParts = [
      suggestion.summary,
      [suggestion.sender, suggestion.subject].filter(Boolean).join(' · '),
    ].filter(Boolean);
    setError('');
    setModal({
      type: 'exam',
      draft: {
        course: suggestion.courseId ?? activeCourses(state)[0]?.id ?? 'de',
        label: suggestion.title.slice(0, 200),
        start: suggestion.startDate ?? '',
        end: suggestion.endDate ?? '',
        note: noteParts.join('\n').slice(0, 2000),
        source: 'AGÜ Mail',
      },
      fromMailId: suggestion.id,
    });
  }
  async function saveNoteFromMail(suggestion: MailSuggestion) {
    if (isOffline || mailBusyId === suggestion.id) return;
    const lines = [
      suggestion.title,
      suggestion.startDate ? `${t('mail.noteDatePrefix')}: ${suggestion.startDate}${suggestion.endDate ? ` – ${suggestion.endDate}` : ''}` : '',
      suggestion.summary,
      [suggestion.sender, suggestion.subject].filter(Boolean).join(' · '),
    ].filter(Boolean);
    const note = buildQuickTextNote(lines.join('\n'), {
      space: suggestion.courseId ? { type: 'course', id: suggestion.courseId } : null,
    });
    if (!note) return;
    setMailBusyId(suggestion.id);
    try {
      const saved = await saveQuickTextNote(note);
      if (!saved.ok) {
        setError(saved.error || t('mail.errNote'));
        return;
      }
      await resolveMailSuggestion(suggestion.id, 'accepted', { recordSaved: true });
      setToast(t('mail.toastNoteAdded'));
    } finally {
      setMailBusyId((prev) => (prev === suggestion.id ? null : prev));
    }
  }
  async function dismissMailSuggestion(suggestion: MailSuggestion) {
    if (isOffline || mailBusyId === suggestion.id) return;
    if (await resolveMailSuggestion(suggestion.id, 'dismissed')) {
      setToast(t('mail.toastDismissed'));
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
  async function startPlannedBlock(block: TimeBlock) {
    const current = latest.current.data!;
    if (current.timer?.planId === block.id && current.timer.planDate === date) {
      navigate('focus');
      return;
    }
    if (isOffline) return;
    // Timeline.run awaits this callback and displays plan validation errors.
    const next = startPlanTimer(current, date, block.id);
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
  function entryList(entries: Entry[]) {
    return entries.length ? (
      <div className="entry-list">
        {[...entries].reverse().map((e) => (
          <div className="entry-row" key={e.id} data-entry-id={e.id}>
            <span
              className="entry-icon"
              style={{
                background:
                  e.kind === 'study'
                    ? (course(e.subject, allCourses)?.color ?? '#389789') + '19'
                    : '#f2ece3',
                color:
                  e.kind === 'study' ? course(e.subject, allCourses)?.color : '#997b54',
              }}
            >
              {e.kind === 'study' ? (
                <BookOpen size={18} />
              ) : (
                <Activity size={18} />
              )}
            </span>
            <div className="entry-description">
              <strong>{subj(e)}</strong>
              <span>{e.topic || e.method || t('today.activityEntry')}</span>
              {e.result && <small>{e.result}</small>}
              <div className="tags">
                {e.focus !== null && <span>{t('today.focusTag', { value: e.focus })}</span>}
                {e.learning && (
                  <span>
                    {LEARNING_KEYS[e.learning]
                      ? t(LEARNING_KEYS[e.learning])
                      : e.learning}
                  </span>
                )}
                {e.attempted !== null && e.correct !== null && (
                  <span>
                    {t('today.unaided', { correct: e.correct, attempted: e.attempted })}
                  </span>
                )}
              </div>
            </div>
            <strong
              className="entry-time"
              style={{ maxWidth: 90, whiteSpace: 'normal', textAlign: 'right' }}
            >
              {e.seconds === null ? t('today.noDuration') : dur(e.seconds)}
            </strong>
            <div className="entry-actions">
              <button
                className="entry-action"
                disabled={saving || isOffline}
                onClick={() => openEntry(e)}
              >
                <Pencil size={15} aria-hidden="true" />
                {t('today.edit')}
              </button>
              <button
                className="entry-action danger"
                disabled={saving || isOffline}
                onClick={() => removeEntry(e)}
              >
                <Trash2 size={15} aria-hidden="true" />
                {t('today.delete')}
              </button>
            </div>
          </div>
        ))}
      </div>
    ) : (
      <Empty>{t('today.empty')}</Empty>
    );
  }
  function examCard(e: Exam) {
    return (
      <div className="exam" key={e.id}>
        <span className="exam-date">
          {e.start ? (
            <>
              <strong>{new Date(e.start + 'T12:00Z').getUTCDate()}</strong>
              <small>
                {new Date(e.start + 'T12:00Z').toLocaleDateString(intl, {
                  month: 'short',
                })}
              </small>
            </>
          ) : (
            <CalendarDays size={23} />
          )}
        </span>
        <div>
          <strong>{course(e.course, allCourses)?.name ?? e.course}</strong>
          <p>{e.label}</p>
          <small>
            {e.start
              ? e.end && e.end !== e.start
                ? t('today.examRange', {
                    range: `${formatDate(e.start, false, intl)} – ${formatDate(e.end, false, intl)}`,
                  })
                : formatDate(e.start, false, intl)
              : t('today.examUndecided')}
          </small>
        </div>
        <button
          className="icon-button"
          aria-label={t('today.examEdit')}
          disabled={saving || isOffline}
          onClick={() => setModal({ type: 'exam', exam: e })}
        >
          <Pencil size={15} />
        </button>
      </div>
    );
  }
  function weekChart() {
    const max = Math.max(
      3600,
      ...Array.from({ length: 7 }, (_, i) => {
        const s = summarise(state, shiftDate(week, i), shiftDate(week, i));
        return s.studySeconds + s.activitySeconds;
      }),
    );
    return (
      <div className="week-chart">
        {Array.from({ length: 7 }, (_, i) => {
          const d = shiftDate(week, i),
            s = summarise(state, d, d);
          return (
            <div
              key={d}
              className={d === today() ? 'chart-day is-today' : 'chart-day'}
            >
              <small>
                {s.studySeconds + s.activitySeconds
                  ? dur(s.studySeconds + s.activitySeconds)
                  : s.untimedActivities
                    ? t('today.untimedRecord')
                    : '—'}
              </small>
              <div
                className="bar-track"
                title={t('today.barTitle', {
                  date: formatDate(d, false, intl),
                  study: dur(s.studySeconds),
                  other: dur(s.activitySeconds),
                  untimed: s.untimedActivities
                    ? t('today.barUntimed', { count: s.untimedActivities })
                    : '',
                })}
              >
                <div className="bar-stack">
                  <i
                    className="bar-activity"
                    style={{ height: `${(s.activitySeconds / max) * 120}px` }}
                  />
                  <i
                    className="bar-study"
                    style={{ height: `${(s.studySeconds / max) * 120}px` }}
                  />
                </div>
              </div>
              <button
                onClick={() => {
                  changeDate(d);
                  navigate('today');
                }}
              >
                {new Date(d + 'T12:00Z').toLocaleDateString(intl, {
                  weekday: 'short',
                })}
                <span>{new Date(d + 'T12:00Z').getUTCDate()}</span>
              </button>
            </div>
          );
        })}
      </div>
    );
  }
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a
          className="brand"
          href={demo ? '/onizleme' : '/'}
          aria-label={t('shell.homeAria')}
        >
          <span className="brand-mark">p.</span>
          <span>
            pid<small>{t('shell.tagline')}</small>
          </span>
        </a>
        <span className="nav-label">{t('nav.groupDaily')}</span>
        <nav aria-label={t('nav.mainMenu')}>
          {NAV_ITEMS.map((n, index) => (
            <Fragment key={n.id}>
              {n.group === 'workshop' && NAV_ITEMS[index - 1]?.group !== 'workshop' && (
                <span className="nav-group-label" aria-hidden="true">
                  {t('nav.groupWorkshop')}
                </span>
              )}
              <button
                aria-label={n.label}
                title={n.label}
                aria-current={tab === n.id ? 'page' : undefined}
                className={`nav-item ${n.id === 'planner' ? 'planner-nav' : ''} ${tab === n.id ? 'active' : ''} ${SECONDARY_TABS.includes(n.id) ? 'secondary-nav' : ''}`}
                onClick={() => navigate(n.id)}
              >
                <n.icon size={19} />
                <span>{n.label}</span>
                {n.id === 'focus' && timer && <i className="live-dot" />}
              </button>
            </Fragment>
          ))}
          <button
            className="nav-item mobile-more"
            aria-label={t('nav.moreSections')}
            onClick={() => setModal({ type: 'navigation' })}
          >
            <Menu size={19} />
            <span>{t('nav.more')}</span>
          </button>
        </nav>
      </aside>
      <main className="main">
        <header className="topbar">
          <span>
            {t('shell.topbar')}{' '}
            <span className="crumb">
              / {ALL_NAV_ITEMS.find((n) => n.id === tab)?.label}
            </span>
          </span>
          <div className="sync">
            {showNotifications && (
              <button
                type="button"
                className="icon-button notif-bell"
                data-testid="notif-bell"
                aria-haspopup="dialog"
                aria-expanded={notifOpen}
                aria-label={
                  visibleNotifs.length
                    ? t('notif.bellAria', { count: visibleNotifs.length })
                    : t('notif.bellAriaEmpty')
                }
                title={t('notif.title')}
                onClick={() => setNotifOpen((open) => !open)}
              >
                <Bell size={17} />
                {visibleNotifs.length > 0 && (
                  <span className="notif-badge" data-urgent={urgentNotifs ? '1' : '0'} aria-hidden="true">
                    {visibleNotifs.length > 9 ? '9+' : visibleNotifs.length}
                  </span>
                )}
              </button>
            )}
            <button
              className={`sync-status ${!isOffline && syncError ? 'sync-failed' : ''}`}
              onClick={() => navigate('settings')}
              aria-label={t('sync.ariaSuffix', { label: syncLabel })}
            >
              <span role="status" aria-live="polite">
                {saving ? (
                  <LoaderCircle size={15} className="spin" />
                ) : isOffline ? (
                  <CloudOff size={15} />
                ) : syncError ? (
                  <CloudAlert size={15} />
                ) : (
                  <CloudCheck size={15} />
                )}{' '}
                {syncLabel}
              </span>
            </button>
            {!demo && (
              <button
                className="icon-button"
                disabled={saving}
                aria-label={t('shell.refresh')}
                onClick={() => load(true, false, true)}
              >
                <RefreshCw size={16} />
              </button>
            )}
          </div>
        </header>
        <div className="page-content">
          {demo && (
            <section className="demo-banner" role="status">
              <div>
                <strong>{t('demo.title')}</strong>
                <p>{t('demo.body')}</p>
              </div>
              <button
                type="button"
                className="button secondary"
                onClick={() => {
                  const next = demoState(
                    new URLSearchParams(location.search).get('bolum') ===
                      'gun-plani',
                    new URLSearchParams(location.search).get('bolum') ===
                      'hedefler',
                  );
                  setData(next);
                  setRevision(0);
                  latest.current = { data: next, revision: 0 };
                  setDeletedEntries([]);
                  notesClient.reset?.();
                  inventoryClient.reset?.();
                  setPaletteNotes([]);
                  setFocusNote(null);
                  setDemoResetKey((n) => n + 1);
                  setToast('');
                  setError('');
                }}
              >
                {t('demo.reset')}
              </button>
              <a className="text-button" href="/">
                {t('demo.back')}
              </a>
            </section>
          )}
          {isOffline && isReadOnlyOfflineTab(tab) && (
            <OfflineBanner
              syncedAt={lastSyncedAt}
              checking={checkingConnection}
              serverDown={browserOnline}
              onRetry={() => void load(true, false, true)}
            />
          )}
          {!modal && error && (
            <div className="error-banner" role="alert">
              <span>{lt(error)}</span>
              <button
                className="icon-button"
                onClick={() => setError('')}
                aria-label={t('shell.dismissAlert')}
              >
                <X size={17} />
              </button>
            </div>
          )}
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
                onStart={startPlannedBlock}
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
            <>
              {showNotifications && urgentMailCount > 0 && (
                <div className="mail-banner" role="status" data-testid="mail-urgent-banner">
                  <span className="mail-banner-left">
                    <Mail size={16} aria-hidden="true" />
                    <span>{t('mail.bannerText', { count: urgentMailCount })}</span>
                  </span>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => navigate('courses')}
                  >
                    {t('mail.bannerAction')} <ArrowRight size={15} />
                  </button>
                </div>
              )}
              <section className="card daily-records">
                <div className="date-toolbar">
                  <div className="date-nav">
                    <button
                      className="icon-button"
                      aria-label={t('today.prevDay')}
                      onClick={() => changeDate(shiftDate(date, -1))}
                    >
                      <ChevronLeft size={18} />
                    </button>
                    <label>
                      <CalendarDays size={16} />
                      <input
                        aria-label={t('today.shownDay')}
                        type="date"
                        value={date}
                        max={today()}
                        onChange={(e) => changeDate(e.target.value)}
                      />
                    </label>
                    <button
                      className="icon-button"
                      aria-label={t('today.nextDay')}
                      disabled={date >= today()}
                      onClick={() => changeDate(shiftDate(date, 1))}
                    >
                      <ChevronRight size={18} />
                    </button>
                    {date !== today() && (
                      <button
                        className="text-button"
                        onClick={() => changeDate(today())}
                      >
                        {t('today.todayBtn')}
                      </button>
                    )}
                  </div>
                  <button
                    className="button primary"
                    disabled={isFutureDay || isOffline}
                    onClick={() => openEntry()}
                  >
                    <Plus size={17} />
                    {t('today.addEntry')}
                  </button>
                </div>
                {isFutureDay && (
                  <p className="helper">{t('today.futureHelp')}</p>
                )}
                <div className="card-heading">
                  <div>
                    <h2>{t('today.entriesTitle')}</h2>
                    <p>{formatDate(date, true, intl)}</p>
                  </div>
                  <span className="pill">
                    {t('today.entryCount', { count: daily.entries.length })}
                  </span>
                </div>
                {entryList(daily.entries)}
                {day.notes && (
                  <div className="daily-note">
                    <strong>{t('today.dayNote')}</strong>
                    <p>{day.notes}</p>
                  </div>
                )}
              </section>

              <section className="stats-grid">
                <Stat
                  icon={<BookOpen size={19} />}
                  label={t('today.statStudy')}
                  value={dur(daily.studySeconds)}
                  note={t('today.statStudyNote', { count: daily.study.length })}
                  color="green"
                />
                <Stat
                  icon={<Clock3 size={19} />}
                  label={t('today.statOther')}
                  value={
                    daily.activityCount > 0 &&
                    daily.activityCount === daily.untimedActivities
                      ? t('today.durationUnknown')
                      : dur(daily.activitySeconds)
                  }
                  note={
                    daily.untimedActivities
                      ? t('today.otherNoteUntimed', {
                          count: daily.activityCount,
                          untimed: daily.untimedActivities,
                        })
                      : t('today.otherNote')
                  }
                  color="purple"
                />
                <Stat
                  icon={<Moon size={19} />}
                  label={t('today.statSleep')}
                  value={
                    getSleepHours(day, date) === null
                      ? '—'
                      : t('today.sleepHours', { hours: decimal(getSleepHours(day, date)!) })
                  }
                  note={
                    day.bedtime && day.wake && day.sleepDate
                      ? `${formatDate(day.sleepDate, false, intl)} ${day.bedtime} → ${formatDate(date, false, intl)} ${day.wake}`
                      : day.bedtime || day.wake
                        ? t('today.sleepIncomplete')
                        : t('today.sleepDefault')
                  }
                  color="blue"
                />
                <Stat
                  icon={<BookOpenText size={19} />}
                  label={t('today.statReading')}
                  value={day.pages === null ? '—' : t('today.pages', { count: day.pages })}
                  note={day.book || t('today.pagesNote')}
                  color="peach"
                />
              </section>
              <div className="dashboard-grid">
                <section className="card chart-card">
                  <div className="card-heading">
                    <div>
                      <h2>{t('today.weekTitle')}</h2>
                      <p>
                        {formatDate(week, false, intl)} – {formatDate(weekEnd, false, intl)}
                      </p>
                    </div>
                    <button
                      className="text-button"
                      onClick={() => navigate('review')}
                    >
                      {t('today.details')} <ArrowUpRight size={15} />
                    </button>
                  </div>
                  {weekChart()}
                  <div className="chart-legend">
                    <span>
                      <i className="green-dot" />
                      {t('today.legendStudy')}
                    </span>
                    <span>
                      <i className="purple-dot" />
                      {t('today.legendOther')}
                    </span>
                    <small>
                      {report.untimedActivities
                        ? t('today.untimedExcluded', { count: report.untimedActivities })
                        : t('today.onlyRecorded')}
                    </small>
                  </div>
                </section>
                <section className="card checkin-card">
                  <div className="card-heading">
                    <div>
                      <h2>{t('today.moodTitle')}</h2>
                      <p>{t('today.moodHelp')}</p>
                    </div>
                    <Smile size={21} />
                  </div>
                  <div className="checkin-row">
                    <Sun size={20} />
                    <div>
                      <strong>{t('today.morning')}</strong>
                      <small>
                        {t('today.energyMood', {
                          energy: day.amEnergy === null ? '—' : day.amEnergy + '/5',
                          mood: day.amMood === null ? '—' : day.amMood + '/5',
                        })}
                      </small>
                    </div>
                    <span
                      className={
                        day.amEnergy !== null || day.amMood !== null
                          ? 'check-circle done'
                          : 'check-circle'
                      }
                    >
                      {day.amEnergy !== null || day.amMood !== null ? (
                        <Check size={13} />
                      ) : (
                        <Plus size={13} />
                      )}
                    </span>
                  </div>
                  <div className="checkin-row">
                    <Moon size={20} />
                    <div>
                      <strong>{t('today.evening')}</strong>
                      <small>
                        {t('today.energyMood', {
                          energy: day.pmEnergy === null ? '—' : day.pmEnergy + '/5',
                          mood: day.pmMood === null ? '—' : day.pmMood + '/5',
                        })}
                      </small>
                    </div>
                    <span
                      className={
                        day.pmEnergy !== null || day.pmMood !== null
                          ? 'check-circle done'
                          : 'check-circle'
                      }
                    >
                      {day.pmEnergy !== null || day.pmMood !== null ? (
                        <Check size={13} />
                      ) : (
                        <Plus size={13} />
                      )}
                    </span>
                  </div>
                  <button
                    className="button secondary full"
                    disabled={isFutureDay || isOffline}
                    onClick={() => setModal({ type: 'day' })}
                  >
                    <Plus size={16} />
                    {t('today.fillDiary')}
                  </button>
                </section>
              </div>
              <section className="card">
                <div className="card-heading">
                  <div>
                    <h2>{t('today.horizonTitle')}</h2>
                  </div>
                  <CalendarDays size={20} />
                </div>
                {upcoming.slice(0, 3).map(examCard)}
                {!upcoming.length && <Empty>{t('today.noExams')}</Empty>}
                <button
                  className="text-button card-link"
                  onClick={() => navigate('courses')}
                >
                  {t('today.openCalendar')} <ArrowRight size={16} />
                </button>
              </section>
              {(() => {
                const dayGoal = goalsAt(state, date);
                const readingGoal = dayGoal?.pages ?? null;
                const readingStatus = readingGoalStatus(day.pages, readingGoal, { date });
                return (
                  <section className="card reading-card" data-reading-status={readingStatus}>
                    <div className="card-heading">
                      <div>
                        <h2>{t('today.statReading')}</h2>
                        <p>{formatDate(date, true, intl)}</p>
                      </div>
                      <BookOpenText size={21} />
                    </div>
                    <p className="reading-total">
                      {day.pages === null
                        ? t('today.readingNone')
                        : t('today.pages', { count: day.pages })}
                    </p>
                    {readingGoal !== null && readingGoal > 0 && readingStatus !== 'none' && (
                      <div className="reading-goal-row">
                        <span
                          className={
                            readingStatus === 'met'
                              ? 'reading-goal-badge met'
                              : readingStatus === 'missed'
                                ? 'reading-goal-badge missed'
                                : 'reading-goal-progress'
                          }
                          data-testid="reading-goal-status"
                        >
                          {readingStatus === 'met'
                            ? t('today.readingMet')
                            : readingStatus === 'missed'
                              ? t('today.readingMissed')
                              : t('today.readingTarget', {
                                  done: day.pages ?? 0,
                                  goal: readingGoal,
                                })}
                        </span>
                        {(readingStatus === 'met' || readingStatus === 'missed') && (
                          <small className="reading-goal-ratio">
                            {t('today.readingTarget', {
                              done: day.pages ?? 0,
                              goal: readingGoal,
                            })}
                          </small>
                        )}
                      </div>
                    )}
                    {day.book && <p className="reading-book">{day.book}</p>}
                    <button
                      className="button secondary full"
                      disabled={isFutureDay || isOffline}
                      onClick={() => setModal({ type: 'reading' })}
                    >
                      {day.pages !== null || day.book ? (
                        <Pencil size={16} />
                      ) : (
                        <Plus size={16} />
                      )}
                      {day.pages !== null || day.book
                        ? t('today.readingEdit')
                        : t('today.readingAdd')}
                    </button>
                  </section>
                );
              })()}
              {showHabits && !!state.habits.length && (
                <button
                  className="habit-home-link"
                  onClick={() => navigate('habits')}
                >
                  <Sprout size={21} />
                  <div>
                    <strong>{t('today.habitsLink')}</strong>
                    <span>{t('today.habitsLinkHelp')}</span>
                  </div>
                  <ArrowRight size={17} />
                </button>
              )}
              {timer && (
                <button
                  className="focus-strip"
                  onClick={() => navigate('focus')}
                >
                  <span className="focus-strip-icon">
                    <Play size={19} />
                  </span>
                  <div>
                    <strong>{t('today.activeSession')}</strong>
                    <span>
                      {subj(timer)} · {dur(elapsedMs / 1000)}
                    </span>
                  </div>
                  <span>
                    {t('today.backToTimer')} <ArrowRight size={17} />
                  </span>
                </button>
              )}
              <LearningsCard
                key={date}
                items={day.learnings ?? []}
                activities={state.activities}
                isFutureDay={isFutureDay}
                saving={saving}
                readOnly={isOffline}
                onChange={changeLearning}
              />
              <ActiveProjectsCard
                projects={state.projects ?? []}
                wipLimit={state.projectWipLimit}
                readOnly={isOffline}
                saving={saving}
                onCompleteStep={(project, stepId) => void completeProjectStep(project, stepId)}
                onAddToPlan={(project) => void addProjectToTodayPlan(project)}
                onOpenProject={(projectId) => {
                  setFocusProjectId(projectId);
                  navigate('projects');
                }}
                onOpenProjects={() => {
                  setFocusProjectId(null);
                  navigate('projects');
                }}
              />
              <LearningReviewCard state={state} date={date} />
              {showLowStock && <LowStockCard client={inventoryClient} onOpenInventory={() => navigate('inventory')} />}
            </>
          )}
          {tab === 'focus' && (
            <FocusView
              state={state}
              timer={timer}
              elapsedMs={elapsedMs}
              timerReady={timerReady}
              timerMode={timerMode}
              timerKind={timerKind}
              timerSubject={timerSubject}
              saving={saving}
              readOnly={isOffline}
              setTimerMode={setTimerMode}
              setTimerKind={setTimerKind}
              setTimerSubject={setTimerSubject}
              toggleTimer={toggleTimer}
              finishTimer={finishTimer}
              startTimer={startTimer}
              onManualEntry={() => openEntry()}
              onCancel={async () => {
                if (isOffline) return;
                if (confirm(t('focus.confirmCancel')))
                  await save(
                    { ...latest.current.data!, timer: null },
                    t('focus.msgCancelled'),
                  );
              }}
            />
          )}
          {tab === 'review' && (
            <>
              <div className="date-toolbar">
                <div className="date-nav">
                  <button
                    className="icon-button"
                    aria-label={t('review.prevWeek')}
                    onClick={() => setWeek(shiftDate(week, -7))}
                  >
                    <ChevronLeft size={18} />
                  </button>
                  <strong>
                    {formatDate(week, false, intl)} –{' '}
                    {formatDate(weekEnd, false, intl)}
                  </strong>
                  <button
                    className="icon-button"
                    aria-label={t('review.nextWeek')}
                    onClick={() => setWeek(shiftDate(week, 7))}
                  >
                    <ChevronRight size={18} />
                  </button>
                  <button
                    className="text-button"
                    onClick={() => setWeek(weekStart(today()))}
                  >
                    {t('review.thisWeek')}
                  </button>
                </div>
              </div>
              <WeekLearningsCard state={state} week={week} />
              <SleepFocusCard state={state} endDate={weekEnd < today() ? weekEnd : today()} />
              <section className="stats-grid">
                <Stat
                  label={t('review.statStudy')}
                  value={dur(report.studySeconds)}
                  note={
                    previous.study.length
                      ? t('review.prevNote', {
                          value: dur(previous.studySeconds),
                        })
                      : t('review.prevNone')
                  }
                  icon={<BookOpen size={19} />}
                  color="green"
                />
                <Stat
                  label={t('review.statFocus')}
                  value={
                    report.focus === null ? '—' : `${decimal(report.focus)} / 5`
                  }
                  note={t('review.focusNote', { count: report.focusCount })}
                  icon={<Target size={19} />}
                  color="purple"
                />
                <Stat
                  label={t('review.statUnaided')}
                  value={
                    report.attempted
                      ? `${Math.round((report.correct / report.attempted) * 100)}%`
                      : '—'
                  }
                  note={t('review.unaidedNote', {
                    correct: report.correct,
                    attempted: report.attempted,
                    sessions: report.questionSessions,
                  })}
                  icon={<Check size={19} />}
                  color="blue"
                />
                <Stat
                  label={t('review.statPages')}
                  value={String(report.pages)}
                  note={t('review.pagesNote', { count: report.pageDays })}
                  icon={<BookOpenText size={19} />}
                  color="peach"
                />
              </section>
              <section className="card">
                <div className="card-heading">
                  <div>
                    <h2>{t('review.distTitle')}</h2>
                    <p>
                      {t('review.distSub')}
                      {report.untimedActivities
                        ? t('review.distUntimed', {
                            count: report.untimedActivities,
                          })
                        : ''}
                    </p>
                  </div>
                  <span className="pill">
                    {t('review.total', {
                      value: dur(
                        report.studySeconds + report.activitySeconds,
                      ),
                    })}
                  </span>
                </div>
                {weekChart()}
                <div className="chart-legend">
                  <span>
                    <i className="green-dot" />
                    {t('review.statStudy')}
                  </span>
                  <span>
                    <i className="purple-dot" />
                    {t('review.legendOther')}
                  </span>
                </div>
              </section>
              <LazyTab scope="plan-results">
                <PlanWeekResults
                  state={state}
                  week={week}
                  onDate={(next) => {
                    changeDate(next);
                    navigate('planner');
                  }}
                />
              </LazyTab>
              <section className="card report-table-card">
                <div className="card-heading">
                  <div>
                    <h2>{t('review.gainTitle')}</h2>
                  </div>
                </div>
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>{t('review.colCourse')}</th>
                        <th>{t('review.colTimeGoal')}</th>
                        <th>{t('review.colFocus')}</th>
                        <th>{t('review.colLearning')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {resolveCourses(state).filter((c) => !c.archived || report.study.some((e) => e.subject === c.id) || weekGoals?.courseHours[c.id] !== undefined).map((c) => {
                        const es = report.study.filter(
                            (e) => e.subject === c.id,
                          ),
                          seconds = es.reduce(
                            (a, e) => a + (e.seconds ?? 0),
                            0,
                          ),
                          scores = es.filter((e) => e.focus !== null),
                          go = weekGoals?.courseHours[c.id],
                          ls = es.filter((e) => e.learning);
                        return (
                          <tr key={c.id}>
                            <td>
                              <i
                                className="course-dot"
                                style={{ background: c.color }}
                              />
                              {c.name}
                              <small>
                                {t('review.sessions', { count: es.length })}
                              </small>
                            </td>
                            <td>
                              {dur(seconds)}
                              <small>
                                {go === undefined
                                  ? t('review.noGoal')
                                  : t('review.goalPct', {
                                      hours: decimal(go),
                                      pct: Math.round(
                                        go > 0
                                          ? (seconds / (go * 3600)) * 100
                                          : 0,
                                      ),
                                    })}
                              </small>
                              {go !== undefined && go > 0 && (
                                <progress max={go * 3600} value={seconds} />
                              )}
                            </td>
                            <td>
                              {scores.length
                                ? `${decimal(scores.reduce((a, e) => a + e.focus!, 0) / scores.length)}/5`
                                : '—'}
                              <small>
                                {t('review.ratings', { count: scores.length })}
                              </small>
                            </td>
                            <td>
                              {ls.length ? (
                                <>
                                  {t('review.independent', {
                                    count: ls.filter(
                                      (e) => e.learning === 'independent',
                                    ).length,
                                  })}{' '}
                                  <small>
                                    {t('review.partialStuck', {
                                      partial: ls.filter(
                                        (e) => e.learning === 'partial',
                                      ).length,
                                      stuck: ls.filter(
                                        (e) => e.learning === 'stuck',
                                      ).length,
                                    })}
                                  </small>
                                </>
                              ) : (
                                <span className="muted">
                                  {t('review.noNotes')}
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
              <div className="equal-grid">
                <section className="card">
                  <div className="card-heading">
                    <div>
                      <h2>{t('review.lifeTitle')}</h2>
                    </div>
                  </div>
                  {Array.from(
                    new Set(
                      report.entries
                        .filter((e) => e.kind === 'activity')
                        .map((e) => e.subject),
                    ),
                  ).map((a) => {
                    const es = report.entries.filter(
                        (e) => e.kind === 'activity' && e.subject === a,
                      ),
                      secs = es.reduce((s, e) => s + (e.seconds ?? 0), 0),
                      unknown = es.filter((e) => e.seconds === null).length;
                    return (
                      <div className="activity-bar" key={a}>
                        <div>
                          <span>{a}</span>
                          <strong>
                            {unknown === es.length
                              ? t('today.noDuration')
                              : dur(secs)}
                          </strong>
                        </div>
                        {unknown > 0 && (
                          <p className="helper">
                            {t('review.untimedRecords', { count: unknown })}
                          </p>
                        )}
                        {secs > 0 && (
                          <progress
                            max={report.activitySeconds || 1}
                            value={secs}
                          />
                        )}
                      </div>
                    );
                  })}
                  {!report.activityCount && (
                    <Empty>{t('review.noActivity')}</Empty>
                  )}
                </section>
                <section className="card">
                  <div className="card-heading">
                    <div>
                      <h2>{t('review.wellTitle')}</h2>
                      <p>{t('review.wellSub')}</p>
                    </div>
                  </div>
                  <div className="wellbeing-line">
                    <Moon size={18} />
                    <span>{t('review.avgSleep')}</span>
                    <strong>
                      {report.sleep === null
                        ? '—'
                        : t('review.hoursShort', {
                            value: decimal(report.sleep),
                          })}
                    </strong>
                    <small>{t('review.days', { count: report.sleepDays })}</small>
                  </div>
                  {(['amEnergy', 'amMood', 'pmEnergy', 'pmMood'] as const).map(
                    (k, i) => {
                      const vs = Object.entries(state.days)
                        .filter(
                          ([d, v]) =>
                            d >= week && d <= weekEnd && v[k] !== null,
                        )
                        .map(([, v]) => v[k]!);
                      return (
                        <div className="wellbeing-line" key={k}>
                          {i < 2 ? <Sun size={18} /> : <Moon size={18} />}
                          <span>
                            {t(
                              (
                                [
                                  'review.amEnergy',
                                  'review.amMood',
                                  'review.pmEnergy',
                                  'review.pmMood',
                                ] as const
                              )[i],
                            )}
                          </span>
                          <strong>
                            {vs.length
                              ? decimal(
                                  vs.reduce((a, b) => a + b, 0) / vs.length,
                                ) + '/5'
                              : '—'}
                          </strong>
                          <small>{t('review.days', { count: vs.length })}</small>
                        </div>
                      );
                    },
                  )}
                </section>
              </div>
              <LazyTab scope="habit-week">
                <HabitWeekOverview state={state} week={week} />
              </LazyTab>
              <section className="reflection">
                <CircleHelp size={24} />
                <div>
                  <h2>{t('review.nextTitle')}</h2>
                  <p>
                    {report.study.some((e) => e.learning === 'stuck')
                      ? t('review.nextStuck')
                      : t('review.nextDefault')}
                  </p>
                  <small>{t('review.footnote')}</small>
                </div>
              </section>
            </>
          )}
          {tab === 'courses' && (
            <LazyTab scope="courses">
              <CoursesView
                state={state}
                exams={exams}
                examCard={examCard}
                readOnly={isOffline}
                saving={saving}
                onAddExam={() => setModal({ type: 'exam' })}
                onSaveState={save}
                onStudyCourse={(id) => {
                  setTimerKind('study');
                  setTimerSubject(id);
                  navigate('focus');
                }}
                mailSection={
                  mailSuggestions.length > 0 || mailResolved.length > 0 ? (
                    <Suspense fallback={null}>
                      <MailSuggestionsCard
                        suggestions={mailSuggestions}
                        courses={allCourses}
                        readOnly={isOffline}
                        busyId={mailBusyId}
                        onAddExam={openExamFromMail}
                        onAddNote={saveNoteFromMail}
                        onDismiss={dismissMailSuggestion}
                        scheduleSlots={state.scheduleSlots ?? []}
                        recentResolved={mailResolved}
                        onCrossWeek={(s) => void crossWeekFromMail(s)}
                        onOpenProject={(s) => void openProjectFromMail(s)}
                        onAddToPlan={(s) => void addMailToPlan(s)}
                        onUndo={(s) => void undoMailSuggestion(s)}
                      />
                    </Suspense>
                  ) : null
                }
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
                  refreshKey={notesRefreshKey}
                  focusNote={focusNote}
                  focusSpace={focusSpace}
                  onProjectSpaceAction={isOffline ? undefined : changeProjectSpace}
                  projects={state.projects ?? []}
                  onOpenProject={(projectId) => {
                    setFocusProjectId(projectId);
                    navigate('projects');
                  }}
                  onEditingChange={setHabitEditing}
                  onNotice={setToast}
                  onOpenSettings={() => navigate('settings')}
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
          {tab === 'projects' && milestoneBridge.length > 0 && (
            <div className="milestone-bridge" role="status" data-testid="milestone-bridge">
              <span>
                {t('milestone.bridgeText', {
                  project: milestoneBridge[0].projectName,
                  goal: milestoneBridge[0].goalTitle,
                })}
              </span>
              <span className="milestone-bridge-actions">
                <button
                  type="button"
                  className="button primary"
                  disabled={saving || isOffline}
                  onClick={() => void acceptMilestoneBridge()}
                >
                  {t('milestone.bridgeYes')}
                </button>
                <button type="button" className="button secondary" onClick={() => setMilestoneBridge((q) => q.slice(1))}>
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
                  onAddToPlan={addProjectToTodayPlan}
                  inventoryClient={inventoryClient}
                  readOnly={isOffline}
                  saving={saving}
                  onSaveProjects={saveProjectsWithBridge}
                  onSaveProjectsAndSpaces={saveProjectsAndSpaces}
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
              exportData={exportData}
              logout={logout}
              onEditActivities={() => setModal({ type: 'activities' })}
              showHabits={showHabits}
              onToggleShowHabits={toggleShowHabits}
              showLowStock={showLowStock}
              showNotifications={showNotifications}
              onToggleShowNotifications={toggleShowNotifications}
              onPushAppearance={demo ? undefined : () => void forcePushAppearance()}
              hasAppearanceBackup={hasAppearanceBackup}
              onRestoreAppearance={() => void restoreAppearanceBackup()}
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
            PID <span className="app-version">v{appVersion}</span>{' '}
            <span>·</span> {t('shell.footerTagline')}{' '}
            <span className="footer-zone">{t('shell.timezone')}</span>
          </footer>
        </div>
      </main>
      {!modal && !habitEditing && (
        <div className="record-notices" aria-label={t('notice.region')}>
          {deletedEntries.map((item) => (
            <div className="record-notice" key={item.entry.id} role="status">
              <Check size={17} aria-hidden="true" />
              <div>
                <strong>{t('notice.deleted')}</strong>
                <small>
                  {formatDate(item.entry.date, false, intl)} · {subj(item.entry)}
                  {item.entry.topic ? ' · ' + item.entry.topic : ''}
                </small>
              </div>
              <button
                type="button"
                disabled={saving || isOffline}
                onClick={() => undoEntry(item)}
              >
                {t('notice.undo')}
              </button>
              <button
                type="button"
                className="notice-close"
                aria-label={t('notice.closeDeleted')}
                disabled={saving}
                onClick={() =>
                  setDeletedEntries((items) =>
                    items.filter((i) => i.entry.id !== item.entry.id),
                  )
                }
              >
                <X size={17} />
              </button>
            </div>
          ))}
          {toast && (
            <div className="record-notice" role="status">
              <Check size={17} aria-hidden="true" />
              {toast}
            </div>
          )}
        </div>
      )}
      {showNotifications && notifOpen && (
        <Suspense fallback={null}>
          <NotificationCenter
            notifications={visibleNotifs}
            categories={notifCategories}
            onToggleCategory={(category, enabled) => {
              const next = { ...notifCategories, [category]: enabled };
              writeCategoryPrefs(next);
              setNotifCategories(next);
            }}
            onAction={handleNotificationAction}
            onDismiss={(id) => dismissNotifs([id])}
            onDismissAll={() => dismissNotifs(visibleNotifs.map((n) => n.id))}
            onHideSection={() => {
              toggleShowNotifications(false);
              setToast(t('notif.hiddenToast'));
            }}
            onClose={() => setNotifOpen(false)}
          />
        </Suspense>
      )}
      <QuickCapture
        mode={quickOverlay?.type === 'capture' ? quickOverlay.mode : null}
        onOpenMode={(mode) => {
          setModal(null);
          setQuickOverlay({ type: 'capture', mode });
        }}
        onClose={() => setQuickOverlay(closeCaptureOverlay)}
        onSaveTextNote={saveQuickTextNote}
        onAttachAudio={attachQuickAudio}
        projectSpaces={state.projectSpaces}
        courses={allCourses}
      />
      <CommandPalette
        open={quickOverlay?.type === 'palette'}
        navItems={NAV_ITEMS}
        notes={paletteNotes}
        loadingNotes={paletteLoading}
        notesError={paletteError}
        onClose={() => setQuickOverlay(null)}
        onNavigate={(nextTab) => {
          setQuickOverlay(null);
          navigate(nextTab);
        }}
        onQuickCapture={(mode) => setQuickOverlay({ type: 'capture', mode })}
        onSelectNote={openNoteFromPalette}
        onOpenInventory={() => openInventoryFromPalette(false)}
        onAddInventoryItem={() => openInventoryFromPalette(true)}
      />
      {modal && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !saving) closeModal();
          }}
        >
          <section
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="modal-title"
          >
            <header>
              <div>
                <span className="little-label">{t('trk.modalLabel')}</span>
                <h2 id="modal-title">
                  {modal.type === 'entry'
                    ? modal.entry && !modal.fromTimer
                      ? t('trk.titleEntryEdit')
                      : t('trk.titleEntryNew')
                    : modal.type === 'day'
                      ? t('trk.titleDay', { date: formatDate(date, false, intl) })
                      : modal.type === 'goals'
                        ? t('trk.titleGoals')
                        : modal.type === 'exam'
                          ? t('trk.titleExam')
                          : modal.type === 'reading'
                            ? t('trk.titleReading', { date: formatDate(date, false, intl) })
                            : modal.type === 'navigation'
                              ? t('nav.moreSections')
                              : t('trk.titleActivities')}
                </h2>
              </div>
              <button
                className="icon-button"
                disabled={saving}
                aria-label={t('trk.modalClose')}
                onClick={closeModal}
              >
                <X size={21} />
              </button>
            </header>
            {error && (
              <div className="error-banner" role="alert">
                {lt(error)}
              </div>
            )}
            {modal.type === 'navigation' && (
              <nav className="section-menu" aria-label={t('nav.moreSections')}>
                {NAV_ITEMS.filter((n) => SECONDARY_TABS.includes(n.id)).map((n, index, list) => (
                  <Fragment key={n.id}>
                    {n.group === 'workshop' && list[index - 1]?.group !== 'workshop' && (
                      <span className="section-menu-label" aria-hidden="true">
                        {t('nav.groupWorkshop')}
                      </span>
                    )}
                    <button
                      className="button secondary"
                      onClick={() => navigate(n.id)}
                    >
                      <n.icon size={20} />
                      {n.label}
                      <ArrowRight size={18} />
                    </button>
                  </Fragment>
                ))}
              </nav>
            )}
            {modal.type === 'entry' && (
              <EntryForm
                state={state}
                entry={modal.entry}
                date={date}
                saving={saving || isOffline}
                submit={submitEntry}
                planTitle={
                  modal.fromTimer && state.timer?.planId
                    ? state.timer.topic
                    : undefined
                }
              />
            )}
            {modal.type === 'reading' && (
              <ReadingForm
                day={day}
                saving={saving || isOffline}
                submit={submitReading}
                clearReading={clearReading}
              />
            )}
            {modal.type === 'day' && (
              <DayForm
                day={day}
                date={date}
                saving={saving || isOffline}
                submit={submitDay}
              />
            )}
            {modal.type === 'goals' && (
              <GoalsForm
                state={state}
                date={date}
                saving={saving || isOffline}
                submit={submitGoals}
                onRefreshDraft={() => setError('')}
              />
            )}
            {modal.type === 'exam' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  submitExam(e.currentTarget);
                }}
              >
                <Field label={t('trk.examCourse')}>
                  <select
                    name="course"
                    defaultValue={modal.exam?.course ?? modal.draft?.course ?? activeCourses(state)[0]?.id ?? 'de'}
                  >
                    {resolveCourses(state).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label={t('trk.examName')}>
                  <input
                    required
                    name="label"
                    defaultValue={modal.exam?.label ?? modal.draft?.label ?? ''}
                    maxLength={200}
                    placeholder={t('trk.examNamePlaceholder')}
                  />
                </Field>
                <div className="form-grid">
                  <Field label={t('trk.examStart')}>
                    <input
                      name="start"
                      type="date"
                      defaultValue={modal.exam?.start ?? modal.draft?.start ?? ''}
                    />
                  </Field>
                  <Field label={t('trk.examEnd')}>
                    <input
                      name="end"
                      type="date"
                      defaultValue={modal.exam?.end ?? modal.draft?.end ?? ''}
                    />
                  </Field>
                </div>
                <p className="helper">{t('trk.examHelp')}</p>
                <Field label={t('trk.examNote')}>
                  <textarea
                    name="note"
                    rows={3}
                    maxLength={2000}
                    defaultValue={modal.exam?.note ?? modal.draft?.note ?? ''}
                  />
                </Field>
                <button className="button primary full" disabled={saving || isOffline}>
                  {t('trk.examSave')}
                </button>
                {modal.exam && (
                  <button
                    type="button"
                    className="text-button danger"
                    disabled={saving || isOffline}
                    onClick={async () => {
                      if (isOffline) return;
                      const current = latest.current.data!;
                      if (
                        confirm(t('trk.examDeleteConfirm')) &&
                        (await save(
                          {
                            ...current,
                            exams: current.exams.filter(
                              (e) => e.id !== modal.exam?.id,
                            ),
                          },
                          t('trk.examDeleted'),
                        ))
                      )
                        setModal(null);
                    }}
                  >
                    {t('trk.examDelete')}
                  </button>
                )}
              </form>
            )}
            {modal.type === 'activities' && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (isOffline) return;
                  const f = new FormData(e.currentTarget),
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
                }}
              >
                <Field
                  label={t('trk.actLabel')}
                  hint={t('trk.actHint')}
                >
                  <textarea
                    name="activities"
                    rows={10}
                    defaultValue={state.activities.join('\n')}
                  />
                </Field>
                <button className="button primary full" disabled={saving || isOffline}>
                  {t('trk.actSave')}
                </button>
              </form>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

function Stat({
  icon,
  label,
  value,
  note,
  color,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  note: string;
  color: string;
}) {
  return (
    <article className={'stat-card ' + color}>
      <div>
        <span className="stat-label">{label}</span>
        <span className="stat-icon">{icon}</span>
      </div>
      <strong>{value}</strong>
      <p title={note}>{note}</p>
    </article>
  );
}
