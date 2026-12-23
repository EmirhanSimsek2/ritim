import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRightLeft,
  Boxes,
  CalendarClock,
  Check,
  ChevronRight,
  ClipboardCopy,
  FolderOpen,
  FolderPlus,
  Lightbulb,
  NotebookText,
  PackageCheck,
  PauseCircle,
  Plus,
  RotateCcw,
  ShoppingCart,
  Trash2,
  X,
} from 'lucide-react';
import Empty from '../components/Empty';
import { MAX_QUANTITY, inventoryItemSchema, type InventoryItem } from '../lib/inventory';
import { guessCategory } from '../inventory/bulk';
import type { InventoryClient } from '../lib/inventory-api';
import {
  MAX_DUE_YEAR,
  MAX_PART_QUANTITY,
  MAX_PROJECT_WIP_LIMIT,
  MIN_DUE_YEAR,
  MIN_PROJECT_WIP_LIMIT,
  PROJECT_KINDS,
  PROJECT_STATUSES,
  activeProjects,
  addProjectStep,
  applyReturn,
  applyTransfer,
  createPart,
  createProject,
  daysUntilDate,
  defaultCreateStatus,
  findInventoryMatch,
  isBomExpandedByDefault,
  linkProjectToSpace,
  needsWipSwap,
  nextProjectStep,
  partStatus,
  planTransfer,
  projectProgress,
  projectsSchema,
  remainingQuantity,
  removeProjectStep,
  resolveProjectWipLimit,
  sortProjects,
  staleActiveDays,
  stepProgress,
  suggestInventory,
  swapActiveProject,
  toggleProjectStep,
  upcomingExamsWithin,
  upsertProject,
  type ExamLike,
  type Project,
  type ProjectKind,
  type ProjectPart,
  type ProjectStatus,
} from '../lib/projects';
import { today, type Course, type ProjectSpace } from '../lib/model';
import { createSpaceForProject } from '../lib/project-spaces';
import { useMediaQuery, usePhoneViewport } from '../lib/device';
import { INTL_LOCALES, useLocale, useT, LocalText } from '../i18n/index.ts';
import { SINGLE_COLUMN_QUERY, TWO_COLUMN_QUERY, revealInList, useListDetailPane } from '../notes/useListDetailPane';
import WrappingTitle from '../notes/WrappingTitle';
import ProjectStepsSection from './ProjectStepsSection';
import ProjectsListBar, { CREATE_FORM_ID, KIND_FILTER_ID } from './ProjectsListBar';
import { detailsSummary, firstActiveId } from './detail-view';
import WipSwapDialog from './WipSwapDialog';
import '../projects.css';
import '../projects-phone.css';

type ListView = 'open' | 'done' | 'archived';
type KindFilter = 'all' | ProjectKind;

type Props = {
  projects: readonly Project[];
  wipLimit?: number;
  onSaveWipLimit?: (limit: number) => Promise<boolean>;
  courses?: readonly Course[];
  exams?: readonly ExamLike[];
  todayDate?: string;
  nowMs?: number;
  /** Notlar & Fikirler proje alanları: projeye bağlanıp notları açmak için. */
  projectSpaces?: readonly ProjectSpace[];
  onOpenNotes?: (spaceId: string) => void;
  onAddToPlan?: (project: Project) => Promise<boolean>;
  inventoryClient: InventoryClient;
  readOnly?: boolean;
  saving?: boolean;
  initialInventory?: InventoryItem[];
  initialSelectedId?: string | null;
  onSaveProjects: (next: Project[], message: string) => Promise<boolean>;
  /** Proje + not alanı birlikte (oluştur & bağla) tek atomik kayıt; yoksa alan oluşturma kontrolleri gizlenir. */
  onSaveProjectsAndSpaces?: (projects: Project[], spaces: ProjectSpace[], message: string) => Promise<boolean>;
  onOpenInventory?: () => void;
  onNotice?: (message: string) => void;
};

type Adjustment = { itemId: string; delta: number };

const newId = () =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export default function ProjectsView({
  projects,
  wipLimit,
  onSaveWipLimit,
  courses = [],
  exams = [],
  todayDate,
  nowMs,
  projectSpaces = [],
  onOpenNotes,
  onAddToPlan,
  inventoryClient,
  readOnly = false,
  saving = false,
  initialInventory,
  initialSelectedId = null,
  onSaveProjects,
  onSaveProjectsAndSpaces,
  onOpenInventory,
  onNotice,
}: Props) {
  const t = useT();
  const tRef = useRef(t);
  tRef.current = t;
  const currentToday = todayDate ?? today();
  const currentNow = nowMs ?? Date.now();
  const resolvedLimit = resolveProjectWipLimit(wipLimit);

  const [items, setItems] = useState<InventoryItem[]>(initialInventory ?? []);
  const [loadingItems, setLoadingItems] = useState(initialInventory === undefined);
  const [error, setError] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId);
  const phone = usePhoneViewport();
  const singleColumn = useMediaQuery(SINGLE_COLUMN_QUERY) && !phone;
  const twoColumns = useMediaQuery(TWO_COLUMN_QUERY) && !phone;
  const { pane: mobilePane, showDetail, showList } = useListDetailPane(initialSelectedId ? 'detail' : 'list', singleColumn);
  const listRef = useRef<HTMLDivElement>(null);
  const [working, setWorking] = useState(false);
  const [newName, setNewName] = useState('');
  const [newKind, setNewKind] = useState<ProjectKind | ''>('');
  const [createWithSpace, setCreateWithSpace] = useState(false);
  // Notlar/Günüm'den tamamlanmış veya arşivli projeye atlanınca sol liste sekmesi sağdaki ayrıntıyla uyumlu açılır.
  const [listView, setListView] = useState<ListView>(() => {
    const status = initialSelectedId ? projects.find((p) => p.id === initialSelectedId)?.status : undefined;
    return status === 'done' ? 'done' : status === 'archived' ? 'archived' : 'open';
  });
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  // The create form and the kind filters open from buttons.
  const [createOpen, setCreateOpen] = useState(false);
  const [kindOpen, setKindOpen] = useState(false);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const createToggleRef = useRef<HTMLButtonElement>(null);
  const kindToggleRef = useRef<HTMLButtonElement>(null);
  const [swapTargetId, setSwapTargetId] = useState<string | null>(null);
  const [partName, setPartName] = useState('');
  const [partQty, setPartQty] = useState('1');
  const [linkedItemId, setLinkedItemId] = useState<string | null>(null);

  const itemsRef = useRef(items);
  itemsRef.current = items;
  const projectsRef = useRef(projects);
  projectsRef.current = projects;
  const spacesRef = useRef(projectSpaces);
  spacesRef.current = projectSpaces;
  const clientRef = useRef(inventoryClient);
  clientRef.current = inventoryClient;
  const workingRef = useRef(false);
  const pendingCacheRefreshRef = useRef(false);

  const busy = readOnly || saving || working;

  const loadItems = useCallback(async (signal?: AbortSignal) => {
    setLoadingItems(true);
    try {
      const list = await clientRef.current.list(signal);
      if (signal?.aborted) return;
      itemsRef.current = list;
      setItems(list);
    } catch (cause) {
      if (signal?.aborted) return;
      setError(cause instanceof Error ? cause.message : tRef.current('proj.inventoryLoadFailed'));
    } finally {
      if (!signal?.aborted) setLoadingItems(false);
    }
  }, []);

  const skipFirst = useRef(initialInventory !== undefined);
  useEffect(() => {
    if (skipFirst.current) {
      skipFirst.current = false;
      return;
    }
    const controller = new AbortController();
    void loadItems(controller.signal);
    return () => controller.abort();
  }, [loadItems]);

  const refreshFromCache = useCallback(() => {
    const reader = clientRef.current.readCache;
    if (!reader) return;
    void reader()
      .then((snap) => {
        if (workingRef.current) {
          pendingCacheRefreshRef.current = true;
          return;
        }
        itemsRef.current = snap.items;
        setItems(snap.items);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const sub = inventoryClient.subscribe;
    if (!sub) return;
    return sub(() => {
      if (workingRef.current) {
        pendingCacheRefreshRef.current = true;
        return;
      }
      refreshFromCache();
    });
  }, [inventoryClient, refreshFromCache]);

  function beginWork(): boolean {
    if (readOnly || saving || workingRef.current) return false;
    workingRef.current = true;
    setWorking(true);
    return true;
  }

  function endWork() {
    workingRef.current = false;
    setWorking(false);
    if (pendingCacheRefreshRef.current) {
      pendingCacheRefreshRef.current = false;
      refreshFromCache();
    }
  }

  const noProjects = projects.length === 0;
  // With no projects yet the form stays open, so the first one is easy to create.
  const showCreateForm = createOpen || noProjects;

  // Only the button opens the form through createFocusRef: an empty list must not pop up the keyboard.
  const createFocusRef = useRef(false);
  useEffect(() => {
    if (!createOpen || !createFocusRef.current) return;
    createFocusRef.current = false;
    nameInputRef.current?.focus();
  }, [createOpen]);

  function toggleCreate() {
    createFocusRef.current = !createOpen;
    setCreateOpen(!createOpen); // closing here keeps the draft; Cancel clears it
  }

  function resetCreateForm() {
    setNewName('');
    setNewKind('');
    setCreateWithSpace(false);
    setCreateOpen(false);
  }

  function cancelCreate() {
    resetCreateForm();
    createToggleRef.current?.focus();
  }

  function chooseKind(kind: KindFilter) {
    setKindFilter(kind);
    setKindOpen(false);
    kindToggleRef.current?.focus();
  }

  const sorted = useMemo(() => sortProjects(projects), [projects]);
  const activeList = useMemo(() => activeProjects(projects), [projects]);
  const wipFull = activeList.length >= resolvedLimit;
  const wipOver = activeList.length > resolvedLimit;
  const upcomingExams = useMemo(() => upcomingExamsWithin(exams, currentToday), [exams, currentToday]);
  const nearestExam = upcomingExams[0] ?? null;

  const selected = projects.find((p) => p.id === selectedId) ?? null;
  const swapTarget = swapTargetId ? projects.find((p) => p.id === swapTargetId) ?? null : null;

  function upsertItem(item: InventoryItem) {
    const list = itemsRef.current;
    const next = list.some((entry) => entry.id === item.id)
      ? list.map((entry) => (entry.id === item.id ? item : entry))
      : [...list, item];
    itemsRef.current = next;
    setItems(next);
  }

  async function adjustInventory(itemId: string, delta: number): Promise<number | null> {
    const current = itemsRef.current.find((entry) => entry.id === itemId);
    if (!current) return null;
    const quantity = Math.max(0, Math.min(MAX_QUANTITY, current.quantity + delta));
    const appliedDelta = quantity - current.quantity;
    if (appliedDelta === 0) return 0;
    const result = await clientRef.current.save({ ...current, quantity, updatedAt: Date.now() }, current.version);
    if (result.ok) {
      upsertItem(result.item);
      return appliedDelta;
    }
    if (result.conflict && result.serverItem) upsertItem(result.serverItem);
    setError(result.error);
    return null;
  }

  async function revert(adjustments: Adjustment[]) {
    let failed = false;
    for (const adj of [...adjustments].reverse()) {
      const undone = await adjustInventory(adj.itemId, -adj.delta);
      if (undone === null) failed = true;
    }
    if (failed) setError((prev) => prev || tRef.current('proj.inventoryLoadFailed'));
  }

  async function saveProjects(next: Project[], message: string, preserveError = false): Promise<boolean> {
    const parsed = projectsSchema.safeParse(next);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? t('proj.invalid'));
      return false;
    }
    if (!preserveError) setError('');
    return onSaveProjects(parsed.data, message);
  }

  async function withInventory(
    build: (adjust: (itemId: string, delta: number) => Promise<boolean>) => Promise<Project[] | null>,
    message: string,
    options: { alreadyLocked?: boolean; preserveError?: boolean } = {},
  ): Promise<boolean> {
    if (!options.alreadyLocked && !beginWork()) return false;
    const done: Adjustment[] = [];
    try {
      const next = await build(async (itemId, delta) => {
        if (delta === 0) return true;
        const applied = await adjustInventory(itemId, delta);
        if (applied === null) return false;
        if (applied !== 0) done.push({ itemId, delta: applied });
        return true;
      });
      if (!next) {
        await revert(done);
        return false;
      }
      const ok = await saveProjects(next, message, options.preserveError);
      if (!ok) {
        await revert(done);
        return false;
      }
      return true;
    } finally {
      if (!options.alreadyLocked) endWork();
    }
  }

  function transferParts(
    project: Project,
    parts: ProjectPart[],
    message?: string,
    options?: { alreadyLocked?: boolean; preserveError?: boolean },
  ) {
    return withInventory(
      async (adjust) => {
        let current = project;
        let changed = false;
        for (const part of parts) {
          const item = findInventoryMatch(part, itemsRef.current);
          const plan = planTransfer(part, item);
          if (!plan || !item) continue;
          if (!(await adjust(item.id, -plan.take))) return null;
          current = applyTransfer(current, part.id, item.id, plan, Date.now());
          changed = true;
        }
        return changed ? upsertProject(projectsRef.current, current) : null;
      },
      message ?? (parts.length === 1 ? t('proj.toastTransferred', { name: parts[0].name }) : t('proj.toastTransferredAll')),
      options,
    );
  }

  async function stockUpParts(project: Project, parts: ProjectPart[]) {
    let current = project;
    const bought = new Set<string>();
    let hadError = false;

    const byExisting = new Map<string, ProjectPart[]>();
    const unmatched: ProjectPart[] = [];
    for (const part of parts) {
      const item = findInventoryMatch(part, itemsRef.current);
      if (item) {
        const list = byExisting.get(item.id) ?? [];
        list.push(part);
        byExisting.set(item.id, list);
      } else {
        unmatched.push(part);
      }
    }

    for (const [itemId, group] of byExisting.entries()) {
      const item = itemsRef.current.find((entry) => entry.id === itemId);
      if (!item) continue;
      if (!item.reusable) {
        const totalNeed = group.reduce((sum, part) => sum + remainingQuantity(part), 0);
        const shortage = totalNeed - item.quantity;
        if (shortage > 0) {
          const applied = await adjustInventory(item.id, shortage);
          if (applied === null) {
            hadError = true;
            break;
          }
        }
      }
      for (const part of group) {
        current = { ...current, parts: current.parts.map((p) => (p.id === part.id ? { ...p, inventoryId: item.id } : p)) };
        bought.add(part.id);
      }
    }

    if (!hadError) {
      for (const part of unmatched) {
        const existingNow = findInventoryMatch(part, itemsRef.current);
        if (existingNow) {
          if (!existingNow.reusable) {
            const need = remainingQuantity(part);
            if (need > 0 && (await adjustInventory(existingNow.id, need)) === null) {
              hadError = true;
              break;
            }
          }
          current = { ...current, parts: current.parts.map((p) => (p.id === part.id ? { ...p, inventoryId: existingNow.id } : p)) };
          bought.add(part.id);
          continue;
        }
        const now = Date.now();
        const parsed = inventoryItemSchema.safeParse({
          id: newId(),
          name: part.name,
          category: guessCategory(part.name),
          spec: '',
          quantity: remainingQuantity(part),
          createdAt: now,
          updatedAt: now,
          version: 1,
        });
        if (!parsed.success) {
          setError(parsed.error.issues[0]?.message ?? tRef.current('proj.invalid'));
          hadError = true;
          break;
        }
        const result = await clientRef.current.save(parsed.data, 0);
        if (!result.ok) {
          setError(result.error);
          hadError = true;
          break;
        }
        upsertItem(result.item);
        current = { ...current, parts: current.parts.map((p) => (p.id === part.id ? { ...p, inventoryId: result.item.id } : p)) };
        bought.add(part.id);
      }
    }

    return { current, bought, hadError };
  }

  function buyParts(project: Project, parts: ProjectPart[]) {
    if (parts.length === 0 || !beginWork()) return;
    void (async () => {
      try {
        const { current, bought, hadError } = await stockUpParts(project, parts);
        if (bought.size === 0) return;
        await transferParts(
          current,
          current.parts.filter((p) => bought.has(p.id)),
          bought.size === 1 ? t('proj.toastBought', { name: parts[0].name }) : t('proj.toastBoughtAll', { count: bought.size }),
          { alreadyLocked: true, preserveError: hadError },
        );
      } finally {
        endWork();
      }
    })();
  }

  function returnPart(project: Project, part: ProjectPart, remove = false) {
    void withInventory(
      async (adjust) => {
        if (part.taken > 0 && part.inventoryId && itemsRef.current.some((i) => i.id === part.inventoryId)) {
          if (!(await adjust(part.inventoryId, part.taken))) return null;
        }
        const now = Date.now();
        const updated = remove
          ? { ...project, updatedAt: now, parts: project.parts.filter((p) => p.id !== part.id) }
          : applyReturn(project, part.id, now);
        return upsertProject(projectsRef.current, updated);
      },
      remove ? t('proj.toastPartRemoved') : t('proj.toastReturned', { name: part.name }),
    );
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = newName.trim();
    if (!name || !beginWork()) return;
    const status = defaultCreateStatus(projectsRef.current, resolvedLimit);
    const project = createProject(name, Date.now(), newId(), {
      status,
      kind: newKind || undefined,
    });
    try {
      const ok =
        createWithSpace && onSaveProjectsAndSpaces
          ? await saveWithSpace([project, ...projectsRef.current], project.id, t('proj.toastCreatedWithSpace'))
          : await saveProjects([project, ...projectsRef.current], t('proj.toastCreated'));
      if (ok) {
        resetCreateForm();
        setListView('open');
        setSelectedId(project.id);
        showDetail();
      }
    } finally {
      endWork();
    }
  }

  // Proje adı + türetilmiş kod/renkle not alanı oluşturup projeye bağlar; tek atomik kayıt.
  async function saveWithSpace(nextProjects: readonly Project[], projectId: string, message: string): Promise<boolean> {
    if (!onSaveProjectsAndSpaces) return false;
    try {
      const built = createSpaceForProject(nextProjects, spacesRef.current, projectId, Date.now());
      setError('');
      return await onSaveProjectsAndSpaces(built.projects, built.projectSpaces, message);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('proj.invalid'));
      return false;
    }
  }

  async function handleCreateSpace(project: Project) {
    if (!beginWork()) return;
    try {
      await saveWithSpace(projectsRef.current, project.id, t('proj.toastSpaceCreated', { name: project.name }));
    } finally {
      endWork();
    }
  }

  // 1:1: başka projeye bağlı alan seçilirse bağ bu projeye taşınır.
  async function handleSpace(project: Project, spaceId: string | null) {
    if (spaceId === null) {
      await updateProject(project, { spaceId: undefined }, t('proj.toastSaved'));
      return;
    }
    if (!beginWork()) return;
    try {
      const next = linkProjectToSpace(projectsRef.current, project.id, spaceId, Date.now());
      if (next !== projectsRef.current) await saveProjects(next, t('proj.toastSpaceLinked'));
    } finally {
      endWork();
    }
  }

  async function updateProject(project: Project, patch: Partial<Project>, message: string): Promise<boolean> {
    if (!beginWork()) return false;
    try {
      return await saveProjects(upsertProject(projectsRef.current, { ...project, ...patch, updatedAt: Date.now() }), message);
    } finally {
      endWork();
    }
  }

  function requestStatusChange(project: Project, nextStatus: ProjectStatus) {
    if (nextStatus === project.status) return;
    if (needsWipSwap(projectsRef.current, project.id, nextStatus, resolvedLimit)) {
      setSwapTargetId(project.id);
      return;
    }
    const toast = nextStatus === 'parked' ? t('proj.toastParked', { name: project.name }) : t('proj.toastSaved');
    void updateProject(project, { status: nextStatus }, toast);
  }

  async function handleWipSwap(parkId: string, parkNote: string) {
    if (!swapTarget || !beginWork()) return;
    try {
      const currentList = projectsRef.current;
      const liveTarget = currentList.find((p) => p.id === swapTarget.id);
      if (!liveTarget || liveTarget.status === 'active') {
        setSwapTargetId(null);
        onNotice?.(t('proj.swapStale'));
        return;
      }
      if (!needsWipSwap(currentList, liveTarget.id, 'active', resolvedLimit)) {
        const ok = await saveProjects(
          upsertProject(currentList, { ...liveTarget, status: 'active', updatedAt: Date.now() }),
          t('proj.toastSaved'),
        );
        if (ok) setSwapTargetId(null);
        return;
      }
      const livePark = currentList.find((p) => p.id === parkId && p.status === 'active');
      if (!livePark) {
        setSwapTargetId(null);
        onNotice?.(t('proj.swapStale'));
        return;
      }
      const next = swapActiveProject(currentList, liveTarget.id, livePark.id, parkNote, Date.now());
      const ok = await saveProjects(
        next,
        t('proj.toastSwapped', { parked: livePark.name, activated: liveTarget.name }),
      );
      if (ok) setSwapTargetId(null);
    } finally {
      endWork();
    }
  }

  async function handleWipOverride() {
    if (!swapTarget || !beginWork()) return;
    try {
      const liveTarget = projectsRef.current.find((p) => p.id === swapTarget.id);
      if (!liveTarget) {
        setSwapTargetId(null);
        onNotice?.(t('proj.swapStale'));
        return;
      }
      const next = upsertProject(projectsRef.current, { ...liveTarget, status: 'active', updatedAt: Date.now() });
      const ok = await saveProjects(next, t('proj.toastSaved'));
      if (ok) setSwapTargetId(null);
    } finally {
      endWork();
    }
  }

  async function handleWipLimitChange(nextLimit: number) {
    if (!onSaveWipLimit || busy) return;
    if (!beginWork()) return;
    try {
      await onSaveWipLimit(nextLimit);
    } finally {
      endWork();
    }
  }

  async function handleAddStep(project: Project, text: string): Promise<boolean> {
    if (!beginWork()) return false;
    try {
      const updated = addProjectStep(project, text, newId(), Date.now());
      return await saveProjects(upsertProject(projectsRef.current, updated), t('proj.toastStepAdded'));
    } finally {
      endWork();
    }
  }

  async function handleAddToPlan(project: Project): Promise<boolean> {
    if (!onAddToPlan || !beginWork()) return false;
    try {
      return await onAddToPlan(project);
    } finally {
      endWork();
    }
  }

  async function handleToggleStep(project: Project, stepId: string) {
    if (!beginWork()) return;
    try {
      const prevStep = project.steps?.find((s) => s.id === stepId);
      const updated = toggleProjectStep(project, stepId, Date.now());
      await saveProjects(
        upsertProject(projectsRef.current, updated),
        prevStep?.done ? t('proj.toastStepUndone') : t('proj.toastStepDone'),
      );
    } finally {
      endWork();
    }
  }

  async function handleRemoveStep(project: Project, stepId: string) {
    if (!beginWork()) return;
    try {
      const updated = removeProjectStep(project, stepId, Date.now());
      await saveProjects(upsertProject(projectsRef.current, updated), t('proj.toastStepRemoved'));
    } finally {
      endWork();
    }
  }

  async function handleAddPart(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || busy) return;
    const name = partName.trim();
    const qty = Number(partQty);
    if (!name) return;
    if (!Number.isInteger(qty) || qty < 1 || qty > MAX_PART_QUANTITY) {
      setError(t('proj.invalidQty'));
      return;
    }
    if (!beginWork()) return;
    const linked = linkedItemId && items.some((i) => i.id === linkedItemId) ? linkedItemId : null;
    const part = createPart(name, qty, newId(), linked);
    try {
      const ok = await saveProjects(
        upsertProject(projectsRef.current, { ...selected, parts: [...selected.parts, part], updatedAt: Date.now() }),
        t('proj.toastPartAdded'),
      );
      if (ok) {
        setPartName('');
        setPartQty('1');
        setLinkedItemId(null);
      }
    } finally {
      endWork();
    }
  }

  function handleDeleteProject(project: Project) {
    if (busy || workingRef.current) return;
    if (typeof confirm === 'function' && !confirm(t('proj.deleteConfirm', { name: project.name }))) return;
    const taken = project.parts.filter((p) => p.taken > 0 && p.inventoryId);
    const giveBack =
      taken.length > 0 && typeof confirm === 'function' ? confirm(t('proj.returnOnDelete', { count: taken.length })) : false;
    void withInventory(async (adjust) => {
      if (giveBack) {
        for (const part of taken) {
          if (!itemsRef.current.some((i) => i.id === part.inventoryId)) continue;
          if (!(await adjust(part.inventoryId!, part.taken))) return null;
        }
      }
      return projectsRef.current.filter((p) => p.id !== project.id);
    }, t('proj.toastDeleted')).then((ok) => {
      if (ok && selectedId === project.id) {
        setSelectedId(null);
        showList();
      }
    });
  }

  async function copyMissing(project: Project) {
    const lines = project.parts
      .filter((part) => {
        const status = partStatus(part, findInventoryMatch(part, items));
        return status === 'missing' || status === 'empty' || status === 'partial';
      })
      .map((part) => {
        const item = findInventoryMatch(part, items);
        const have = item && !item.reusable ? item.quantity : 0;
        return `${Math.max(1, remainingQuantity(part) - have)} × ${part.name}`;
      });
    if (lines.length === 0) return;
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      onNotice?.(t('proj.toastCopied', { count: lines.length }));
    } catch {
      setError(t('proj.copyFailed'));
    }
  }

  const suggestions = useMemo(
    () => (linkedItemId ? [] : suggestInventory(partName, items, 5)),
    [partName, items, linkedItemId],
  );
  const linkedItem = linkedItemId ? items.find((i) => i.id === linkedItemId) ?? null : null;

  const statusLabel: Record<ProjectStatus, string> = {
    active: t('proj.statusActive'),
    parked: t('proj.statusParked'),
    idea: t('proj.statusIdea'),
    done: t('proj.statusDone'),
    archived: t('proj.statusArchived'),
  };

  const kindLabel: Record<ProjectKind, string> = {
    school: t('proj.kindSchool'),
    hardware: t('proj.kindHardware'),
    software: t('proj.kindSoftware'),
    other: t('proj.kindOther'),
  };

  const viewCounts = useMemo(
    () => ({
      open: sorted.filter((p) => p.status === 'active' || p.status === 'parked' || p.status === 'idea').length,
      done: sorted.filter((p) => p.status === 'done').length,
      archived: sorted.filter((p) => p.status === 'archived').length,
    }),
    [sorted],
  );

  const visibleProjects = useMemo(() => {
    const byView = sorted.filter((p) => {
      if (listView === 'done') return p.status === 'done';
      if (listView === 'archived') return p.status === 'archived';
      return p.status === 'active' || p.status === 'parked' || p.status === 'idea';
    });
    if (kindFilter === 'all') return byView;
    return byView.filter((p) => (p.kind ?? 'other') === kindFilter);
  }, [sorted, listView, kindFilter]);

  // From 961px an empty detail pane wastes half the screen: show the first active project. Only once and only while
  // nothing was chosen, so a sync, a deletion or a filter never swaps the open project. Focus and scroll stay put.
  const preselectedRef = useRef(false);
  useLayoutEffect(() => {
    if (preselectedRef.current || !twoColumns) return;
    const id = selectedId ?? firstActiveId(visibleProjects);
    if (!id) return;
    preselectedRef.current = true;
    if (id !== selectedId) setSelectedId(id);
  }, [twoColumns, selectedId, visibleProjects]);

  // From 961px the list scrolls on its own: another view starts at its top, a project opened from elsewhere is shown.
  useLayoutEffect(() => {
    if (listRef.current) listRef.current.scrollTop = 0;
  }, [listView, kindFilter]);
  useLayoutEffect(() => revealInList(listRef.current, '.project-card.active'), [selectedId]);

  const openGroups: { status: ProjectStatus; title: string; list: Project[] }[] = useMemo(() => {
    if (listView !== 'open') return [];
    const groups: { status: ProjectStatus; title: string; list: Project[] }[] = [
      { status: 'active', title: t('proj.groupActive'), list: visibleProjects.filter((p) => p.status === 'active') },
      { status: 'parked', title: t('proj.groupParked'), list: visibleProjects.filter((p) => p.status === 'parked') },
      { status: 'idea', title: t('proj.groupIdea'), list: visibleProjects.filter((p) => p.status === 'idea') },
    ];
    return groups.filter((group) => group.list.length > 0);
  }, [listView, visibleProjects, t]);

  function formatDueLabel(dueDate: string): { label: string; tone: 'ok' | 'warn' } {
    const diff = daysUntilDate(dueDate, currentToday);
    if (diff < 0) return { label: t('proj.dueOverdue', { days: Math.abs(diff) }), tone: 'warn' };
    if (diff === 0) return { label: t('proj.dueToday'), tone: 'warn' };
    return { label: t('proj.dueInDays', { days: diff }), tone: diff <= 3 ? 'warn' : 'ok' };
  }

  function renderProjectItem(project: Project) {
    const { ready, total } = projectProgress(project);
    const missing = project.parts.filter(
      (part) => partStatus(part, findInventoryMatch(part, items)) === 'missing',
    ).length;
    const nextStep = nextProjectStep(project);
    const steps = stepProgress(project);
    const staleDays = staleActiveDays(project, currentNow);
    const showDue = Boolean(project.dueDate && project.status !== 'done' && project.status !== 'archived');
    const dueInfo = showDue && project.dueDate ? formatDueLabel(project.dueDate) : null;

    return (
      <li key={project.id} className="project-item">
        <button
          type="button"
          className={`project-card ${project.id === selected?.id ? 'active' : ''}`}
          data-project-id={project.id}
          data-status={project.status}
          data-kind={project.kind ?? 'other'}
          aria-current={project.id === selected?.id ? 'true' : undefined}
          onClick={() => {
            setSelectedId(project.id);
            showDetail();
            setPartName('');
            setLinkedItemId(null);
          }}
        >
          <span className="project-card-top">
            <strong>{project.name}</strong>
            <span className="project-card-badges">
              {project.kind && (
                <span className="project-kind-pill" data-kind={project.kind}>
                  {kindLabel[project.kind]}
                </span>
              )}
              {dueInfo && (
                <span className="project-due-pill" data-tone={dueInfo.tone}>
                  {dueInfo.label}
                </span>
              )}
              {(project.status === 'done' || project.status === 'archived') && (
                <span className="project-status-pill" data-status={project.status}>
                  {statusLabel[project.status]}
                </span>
              )}
            </span>
          </span>
          {nextStep ? (
            <span className="project-card-next">
              <span className="project-card-next-label">{t('proj.nextStepPrefix')}</span> {nextStep.text}
            </span>
          ) : project.status === 'parked' && project.parkNote ? (
            <span className="project-card-park-note">{project.parkNote}</span>
          ) : null}
          <span className="project-card-meta">
            {steps.total > 0 && <span>{t('proj.stepsProgress', { done: steps.done, total: steps.total })}</span>}
            {total > 0 ? (
              <span>{t('proj.progress', { ready, total })}</span>
            ) : steps.total === 0 ? (
              <span>{t('proj.noParts')}</span>
            ) : null}
            {missing > 0 && <span className="project-card-missing">{t('proj.missingCount', { count: missing })}</span>}
          </span>
          {(steps.total > 0 || total > 0) && (
            <span className="project-progress" aria-hidden="true">
              <span
                style={{
                  width: `${Math.round(
                    ((steps.total > 0 ? steps.done : ready) / (steps.total > 0 ? steps.total : total)) * 100,
                  )}%`,
                }}
              />
            </span>
          )}
        </button>
        {staleDays !== null && (
          <div className="project-stale-bar" data-testid={`project-stale-${project.id}`}>
            <span>{t('proj.staleBadge', { days: staleDays })}</span>
            <button
              type="button"
              className="text-button"
              data-park-stale={project.id}
              disabled={busy}
              onClick={() => requestStatusChange(project, 'parked')}
            >
              <PauseCircle size={13} aria-hidden="true" />
              {t('proj.staleParkAction')}
            </button>
          </div>
        )}
      </li>
    );
  }

  const detail = selected ? (
    <ProjectDetail
      key={selected.id}
      phone={phone}
      project={selected}
      items={items}
      courses={courses}
      loadingItems={loadingItems}
      busy={busy}
      statusLabel={statusLabel}
      kindLabel={kindLabel}
      partName={partName}
      partQty={partQty}
      linkedItem={linkedItem}
      suggestions={suggestions}
      onBack={() => showList()}
      onRename={(name) => {
        if (name.trim() && name.trim() !== selected.name) void updateProject(selected, { name: name.trim() }, t('proj.toastSaved'));
      }}
      onNote={(note) => {
        if (note !== selected.note) void updateProject(selected, { note }, t('proj.toastSaved'));
      }}
      onStatus={(status) => requestStatusChange(selected, status)}
      onKind={(kind) =>
        void updateProject(
          selected,
          { kind: kind || undefined, courseId: kind === 'school' ? selected.courseId : undefined },
          t('proj.toastSaved'),
        )
      }
      onCourse={(courseId) => void updateProject(selected, { courseId: courseId || undefined }, t('proj.toastSaved'))}
      onDueDate={(dueDate) => updateProject(selected, { dueDate: dueDate || undefined }, t('proj.toastSaved'))}
      onLocation={(location) => {
        const clean = location.trim() || undefined;
        if (clean !== selected.location) void updateProject(selected, { location: clean }, t('proj.toastSaved'));
      }}
      onParkNote={(parkNote) => {
        const clean = parkNote.trim() || undefined;
        if (clean !== selected.parkNote) void updateProject(selected, { parkNote: clean }, t('proj.toastSaved'));
      }}
      onAddStep={(text) => handleAddStep(selected, text)}
      onToggleStep={(stepId) => void handleToggleStep(selected, stepId)}
      onRemoveStep={(stepId) => void handleRemoveStep(selected, stepId)}
      onAddToPlan={onAddToPlan ? () => void handleAddToPlan(selected) : undefined}
      spaces={projectSpaces}
      allProjects={projects}
      onSpace={(spaceId) => void handleSpace(selected, spaceId)}
      onCreateSpace={onSaveProjectsAndSpaces ? () => void handleCreateSpace(selected) : undefined}
      onOpenNotes={onOpenNotes}
      onPartName={(value) => {
        setPartName(value);
        setLinkedItemId(null);
      }}
      onPartQty={setPartQty}
      onPickSuggestion={(item) => {
        setPartName(item.name);
        setLinkedItemId(item.id);
      }}
      onClearLink={() => setLinkedItemId(null)}
      onAddPart={handleAddPart}
      onTransfer={(parts) => transferParts(selected, parts)}
      onBuy={(parts) => buyParts(selected, parts)}
      onReturn={(part) => returnPart(selected, part)}
      onRemovePart={(part) => returnPart(selected, part, true)}
      onCopyMissing={() => void copyMissing(selected)}
      onDelete={() => handleDeleteProject(selected)}
      onOpenInventory={onOpenInventory}
    />
  ) : projects.length > 0 ? (
    <section className="card projects-detail projects-detail-empty">
      <Empty>{t('proj.selectPrompt')}</Empty>
    </section>
  ) : null;

  const kindTabs = (
    <div
      id={KIND_FILTER_ID}
      className="projects-kind-tabs"
      role="group"
      aria-label={t('proj.kindLabel')}
    >
      {(['all', ...PROJECT_KINDS] as const).map((kind) => (
        <button
          key={kind}
          type="button"
          aria-pressed={kindFilter === kind}
          className={`projects-kind-filter ${kindFilter === kind ? 'is-active' : ''}`}
          data-kind-filter={kind}
          onClick={() => chooseKind(kind)}
        >
          {kind === 'all' ? t('proj.kindAll') : kindLabel[kind]}
        </button>
      ))}
    </div>
  );

  return (
    <div className={phone ? 'projects-shell projects-phone' : 'projects-shell'} data-testid="projects-view">
      {error && (
        <div className="error-banner" role="alert">
          <span><LocalText text={error} /></span>
          <button type="button" className="icon-button" aria-label={t('proj.dismissError')} onClick={() => setError('')}>
            <X size={16} />
          </button>
        </div>
      )}

      <section className="card projects-focus-bar" data-testid="projects-focus-bar">
        <div className="projects-focus-row">
          <div className="projects-focus-meter">
            <span
              className="projects-wip-pill"
              data-tone={wipOver ? 'warn' : 'ok'}
              data-testid="projects-wip-badge"
            >
              {wipOver
                ? t('proj.focusOver', { active: activeList.length, limit: resolvedLimit })
                : t('proj.focusCount', { active: activeList.length, limit: resolvedLimit })}
            </span>
          </div>
          {onSaveWipLimit && (
            <label className="projects-wip-control">
              <span>{t('proj.wipLimitLabel')}</span>
              <select
                value={resolvedLimit}
                aria-label={t('proj.wipLimitLabel')}
                data-testid="projects-wip-select"
                disabled={busy}
                onChange={(event) => void handleWipLimitChange(Number(event.target.value))}
              >
                {Array.from(
                  { length: MAX_PROJECT_WIP_LIMIT - MIN_PROJECT_WIP_LIMIT + 1 },
                  (_, index) => MIN_PROJECT_WIP_LIMIT + index,
                ).map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {nearestExam && (
          <p className="projects-exam-banner" data-testid="projects-exam-warning">
            <AlertTriangle size={15} aria-hidden="true" />
            <span>
              {nearestExam.daysLeft === 0
                ? t('proj.examWarnToday', { label: nearestExam.label })
                : t('proj.examWarnDays', { days: nearestExam.daysLeft, label: nearestExam.label })}
            </span>
          </p>
        )}
      </section>

      <div
        className={`projects-workspace ${detail ? '' : 'is-single'}`}
        data-mobile-pane={selected ? mobilePane : 'list'}
      >
        <section className="card projects-list-pane" aria-label={t('proj.listLabel')}>
          {!noProjects && (
            <ProjectsListBar
              createOpen={createOpen}
              createDisabled={busy && !createOpen}
              onToggleCreate={toggleCreate}
              createRef={createToggleRef}
              kindOpen={kindOpen}
              kind={kindFilter === 'all' ? null : kindLabel[kindFilter]}
              onToggleKind={() => setKindOpen((open) => !open)}
              kindRef={kindToggleRef}
            />
          )}
          {!noProjects && kindOpen && kindTabs}
          {showCreateForm && (
            <>
              <form id={CREATE_FORM_ID} className="projects-new" onSubmit={(event) => void handleCreate(event)}>
                <input
                  ref={nameInputRef}
                  value={newName}
                  maxLength={60}
                  placeholder={t('proj.newPlaceholder')}
                  aria-label={t('proj.newPlaceholder')}
                  disabled={busy}
                  onChange={(event) => {
                    setNewName(event.target.value);
                    // Keeps a started draft on screen if a sync brings in projects meanwhile.
                    if (noProjects) setCreateOpen(true);
                  }}
                />
                <select
                  className="projects-new-kind"
                  value={newKind}
                  aria-label={t('proj.kindLabel')}
                  disabled={busy}
                  onChange={(event) => setNewKind(event.target.value as ProjectKind | '')}
                >
                  <option value="">{t('proj.kindLabel')}</option>
                  {PROJECT_KINDS.map((kind) => (
                    <option key={kind} value={kind}>
                      {kindLabel[kind]}
                    </option>
                  ))}
                </select>
                <button type="submit" className="button primary" disabled={busy || !newName.trim()} data-testid="project-create-btn">
                  {wipFull ? <Lightbulb size={16} aria-hidden="true" /> : <FolderPlus size={16} aria-hidden="true" />}
                  <span>{wipFull ? t('proj.createIdea') : t('proj.create')}</span>
                </button>
                {onSaveProjectsAndSpaces && (
                  <label className="projects-new-space">
                    <input
                      type="checkbox"
                      checked={createWithSpace}
                      disabled={busy}
                      data-testid="project-create-with-space"
                      onChange={(event) => setCreateWithSpace(event.target.checked)}
                    />
                    <span>{t('proj.createWithSpace')}</span>
                  </label>
                )}
                {!noProjects && (
                  <button
                    type="button"
                    className="text-button projects-new-cancel"
                    disabled={saving || working}
                    data-testid="project-create-cancel"
                    onClick={cancelCreate}
                  >
                    {t('proj.cancel')}
                  </button>
                )}
              </form>
              {wipFull && (
                <p className="projects-wip-hint" data-testid="projects-wip-idea-hint">
                  {t('proj.newAsIdeaHint')}
                </p>
              )}
            </>
          )}

          {projects.length > 0 && (
            <div className="projects-filters">
              <div className="projects-view-tabs" role="group" aria-label={t('proj.listLabel')}>
                {(['open', 'done', 'archived'] as const).map((view) => (
                  <button
                    key={view}
                    type="button"
                    aria-pressed={listView === view}
                    className={`projects-filter-pill ${listView === view ? 'is-active' : ''}`}
                    data-view-tab={view}
                    onClick={() => setListView(view)}
                  >
                    {view === 'open' ? t('proj.viewOpen') : view === 'done' ? t('proj.viewDone') : t('proj.viewArchived')}
                    <span>{viewCounts[view]}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div ref={listRef} className="projects-list-scroll">
            {sorted.length === 0 ? (
              <Empty>{t('proj.emptyAll')}</Empty>
            ) : visibleProjects.length === 0 ? (
              <Empty>{t('proj.emptyFilter')}</Empty>
            ) : listView === 'open' ? (
              <div className="projects-groups">
                {openGroups.map((group) => (
                  <div key={group.status} className="projects-group" data-group={group.status}>
                    <h4 className="projects-group-title">
                      <span>{group.title}</span>
                      <small>{group.list.length}</small>
                    </h4>
                    <ul className="projects-list">{group.list.map(renderProjectItem)}</ul>
                  </div>
                ))}
              </div>
            ) : (
              <ul className="projects-list">{visibleProjects.map(renderProjectItem)}</ul>
            )}
          </div>
        </section>
        {detail}
      </div>

      {swapTarget && (
        <WipSwapDialog
          target={swapTarget}
          activeList={activeList}
          wipLimit={resolvedLimit}
          busy={busy}
          onSwap={(parkId, parkNote) => void handleWipSwap(parkId, parkNote)}
          onOverride={() => void handleWipOverride()}
          onCancel={() => setSwapTargetId(null)}
        />
      )}
    </div>
  );
}

type DetailProps = {
  /** Phones keep every field open above the steps. */
  phone: boolean;
  project: Project;
  items: InventoryItem[];
  courses: readonly Course[];
  loadingItems: boolean;
  busy: boolean;
  statusLabel: Record<ProjectStatus, string>;
  kindLabel: Record<ProjectKind, string>;
  partName: string;
  partQty: string;
  linkedItem: InventoryItem | null;
  suggestions: InventoryItem[];
  onBack: () => void;
  onRename: (name: string) => void;
  onNote: (note: string) => void;
  onStatus: (status: ProjectStatus) => void;
  onKind: (kind: ProjectKind | '') => void;
  onCourse: (courseId: string) => void;
  onDueDate: (dueDate: string) => Promise<boolean>;
  onLocation: (location: string) => void;
  onParkNote: (parkNote: string) => void;
  onAddStep: (text: string) => Promise<boolean>;
  onToggleStep: (stepId: string) => void;
  onRemoveStep: (stepId: string) => void;
  onAddToPlan?: () => void;
  spaces: readonly ProjectSpace[];
  allProjects: readonly Project[];
  onSpace: (spaceId: string | null) => void;
  onCreateSpace?: () => void;
  onOpenNotes?: (spaceId: string) => void;
  onPartName: (value: string) => void;
  onPartQty: (value: string) => void;
  onPickSuggestion: (item: InventoryItem) => void;
  onClearLink: () => void;
  onAddPart: (event: FormEvent<HTMLFormElement>) => void;
  onTransfer: (parts: ProjectPart[]) => void;
  onBuy: (parts: ProjectPart[]) => void;
  onReturn: (part: ProjectPart) => void;
  onRemovePart: (part: ProjectPart) => void;
  onCopyMissing: () => void;
  onDelete: () => void;
  onOpenInventory?: () => void;
};

function ProjectDetail({
  phone,
  project,
  items,
  courses,
  loadingItems,
  busy,
  statusLabel,
  kindLabel,
  partName,
  partQty,
  linkedItem,
  suggestions,
  onBack,
  onRename,
  onNote,
  onStatus,
  onKind,
  onCourse,
  onDueDate,
  onLocation,
  onParkNote,
  onAddStep,
  onToggleStep,
  onRemoveStep,
  onAddToPlan,
  spaces,
  allProjects,
  onSpace,
  onCreateSpace,
  onOpenNotes,
  onPartName,
  onPartQty,
  onPickSuggestion,
  onClearLink,
  onAddPart,
  onTransfer,
  onBuy,
  onReturn,
  onRemovePart,
  onCopyMissing,
  onDelete,
  onOpenInventory,
}: DetailProps) {
  const t = useT();
  const intl = INTL_LOCALES[useLocale().locale];
  const [name, setName] = useState(project.name);
  const [note, setNote] = useState(project.note);
  const [dueDate, setDueDate] = useState(project.dueDate ?? '');
  const [parkNote, setParkNote] = useState(project.parkNote ?? '');
  const [location, setLocation] = useState(project.location ?? '');
  const [bomOpen, setBomOpen] = useState(() => isBomExpandedByDefault(project));

  useEffect(() => setName(project.name), [project.name]);
  useEffect(() => setNote(project.note), [project.note]);
  useEffect(() => setDueDate(project.dueDate ?? ''), [project.dueDate]);
  useEffect(() => setParkNote(project.parkNote ?? ''), [project.parkNote]);
  useEffect(() => setLocation(project.location ?? ''), [project.location]);
  useEffect(() => {
    if (isBomExpandedByDefault(project)) setBomOpen(true);
  }, [project.kind, project.parts.length]);

  const rows = project.parts.map((part) => {
    const item = findInventoryMatch(part, items);
    return { part, item, status: partStatus(part, item), plan: planTransfer(part, item) };
  });
  const transferable = rows.filter((row) => row.plan).map((row) => row.part);
  const missingParts = rows
    .filter((row) => row.status === 'missing' || row.status === 'empty' || row.status === 'partial')
    .map((row) => row.part);
  const missingCount = missingParts.length;
  const { ready, total } = projectProgress(project);
  const visibleSpaces = spaces.filter((space) => !space.archived || space.id === project.spaceId);
  const linkedSpace = project.spaceId ? (spaces.find((space) => space.id === project.spaceId) ?? null) : null;
  const visibleCourses = courses.filter((course) => !course.archived || course.id === project.courseId);
  const showCourseField = (project.kind === 'school' || Boolean(project.courseId)) && visibleCourses.length > 0;
  const typed = partName.trim();

  const openNotesButton = linkedSpace && onOpenNotes && (
    <button
      type="button"
      className="text-button"
      data-testid="project-open-notes"
      onClick={() => onOpenNotes(linkedSpace.id)}
    >
      <NotebookText size={14} aria-hidden="true" />
      {t('proj.openNotes', { name: linkedSpace.name })}
    </button>
  );
  const steps = (
    <ProjectStepsSection
      key="steps"
      project={project}
      busy={busy}
      onAddStep={onAddStep}
      onToggleStep={onToggleStep}
      onRemoveStep={onRemoveStep}
      onAddToPlan={onAddToPlan}
    />
  );
  const fields = (
    <>
      <div className="projects-meta-grid">
        <label className="projects-meta-field">
          <span>{t('proj.kindLabel')}</span>
          <select
            value={project.kind ?? ''}
            aria-label={t('proj.kindLabel')}
            data-testid="project-kind-select"
            disabled={busy}
            onChange={(event) => onKind(event.target.value as ProjectKind | '')}
          >
            <option value="">{t('proj.kindOther')}</option>
            {PROJECT_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {kindLabel[kind]}
              </option>
            ))}
          </select>
        </label>

        {showCourseField && (
          <label className="projects-meta-field">
            <span>{t('proj.courseLabel')}</span>
            <select
              value={project.courseId ?? ''}
              aria-label={t('proj.courseLabel')}
              data-testid="project-course-select"
              disabled={busy}
              onChange={(event) => onCourse(event.target.value)}
            >
              <option value="">{t('proj.courseNone')}</option>
              {visibleCourses.map((course) => (
                <option key={course.id} value={course.id}>
                  {course.code} · {course.name}
                </option>
              ))}
            </select>
          </label>
        )}

        <label className="projects-meta-field">
          <span>
            <CalendarClock size={12} aria-hidden="true" /> {t('proj.dueDateLabel')}
          </span>
          <input
            type="date"
            min={`${MIN_DUE_YEAR}-01-01`}
            max={`${MAX_DUE_YEAR}-12-31`}
            value={dueDate}
            aria-label={t('proj.dueDateLabel')}
            data-testid="project-due-input"
            disabled={busy}
            onChange={(event) => setDueDate(event.target.value)}
            onBlur={() => {
              const saved = project.dueDate ?? '';
              if (dueDate === saved) return;
              // Kayıt reddedilirse (ör. 2000–2100 dışı yıl) alan kayıtlı değere döner; ekran ile veri ayrışmaz.
              void onDueDate(dueDate).then((ok) => {
                if (!ok) setDueDate(saved);
              });
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur();
            }}
          />
        </label>

        <label className="projects-meta-field projects-meta-wide">
          <span>
            <FolderOpen size={12} aria-hidden="true" /> {t('proj.locationLabel')}
          </span>
          <input
            value={location}
            maxLength={240}
            placeholder={t('proj.locationPlaceholder')}
            aria-label={t('proj.locationLabel')}
            data-testid="project-location-input"
            disabled={busy}
            onChange={(event) => setLocation(event.target.value)}
            onBlur={() => onLocation(location)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur();
            }}
          />
        </label>
      </div>

      <label className={`projects-park-box ${project.status === 'parked' ? 'is-parked' : ''}`}>
        <span>{t('proj.parkNoteLabel')}</span>
        <input
          value={parkNote}
          maxLength={300}
          placeholder={t('proj.parkNotePlaceholder')}
          aria-label={t('proj.parkNoteLabel')}
          data-testid="project-park-note-input"
          disabled={busy}
          onChange={(event) => setParkNote(event.target.value)}
          onBlur={() => onParkNote(parkNote)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
          }}
        />
      </label>

      <textarea
        className="projects-note"
        rows={2}
        maxLength={1000}
        value={note}
        placeholder={t('proj.notePlaceholder')}
        aria-label={t('proj.notePlaceholder')}
        disabled={busy}
        onChange={(event) => setNote(event.target.value)}
        onBlur={() => onNote(note)}
      />

      <div className="projects-space-row" data-testid="project-space-row">
        {visibleSpaces.length > 0 ? (
          <label className="projects-space-label">
            <span>{t('proj.spaceLabel')}</span>
            <select
              value={linkedSpace ? linkedSpace.id : ''}
              disabled={busy}
              data-testid="project-space-select"
              onChange={(event) => onSpace(event.target.value || null)}
            >
              <option value="">{t('proj.spaceNone')}</option>
              {visibleSpaces.map((space) => {
                const owner = allProjects.find((p) => p.id !== project.id && p.spaceId === space.id);
                const label = `${space.code} · ${space.name}`;
                return (
                  <option key={space.id} value={space.id}>
                    {owner ? t('proj.spaceLinkedOther', { space: label, project: owner.name }) : label}
                  </option>
                );
              })}
            </select>
          </label>
        ) : (
          <span className="projects-space-label">
            <span>{t('proj.spaceLabel')}</span>
            <span>{t('proj.spaceNone')}</span>
          </span>
        )}
        {!linkedSpace && onCreateSpace && (
          <button
            type="button"
            className="text-button"
            disabled={busy}
            data-testid="project-create-space"
            onClick={onCreateSpace}
          >
            <Plus size={14} aria-hidden="true" />
            {t('proj.createSpace')}
          </button>
        )}
        {phone && openNotesButton}
      </div>
    </>
  );
  const summary = detailsSummary([
    project.kind && kindLabel[project.kind],
    project.dueDate &&
      new Date(`${project.dueDate}T12:00:00`).toLocaleDateString(intl, { day: 'numeric', month: 'short', year: 'numeric' }),
    linkedSpace?.name,
    project.parkNote,
    project.note,
  ]);

  return (
    <section className="card projects-detail" aria-label={project.name}>
      <button type="button" className="text-button projects-back" onClick={onBack}>
        <ArrowLeft size={16} aria-hidden="true" />
        {t('proj.back')}
      </button>
      <div className="projects-detail-head">
        <WrappingTitle
          wrap={!phone}
          className="projects-title-input"
          value={name}
          maxLength={60}
          label={t('proj.nameLabel')}
          disabled={busy}
          onChange={setName}
          onBlur={() => onRename(name)}
          onEnter={(field) => field.blur()}
        />
        <select
          className="projects-status-select"
          value={project.status}
          aria-label={t('proj.statusLabel')}
          data-testid="project-status-select"
          disabled={busy}
          onChange={(event) => onStatus(event.target.value as ProjectStatus)}
        >
          {PROJECT_STATUSES.map((status) => (
            <option key={status} value={status}>
              {statusLabel[status]}
            </option>
          ))}
        </select>
      </div>

      {/* Keys keep a half-written step when the window crosses the phone width. The field drafts live in this component. */}
      {phone
        ? [<Fragment key="fields">{fields}</Fragment>, steps]
        : [
            steps,
            <details key="fields" className="projects-more" data-testid="project-more-details">
              <summary className="projects-more-summary">
                <ChevronRight size={15} aria-hidden="true" />
                <span>{t('proj.details')}</span>
                {summary && <span className="projects-more-preview">{summary}</span>}
              </summary>
              <div className="projects-more-body">{fields}</div>
            </details>,
          ]}

      <details
        className="projects-bom-details"
        data-testid="project-bom-details"
        open={bomOpen}
        onToggle={(event) => setBomOpen(event.currentTarget.open)}
      >
        <summary className="projects-bom-summary">
          {!phone && <ChevronRight size={15} aria-hidden="true" />}
          <span>{total > 0 ? t('proj.bomToggle') : t('proj.bomToggleEmpty')}</span>
          {total > 0 && <span className="projects-parts-count">{t('proj.progress', { ready, total })}</span>}
        </summary>

        <div className="projects-parts-head">
          <h3>
            {t('proj.partsHeading')}
            {total > 0 && <span className="projects-parts-count">{t('proj.progress', { ready, total })}</span>}
          </h3>
          <div className="projects-parts-actions">
            {missingCount > 0 && (
              <button type="button" className="text-button" onClick={onCopyMissing} title={t('proj.copyMissingHint')}>
                <ClipboardCopy size={14} aria-hidden="true" />
                {t('proj.copyMissing')}
              </button>
            )}
            {missingCount > 1 && (
              <button
                type="button"
                className="button secondary"
                data-testid="project-buy-all"
                title={t('proj.buyHint')}
                disabled={busy}
                onClick={() => onBuy(missingParts)}
              >
                <ShoppingCart size={15} aria-hidden="true" />
                {t('proj.buyAll', { count: missingCount })}
              </button>
            )}
            {transferable.length > 1 && (
              <button
                type="button"
                className="button secondary"
                data-testid="project-transfer-all"
                disabled={busy}
                onClick={() => onTransfer(transferable)}
              >
                <ArrowRightLeft size={15} aria-hidden="true" />
                {t('proj.transferAll', { count: transferable.length })}
              </button>
            )}
          </div>
        </div>

        <form className="projects-add-part" onSubmit={onAddPart}>
          <div className="projects-add-row">
            <input
              className="projects-part-input"
              value={partName}
              maxLength={80}
              placeholder={t('proj.partPlaceholder')}
              aria-label={t('proj.partPlaceholder')}
              autoComplete="off"
              disabled={busy}
              onChange={(event) => onPartName(event.target.value)}
            />
            <input
              className="projects-qty-input"
              type="number"
              inputMode="numeric"
              min={1}
              max={MAX_PART_QUANTITY}
              value={partQty}
              aria-label={t('proj.qtyLabel')}
              disabled={busy}
              onChange={(event) => onPartQty(event.target.value)}
            />
            <button type="submit" className="button primary" disabled={busy || !typed} data-testid="project-add-part">
              <Plus size={16} aria-hidden="true" />
              <span>{t('proj.addPart')}</span>
            </button>
          </div>
          {linkedItem ? (
            <p className="projects-hint is-linked">
              <PackageCheck size={14} aria-hidden="true" />
              {t('proj.linked', { name: linkedItem.spec ? `${linkedItem.name} · ${linkedItem.spec}` : linkedItem.name, qty: linkedItem.quantity })}
              <button type="button" className="text-button" onClick={onClearLink}>
                {t('proj.unlink')}
              </button>
            </p>
          ) : typed.length >= 2 && !loadingItems ? (
            suggestions.length > 0 ? (
              <ul className="projects-suggestions" aria-label={t('proj.suggestionsLabel')}>
                {suggestions.map((item) => (
                  <li key={item.id}>
                    <button type="button" className="projects-suggestion" onClick={() => onPickSuggestion(item)}>
                      <span className="projects-suggestion-name">
                        {item.name}
                        {item.spec && <small>{item.spec}</small>}
                      </span>
                      <span className="projects-chip" data-tone={item.quantity > 0 || item.reusable ? 'ok' : 'warn'}>
                        {item.reusable
                          ? t('proj.inStockReusable')
                          : item.quantity > 0
                            ? t('proj.inStock', { qty: item.quantity })
                            : t('proj.outOfStock')}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="projects-hint" data-testid="project-not-in-inventory">
                <Boxes size={14} aria-hidden="true" />
                {t('proj.notInInventory')}
              </p>
            )
          ) : null}
        </form>

        {rows.length === 0 ? (
          <Empty>{t('proj.emptyParts')}</Empty>
        ) : (
          <ul className="projects-parts">
            {rows.map(({ part, item, status, plan }) => (
              <li key={part.id} className="projects-part" data-part-status={status} data-part-id={part.id}>
                <div className="projects-part-main">
                  <span className="projects-part-name">
                    <span className="projects-part-qty">{part.quantity}×</span> {part.name}
                  </span>
                  {item && item.name !== part.name && status !== 'missing' && (
                    <small className="projects-part-linked">→ {item.spec ? `${item.name} · ${item.spec}` : item.name}</small>
                  )}
                </div>
                <div className="projects-part-side">
                  <span className="projects-chip" data-tone={status === 'ready' || status === 'available' ? 'ok' : status === 'partial' ? 'warn' : 'missing'}>
                    {status === 'ready' && (
                      <>
                        <Check size={13} aria-hidden="true" />
                        {t('proj.inProject')}
                      </>
                    )}
                    {status === 'available' &&
                      (item?.reusable ? t('proj.inStockReusable') : t('proj.inStock', { qty: item?.quantity ?? 0 }))}
                    {status === 'partial' && t('proj.partialStock', { qty: item?.quantity ?? 0 })}
                    {status === 'empty' && t('proj.outOfStock')}
                    {status === 'missing' && t('proj.missing')}
                  </span>
                  {plan && (
                    <button
                      type="button"
                      className="button primary projects-transfer"
                      data-transfer={part.id}
                      disabled={busy}
                      onClick={() => onTransfer([part])}
                    >
                      <ArrowRightLeft size={14} aria-hidden="true" />
                      {status === 'partial' ? t('proj.transferSome', { count: plan.allocate }) : t('proj.transfer')}
                    </button>
                  )}
                  {(status === 'missing' || status === 'empty' || status === 'partial') && (
                    <button
                      type="button"
                      className="button secondary projects-buy"
                      data-buy={part.id}
                      title={t('proj.buyHint')}
                      disabled={busy}
                      onClick={() => onBuy([part])}
                    >
                      <ShoppingCart size={14} aria-hidden="true" />
                      {t('proj.buy')}
                    </button>
                  )}
                  {part.allocated > 0 && status !== 'ready' && (
                    <span className="projects-part-allocated">{t('proj.allocated', { count: part.allocated })}</span>
                  )}
                  {part.allocated > 0 && (
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={t('proj.returnPart', { name: part.name })}
                      title={t('proj.returnPart', { name: part.name })}
                      disabled={busy}
                      onClick={() => onReturn(part)}
                    >
                      <RotateCcw size={15} aria-hidden="true" />
                    </button>
                  )}
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={t('proj.removePart', { name: part.name })}
                    disabled={busy}
                    onClick={() => onRemovePart(part)}
                  >
                    <X size={15} aria-hidden="true" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </details>

      <div className="projects-detail-foot">
        {!phone && openNotesButton}
        {onOpenInventory && (
          <button type="button" className="text-button" onClick={onOpenInventory}>
            <Boxes size={14} aria-hidden="true" />
            {t('proj.openInventory')}
          </button>
        )}
        <button type="button" className="text-button danger" disabled={busy} onClick={onDelete}>
          <Trash2 size={14} aria-hidden="true" />
          {t('proj.delete')}
        </button>
      </div>
    </section>
  );
}
