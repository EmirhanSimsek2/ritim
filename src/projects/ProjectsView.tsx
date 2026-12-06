import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowRightLeft,
  Boxes,
  Check,
  ClipboardCopy,
  FolderPlus,
  NotebookText,
  PackageCheck,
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
  MAX_PART_QUANTITY,
  applyReturn,
  applyTransfer,
  createPart,
  createProject,
  findInventoryMatch,
  partStatus,
  planTransfer,
  projectProgress,
  projectsSchema,
  remainingQuantity,
  sortProjects,
  suggestInventory,
  upsertProject,
  type Project,
  type ProjectPart,
  type ProjectStatus,
} from '../lib/projects';
import type { ProjectSpace } from '../lib/model';
import { useT, LocalText } from '../i18n/index.ts';
import '../projects.css';

type Props = {
  projects: readonly Project[];
  /** Notlar & Fikirler proje alanları: projeye bağlanıp notları açmak için. */
  projectSpaces?: readonly ProjectSpace[];
  onOpenNotes?: (spaceId: string) => void;
  inventoryClient: InventoryClient;
  readOnly?: boolean;
  saving?: boolean;
  initialInventory?: InventoryItem[];
  initialSelectedId?: string | null;
  onSaveProjects: (next: Project[], message: string) => Promise<boolean>;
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
  projectSpaces = [],
  onOpenNotes,
  inventoryClient,
  readOnly = false,
  saving = false,
  initialInventory,
  initialSelectedId = null,
  onSaveProjects,
  onOpenInventory,
  onNotice,
}: Props) {
  const t = useT();
  const tRef = useRef(t);
  tRef.current = t;
  const [items, setItems] = useState<InventoryItem[]>(initialInventory ?? []);
  const [loadingItems, setLoadingItems] = useState(initialInventory === undefined);
  const [error, setError] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId);
  const [mobilePane, setMobilePane] = useState<'list' | 'detail'>(initialSelectedId ? 'detail' : 'list');
  const [working, setWorking] = useState(false);
  const [newName, setNewName] = useState('');
  const [partName, setPartName] = useState('');
  const [partQty, setPartQty] = useState('1');
  const [linkedItemId, setLinkedItemId] = useState<string | null>(null);

  const itemsRef = useRef(items);
  itemsRef.current = items;
  const projectsRef = useRef(projects);
  projectsRef.current = projects;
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

  const sorted = useMemo(() => sortProjects(projects), [projects]);
  const selected = projects.find((p) => p.id === selectedId) ?? null;

  function upsertItem(item: InventoryItem) {
    const list = itemsRef.current;
    const next = list.some((entry) => entry.id === item.id)
      ? list.map((entry) => (entry.id === item.id ? item : entry))
      : [...list, item];
    itemsRef.current = next;
    setItems(next);
  }

  // Envanter adedini kaydeder (sürüm kilidiyle). Başarılıysa gerçek uygulanan değişimi (delta), başarısızsa null döner.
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

  // Envanter değişikliği + proje kaydı birlikte: proje kaydı başarısız olursa envanter geri alınır.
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

  // "Aldım": eksik adet envantere eklenir (parça yoksa oluşturulur) ve ardından projeye aktarılır.
  // Aynı envanter parçasına bağlı birden fazla satır varsa toplam ihtiyaç birlikte hesaplanır.
  async function stockUpParts(project: Project, parts: ProjectPart[]) {
    let current = project;
    const bought = new Set<string>();
    let hadError = false;

    // 1. Mevcut envanter parçasına eşleşen satırları parça kimliği başına gruplayıp tek seferde tamamla.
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

    // 2. Envanterde hiç olmayan parçaları oluştur (aynı ad tekrar ediyorsa toplam adedi ekle).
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
    const project = createProject(name, Date.now(), newId());
    try {
      const ok = await saveProjects([project, ...projectsRef.current], t('proj.toastCreated'));
      if (ok) {
        setNewName('');
        setSelectedId(project.id);
        setMobilePane('detail');
      }
    } finally {
      endWork();
    }
  }

  async function updateProject(project: Project, patch: Partial<Project>, message: string) {
    if (!beginWork()) return;
    try {
      await saveProjects(upsertProject(projectsRef.current, { ...project, ...patch, updatedAt: Date.now() }), message);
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
        setMobilePane('list');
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
    done: t('proj.statusDone'),
    archived: t('proj.statusArchived'),
  };

  const detail = selected ? (
    <ProjectDetail
      key={selected.id}
      project={selected}
      items={items}
      loadingItems={loadingItems}
      busy={busy}
      statusLabel={statusLabel}
      partName={partName}
      partQty={partQty}
      linkedItem={linkedItem}
      suggestions={suggestions}
      onBack={() => setMobilePane('list')}
      onRename={(name) => {
        if (name.trim() && name.trim() !== selected.name) void updateProject(selected, { name: name.trim() }, t('proj.toastSaved'));
      }}
      onNote={(note) => {
        if (note !== selected.note) void updateProject(selected, { note }, t('proj.toastSaved'));
      }}
      onStatus={(status) => void updateProject(selected, { status }, t('proj.toastSaved'))}
      spaces={projectSpaces}
      onSpace={(spaceId) => void updateProject(selected, { spaceId: spaceId ?? undefined }, t('proj.toastSaved'))}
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

  return (
    <div className="projects-shell" data-testid="projects-view">
      {error && (
        <div className="error-banner" role="alert">
          <span><LocalText text={error} /></span>
          <button type="button" className="icon-button" aria-label={t('proj.dismissError')} onClick={() => setError('')}>
            <X size={16} />
          </button>
        </div>
      )}
      <div
        className={`projects-workspace ${detail ? '' : 'is-single'}`}
        data-mobile-pane={selected ? mobilePane : 'list'}
      >
        <section className="card projects-list-pane" aria-label={t('proj.listLabel')}>
          <form className="projects-new" onSubmit={(event) => void handleCreate(event)}>
            <input
              value={newName}
              maxLength={60}
              placeholder={t('proj.newPlaceholder')}
              aria-label={t('proj.newPlaceholder')}
              disabled={busy}
              onChange={(event) => setNewName(event.target.value)}
            />
            <button type="submit" className="button primary" disabled={busy || !newName.trim()} data-testid="project-create-btn">
              <FolderPlus size={16} aria-hidden="true" />
              <span>{t('proj.create')}</span>
            </button>
          </form>
          {sorted.length === 0 ? (
            <Empty>{t('proj.emptyAll')}</Empty>
          ) : (
            <ul className="projects-list">
              {sorted.map((project) => {
                const { ready, total } = projectProgress(project);
                const missing = project.parts.filter(
                  (part) => partStatus(part, findInventoryMatch(part, items)) === 'missing',
                ).length;
                return (
                  <li key={project.id}>
                    <button
                      type="button"
                      className={`project-card ${project.id === selected?.id ? 'active' : ''}`}
                      data-project-id={project.id}
                      data-status={project.status}
                      aria-current={project.id === selected?.id ? 'true' : undefined}
                      onClick={() => {
                        setSelectedId(project.id);
                        setMobilePane('detail');
                        setPartName('');
                        setLinkedItemId(null);
                      }}
                    >
                      <span className="project-card-top">
                        <strong>{project.name}</strong>
                        {project.status !== 'active' && (
                          <span className="project-status-pill" data-status={project.status}>
                            {statusLabel[project.status]}
                          </span>
                        )}
                      </span>
                      <span className="project-card-meta">
                        {total === 0
                          ? t('proj.noParts')
                          : t('proj.progress', { ready, total })}
                        {missing > 0 && <span className="project-card-missing">{t('proj.missingCount', { count: missing })}</span>}
                      </span>
                      {total > 0 && (
                        <span className="project-progress" aria-hidden="true">
                          <span style={{ width: `${Math.round((ready / total) * 100)}%` }} />
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
        {detail}
      </div>
    </div>
  );
}

type DetailProps = {
  project: Project;
  items: InventoryItem[];
  loadingItems: boolean;
  busy: boolean;
  statusLabel: Record<ProjectStatus, string>;
  partName: string;
  partQty: string;
  linkedItem: InventoryItem | null;
  suggestions: InventoryItem[];
  onBack: () => void;
  onRename: (name: string) => void;
  onNote: (note: string) => void;
  onStatus: (status: ProjectStatus) => void;
  spaces: readonly ProjectSpace[];
  onSpace: (spaceId: string | null) => void;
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
  project,
  items,
  loadingItems,
  busy,
  statusLabel,
  partName,
  partQty,
  linkedItem,
  suggestions,
  onBack,
  onRename,
  onNote,
  onStatus,
  spaces,
  onSpace,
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
  const [name, setName] = useState(project.name);
  const [note, setNote] = useState(project.note);
  useEffect(() => setName(project.name), [project.name]);
  useEffect(() => setNote(project.note), [project.note]);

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
  // Arşivlenmiş alan yalnızca zaten bağlıysa listede kalır.
  const visibleSpaces = spaces.filter((space) => !space.archived || space.id === project.spaceId);
  const linkedSpace = project.spaceId ? (spaces.find((space) => space.id === project.spaceId) ?? null) : null;
  const typed = partName.trim();

  return (
    <section className="card projects-detail" aria-label={project.name}>
      <button type="button" className="text-button projects-back" onClick={onBack}>
        <ArrowLeft size={16} aria-hidden="true" />
        {t('proj.back')}
      </button>
      <div className="projects-detail-head">
        <input
          className="projects-title-input"
          value={name}
          maxLength={60}
          aria-label={t('proj.nameLabel')}
          disabled={busy}
          onChange={(event) => setName(event.target.value)}
          onBlur={() => onRename(name)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
          }}
        />
        <select
          className="projects-status-select"
          value={project.status}
          aria-label={t('proj.statusLabel')}
          disabled={busy}
          onChange={(event) => onStatus(event.target.value as ProjectStatus)}
        >
          {(['active', 'done', 'archived'] as const).map((status) => (
            <option key={status} value={status}>
              {statusLabel[status]}
            </option>
          ))}
        </select>
      </div>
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
      {visibleSpaces.length > 0 && (
        <div className="projects-space-row">
          <label className="projects-space-label">
            <span>{t('proj.spaceLabel')}</span>
            <select
              value={project.spaceId ?? ''}
              disabled={busy}
              data-testid="project-space-select"
              onChange={(event) => onSpace(event.target.value || null)}
            >
              <option value="">{t('proj.spaceNone')}</option>
              {visibleSpaces.map((space) => (
                <option key={space.id} value={space.id}>
                  {space.code} · {space.name}
                </option>
              ))}
            </select>
          </label>
          {linkedSpace && onOpenNotes && (
            <button
              type="button"
              className="text-button"
              data-testid="project-open-notes"
              onClick={() => onOpenNotes(linkedSpace.id)}
            >
              <NotebookText size={14} aria-hidden="true" />
              {t('proj.openNotes', { name: linkedSpace.name })}
            </button>
          )}
        </div>
      )}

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

      <div className="projects-detail-foot">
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
