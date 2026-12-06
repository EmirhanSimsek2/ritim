import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ClipboardCopy, ListPlus, Minus, Plus, RefreshCw, Search, Tags, X } from 'lucide-react';
import Empty from '../components/Empty';
import {
  DEFAULT_CATEGORIES,
  inventoryItemSchema,
  isLowStock,
  lowStockShoppingList,
  type InventoryItem,
} from '../lib/inventory';
import type { InventoryClient, InventoryConflict } from '../lib/inventory-api';
import InventoryItemForm, { type InventoryDraft } from './InventoryItemForm';
import InventoryBulkAdd from './InventoryBulkAdd';
import InventoryCategoryMove from './InventoryCategoryMove';
import { planBulkAdd, type BulkRow } from './bulk';
import {
  categoryChoices,
  categoryCounts,
  categoryLabel,
  clampQuantity,
  createQuantityBatcher,
  filterInventory,
  groupInventory,
  IC_CATEGORY,
  integratedCandidates,
  type QuantityBatcher,
} from './logic';
import { useT, LocalText } from '../i18n/index.ts';
import '../inventory.css';

const QUANTITY_BATCH_MS = 600;
// Kategori seçicisindeki "Azalanlar" filtresi (gerçek kategori adlarıyla çakışmaz).
export const LOW_STOCK_FILTER = '__low__';

type FormState = { mode: 'add' } | { mode: 'edit'; id: string } | null;

// "Entegre önerisi"nde gizlenen parçalar cihazda hatırlanır (öneri bir daha aynı parçalar için çıkmaz).
const IC_DISMISSED_KEY = 'ritim-inv-ic-dismissed';

function readIcDismissed(): Set<string> {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(IC_DISMISSED_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

function writeIcDismissed(ids: ReadonlySet<string>) {
  try {
    localStorage.setItem(IC_DISMISSED_KEY, JSON.stringify([...ids].slice(-2000)));
  } catch {
    // Depolama kapalıysa öneri yalnızca bu oturumda gizli kalır.
  }
}

type Props = {
  client: InventoryClient;
  resetKey?: number;
  // Komut paleti "Parça ekle": true iken ekleme formu açılır, ardından onAddRequestHandled çağrılır.
  addRequested?: boolean;
  initialItems?: InventoryItem[];
  initialFromCache?: boolean;
  initialPending?: number;
  initialConflicts?: InventoryConflict[];
  onAddRequestHandled?: () => void;
  onNotice?: (message: string) => void;
};

export default function InventoryView({
  client,
  resetKey = 0,
  addRequested = false,
  initialItems,
  initialFromCache = false,
  initialPending = 0,
  initialConflicts,
  onAddRequestHandled,
  onNotice,
}: Props) {
  const t = useT();
  // `loadItems` kararlı kalmalı (dil değişince yeniden yükleme tetiklenmesin); güncel t ref'ten okunur.
  const tRef = useRef(t);
  tRef.current = t;
  const [items, setItems] = useState<InventoryItem[]>(initialItems ?? []);
  const [loading, setLoading] = useState(initialItems === undefined);
  const [error, setError] = useState('');
  const [fromCache, setFromCache] = useState(initialFromCache);
  const [pendingCount, setPendingCount] = useState(initialPending);
  const [conflicts, setConflicts] = useState<InventoryConflict[]>(initialConflicts ?? []);
  const [resolvingSeq, setResolvingSeq] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(null);
  const [formBusy, setFormBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState('');
  const [catMove, setCatMove] = useState<{ target: string; suggested: string[] } | null>(null);
  const [catMoveBusy, setCatMoveBusy] = useState(false);
  const [catMoveError, setCatMoveError] = useState('');
  const [icDismissed, setIcDismissed] = useState<Set<string>>(readIcDismissed);

  // Tek doğruluk kaynağı ref'tir: hızlı dokunuşlar ve kaydediciler render beklemeden güncel sürümü okur.
  const itemsRef = useRef<InventoryItem[]>(items);
  const clientRef = useRef(client);
  clientRef.current = client;
  const noticeRef = useRef(onNotice);
  noticeRef.current = onNotice;

  const commit = useCallback((next: InventoryItem[]) => {
    itemsRef.current = next;
    setItems(next);
  }, []);

  const upsert = useCallback(
    (item: InventoryItem) => {
      const list = itemsRef.current;
      commit(
        list.some((entry) => entry.id === item.id)
          ? list.map((entry) => (entry.id === item.id ? item : entry))
          : [...list, item],
      );
    },
    [commit],
  );

  const drop = useCallback(
    (id: string) => commit(itemsRef.current.filter((entry) => entry.id !== id)),
    [commit],
  );

  const loadItemsRef = useRef<(() => Promise<void>) | null>(null);
  const batcherRef = useRef<QuantityBatcher | null>(null);
  if (batcherRef.current === null) {
    batcherRef.current = createQuantityBatcher({
      delayMs: QUANTITY_BATCH_MS,
      send: async (id, quantity) => {
        const current = itemsRef.current.find((entry) => entry.id === id);
        if (!current) return;
        const result = await clientRef.current.save({ ...current, quantity }, current.version);
        if (result.ok) {
          // Yalnızca sürümü ilerlet; bu arada yapılan yeni dokunuşların yerel adedi korunur.
          const latest = itemsRef.current.find((entry) => entry.id === id);
          if (latest) {
            upsert({ ...latest, version: result.item.version, updatedAt: result.item.updatedAt });
          }
          return;
        }
        if (result.conflict) {
          if (result.serverItem) upsert(result.serverItem);
          else drop(id);
        }
        setError(result.error);
        // 409 dışı hata (ağ, 5xx): yerel adet kayıtlı sanılmasın, sunucudaki değere dön.
        // loadItems hatayı temizlediği için mesaj yükleme bitince yeniden gösterilir.
        if (!result.conflict) {
          void loadItemsRef.current?.().then(() => setError(result.error));
        }
      },
    });
  }
  const batcher = batcherRef.current;

  // Sekmeden çıkarken bekleyen dokunuşlar kaybolmaz: son değerler gönderilir.
  useEffect(
    () => () => {
      void batcher.flush();
    },
    [batcher],
  );

  const syncFromCache = useCallback(
    async (updateItems: boolean) => {
      const reader = clientRef.current.readCache;
      if (!reader) return;
      try {
        const snap = await reader();
        setFromCache(snap.fromCache);
        setPendingCount(snap.pending);
        setConflicts(snap.conflicts);
        if (updateItems) {
          const localById = new Map(itemsRef.current.map((entry) => [entry.id, entry]));
          const merged = snap.items.map((item) => {
            const local = localById.get(item.id);
            return local && batcher.hasPending(item.id) ? { ...item, quantity: local.quantity } : item;
          });
          commit(merged);
        }
      } catch {
        // Önbellek okuma hatası mevcut görünümü bozmasın.
      }
    },
    [batcher, commit],
  );

  const loadItems = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError('');
      try {
        const loaded = await clientRef.current.list(signal);
        if (signal?.aborted) return;
        commit(loaded);
        await syncFromCache(false);
      } catch (cause) {
        if (signal?.aborted) return;
        setError(cause instanceof Error ? cause.message : tRef.current('inv.loadFailed'));
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [commit, syncFromCache],
  );

  loadItemsRef.current = () => loadItems();

  const skipFirstLoad = useRef(initialItems !== undefined);
  useEffect(() => {
    if (skipFirstLoad.current) {
      skipFirstLoad.current = false;
      return;
    }
    const controller = new AbortController();
    void loadItems(controller.signal);
    return () => controller.abort();
  }, [loadItems, resetKey]);

  useEffect(() => {
    const sub = client.subscribe;
    if (!sub) return;
    return sub(() => {
      void syncFromCache(true);
    });
  }, [client, syncFromCache]);

  const openAdd = useCallback(() => {
    setFormError('');
    setForm({ mode: 'add' });
  }, []);

  useEffect(() => {
    if (addRequested) {
      openAdd();
      onAddRequestHandled?.();
    }
  }, [addRequested, openAdd, onAddRequestHandled]);

  function adjust(item: InventoryItem, delta: number) {
    const current = itemsRef.current.find((entry) => entry.id === item.id);
    if (!current) return;
    const next = clampQuantity(current.quantity + delta);
    if (next === current.quantity) return;
    upsert({ ...current, quantity: next });
    batcher.tap(item.id, next);
  }

  function closeForm() {
    if (formBusy) return;
    setForm(null);
    setFormError('');
  }

  async function submitForm(draft: InventoryDraft) {
    if (!form || formBusy) return;
    setFormBusy(true);
    setFormError('');
    try {
      let base = 0;
      let next: InventoryItem;
      const now = Date.now();
      if (form.mode === 'edit') {
        // Bekleyen − / + dokunuşları önce gönderilir; form güncel sürüm üzerinden kaydeder.
        await batcher.flush(form.id);
        const current = itemsRef.current.find((entry) => entry.id === form.id);
        if (!current) {
          setForm(null);
          setError(t('inv.notFound'));
          void loadItems();
          return;
        }
        base = current.version;
        next = { ...current, ...draft, updatedAt: now };
      } else {
        next = { id: crypto.randomUUID(), ...draft, createdAt: now, updatedAt: now, version: 1 };
      }
      const parsed = inventoryItemSchema.safeParse(next);
      if (!parsed.success) {
        setFormError(parsed.error.issues[0]?.message ?? t('inv.checkItem'));
        return;
      }
      const result = await client.save(parsed.data, base);
      if (result.ok) {
        upsert(result.item);
        setForm(null);
        onNotice?.(result.queued ? t('inv.savedOffline') : t('inv.saved'));
      } else if (result.conflict) {
        if (result.serverItem) upsert(result.serverItem);
        else if (form.mode === 'edit') drop(form.id);
        setForm(null);
        setError(result.error);
      } else {
        setFormError(result.error);
      }
    } finally {
      setFormBusy(false);
    }
  }

  async function deleteFromForm() {
    if (!form || form.mode !== 'edit' || formBusy) return;
    setFormBusy(true);
    setFormError('');
    try {
      await batcher.flush(form.id);
      const current = itemsRef.current.find((entry) => entry.id === form.id);
      if (!current) {
        setForm(null);
        return;
      }
      const result = await client.remove(current.id, current.version);
      if (result.ok) {
        drop(current.id);
        setForm(null);
        onNotice?.(result.queued ? t('inv.deletedOffline') : t('inv.deleted'));
      } else if (result.conflict) {
        if (result.serverItem) upsert(result.serverItem);
        else drop(current.id);
        setForm(null);
        setError(result.error);
      } else {
        setFormError(result.error);
      }
    } finally {
      setFormBusy(false);
    }
  }

  // Toplu ekleme: aynı ad + değerdeki parçanın adedi artırılır, diğerleri yeni parça olarak eklenir.
  // Sırayla gönderilir (her kayıt kendi sürüm kilidiyle); hata olursa kalanlar listede kalır.
  async function submitBulk(rows: BulkRow[]) {
    if (bulkBusy) return;
    setBulkBusy(true);
    setBulkError('');
    let added = 0;
    let merged = 0;
    try {
      await batcher.flush();
      for (const row of planBulkAdd(rows, itemsRef.current)) {
        const now = Date.now();
        const existing = row.existing ? itemsRef.current.find((entry) => entry.id === row.existing!.id) : null;
        const next: InventoryItem = existing
          ? { ...existing, quantity: clampQuantity(existing.quantity + row.quantity), updatedAt: now }
          : {
              id: crypto.randomUUID(),
              name: row.name,
              category: row.category,
              spec: row.spec,
              quantity: row.quantity,
              createdAt: now,
              updatedAt: now,
              version: 1,
            };
        const parsed = inventoryItemSchema.safeParse(next);
        if (!parsed.success) {
          setBulkError(`${row.name}: ${parsed.error.issues[0]?.message ?? t('inv.checkItem')}`);
          return;
        }
        const result = await client.save(parsed.data, existing ? existing.version : 0);
        if (!result.ok) {
          if (result.conflict && result.serverItem) upsert(result.serverItem);
          setBulkError(`${row.name}: ${result.error}`);
          return;
        }
        upsert(result.item);
        if (existing) merged++;
        else added++;
      }
      setBulkOpen(false);
      onNotice?.(t('bulk.toastDone', { added, merged }));
    } finally {
      setBulkBusy(false);
      if (added + merged > 0) void syncFromCache(false);
    }
  }

  // Toplu kategori değiştirme: her parça kendi sürüm kilidiyle sırayla kaydedilir; çakışmada durur.
  async function submitCategoryMove(target: string, ids: string[]) {
    if (catMoveBusy) return;
    setCatMoveBusy(true);
    setCatMoveError('');
    let moved = 0;
    try {
      await batcher.flush();
      for (const id of ids) {
        const current = itemsRef.current.find((entry) => entry.id === id);
        if (!current || current.category === target) continue;
        const parsed = inventoryItemSchema.safeParse({ ...current, category: target, updatedAt: Date.now() });
        if (!parsed.success) {
          setCatMoveError(`${current.name}: ${parsed.error.issues[0]?.message ?? t('inv.checkItem')}`);
          return;
        }
        const result = await client.save(parsed.data, current.version);
        if (!result.ok) {
          if (result.conflict && result.serverItem) upsert(result.serverItem);
          setCatMoveError(`${current.name}: ${result.error}`);
          return;
        }
        upsert(result.item);
        moved++;
      }
      setCatMove(null);
      onNotice?.(t('catMove.toastDone', { count: moved, category: categoryLabel(target, t) }));
    } finally {
      setCatMoveBusy(false);
      if (moved > 0) void syncFromCache(false);
    }
  }

  function dismissIcSuggestion(ids: readonly string[]) {
    const next = new Set(icDismissed);
    for (const id of ids) next.add(id);
    setIcDismissed(next);
    writeIcDismissed(next);
  }

  async function handleResolveConflict(seq: number, choice: 'server' | 'local') {
    const resolver = clientRef.current.resolveConflict;
    if (!resolver || resolvingSeq !== null) return;
    setResolvingSeq(seq);
    try {
      const ok = await resolver(seq, choice);
      if (ok) {
        await syncFromCache(true);
        noticeRef.current?.(t('inv.conflictResolved'));
      }
    } finally {
      setResolvingSeq(null);
    }
  }

  const counts = useMemo(() => categoryCounts(items), [items]);
  // Filtre seçili kategori artık boşsa (son parçası silindi) otomatik "tümü"ne düşer.
  const activeCategory = category !== null && counts.some((entry) => entry.category === category) ? category : null;
  const lowCount = useMemo(() => items.filter(isLowStock).length, [items]);
  // "Azalanlar" seçiliyken azalan parça kalmazsa filtre kendiliğinden "tümü"ne döner.
  const lowOnly = category === LOW_STOCK_FILTER && lowCount > 0;
  const groups = useMemo(
    () => groupInventory(filterInventory(lowOnly ? items.filter(isLowStock) : items, query, activeCategory)),
    [items, query, activeCategory, lowOnly],
  );
  const totalUnits = useMemo(() => items.reduce((sum, item) => sum + item.quantity, 0), [items]);
  const icCandidates = useMemo(() => integratedCandidates(items, icDismissed), [items, icDismissed]);

  async function copyLowStock() {
    const lines = lowStockShoppingList(itemsRef.current);
    if (lines.length === 0) return;
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      onNotice?.(t('inv.toastCopiedLow', { count: lines.length }));
    } catch {
      setError(t('inv.copyFailed'));
    }
  }
  const editing = form?.mode === 'edit' ? (items.find((entry) => entry.id === form.id) ?? null) : null;
  const formCategories = useMemo(
    () => categoryChoices(items, editing?.category),
    [items, editing?.category],
  );

  return (
    <div className="inventory-shell" data-testid="inventory-view">
      <div className="inventory-header-bar">
        <p className="inventory-summary" data-testid="inventory-summary">
          {t('inv.summary', { parts: items.length, units: totalUnits })}
        </p>
        <div className="inventory-header-actions">
          {lowCount > 0 && (
            <button
              type="button"
              className="text-button"
              data-testid="inventory-copy-low"
              title={t('inv.copyLowHint')}
              onClick={() => void copyLowStock()}
            >
              <ClipboardCopy size={15} aria-hidden="true" />
              {t('inv.copyLow', { count: lowCount })}
            </button>
          )}
          {items.length > 0 && (
            <button
              type="button"
              className="text-button"
              data-testid="inventory-catmove-btn"
              onClick={() => {
                setCatMoveError('');
                setCatMove({ target: activeCategory ?? IC_CATEGORY, suggested: [] });
              }}
            >
              <Tags size={15} aria-hidden="true" />
              {t('catMove.open')}
            </button>
          )}
          <button
            type="button"
            className="button secondary"
            data-testid="inventory-bulk-btn"
            onClick={() => {
              setBulkError('');
              setBulkOpen(true);
            }}
          >
            <ListPlus size={16} aria-hidden="true" />
            {t('bulk.open')}
          </button>
          <button
            type="button"
            className="button primary"
            data-testid="inventory-add-btn"
            onClick={openAdd}
          >
            <Plus size={16} aria-hidden="true" />
            {t('inv.addItem')}
          </button>
        </div>
      </div>

      {icCandidates.length > 0 && (
        <div className="inventory-suggest" role="status" data-testid="inventory-ic-suggest">
          <span>{t('catMove.icSuggest', { count: icCandidates.length })}</span>
          <div className="inventory-suggest-actions">
            <button
              type="button"
              className="button secondary"
              data-testid="inventory-ic-review"
              onClick={() => {
                setCatMoveError('');
                setCatMove({ target: IC_CATEGORY, suggested: icCandidates.map((item) => item.id) });
              }}
            >
              {t('catMove.review')}
            </button>
            <button
              type="button"
              className="text-button"
              data-testid="inventory-ic-dismiss"
              onClick={() => dismissIcSuggestion(icCandidates.map((item) => item.id))}
            >
              {t('catMove.dismiss')}
            </button>
          </div>
        </div>
      )}

      {(fromCache || pendingCount > 0) && (
        <div className="inventory-sync-banner" data-testid="inventory-offline-banner" role="status">
          {fromCache && <span>{t('inv.offlineBanner')}</span>}
          {pendingCount > 0 && <span>{t('inv.pendingBanner', { count: pendingCount })}</span>}
        </div>
      )}

      {conflicts.length > 0 && (
        <section
          className="inventory-conflict-panel"
          data-testid="inventory-conflict-panel"
          role="alert"
          aria-label={t('inv.conflictHeading')}
        >
          {conflicts.map((conflict) => {
            const name = conflict.localItem?.name ?? conflict.serverItem?.name ?? conflict.itemId;
            const busy = resolvingSeq === conflict.seq;
            return (
              <div key={conflict.seq} className="inventory-conflict-item">
                <div className="inventory-conflict-text">
                  <strong>{t('inv.conflictChanged', { name })}</strong>
                  <span className="inventory-conflict-meta">
                    {conflict.localItem
                      ? t('inv.conflictLocalQty', { qty: conflict.localItem.quantity })
                      : t('inv.conflictLocalDeleted')}
                    {' · '}
                    {conflict.serverItem
                      ? t('inv.conflictServerQty', { qty: conflict.serverItem.quantity })
                      : t('inv.conflictServerDeleted')}
                  </span>
                </div>
                <div className="inventory-conflict-actions">
                  <button
                    type="button"
                    className="button secondary"
                    data-conflict-server={conflict.seq}
                    disabled={busy}
                    onClick={() => void handleResolveConflict(conflict.seq, 'server')}
                  >
                    {t('inv.keepServer')}
                  </button>
                  <button
                    type="button"
                    className="button primary"
                    data-conflict-local={conflict.seq}
                    disabled={busy}
                    onClick={() => void handleResolveConflict(conflict.seq, 'local')}
                  >
                    {t('inv.keepLocal')}
                  </button>
                </div>
              </div>
            );
          })}
        </section>
      )}

      {error && (
        <div className="error-banner" role="alert">
          <span><LocalText text={error} /></span>
          <div className="inventory-error-actions">
            <button type="button" className="text-button" onClick={() => void loadItems()}>
              <RefreshCw size={14} aria-hidden="true" />
              {t('inv.retry')}
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label={t('inv.dismissError')}
              onClick={() => setError('')}
            >
              <X size={16} />
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <section className="card inventory-loading" role="status">
          <p>{t('inv.loading')}</p>
        </section>
      ) : (
        <section className="card inventory-pane">
          <div className="inventory-controls">
            <label className="inventory-search-box">
              <Search size={15} aria-hidden="true" />
              <input
                type="search"
                aria-label={t('inv.searchLabel')}
                placeholder={t('inv.searchPlaceholder')}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
              {query && (
                <button
                  type="button"
                  className="icon-button inventory-search-clear"
                  aria-label={t('inv.clearSearch')}
                  onClick={() => setQuery('')}
                >
                  <X size={14} />
                </button>
              )}
            </label>
            <select
              className="inventory-category-filter"
              data-testid="inventory-category-filter"
              aria-label={t('inv.categoryFilter')}
              value={lowOnly ? LOW_STOCK_FILTER : (activeCategory ?? '')}
              onChange={(event) => setCategory(event.target.value || null)}
            >
              <option value="">{t('inv.allCategories')}</option>
              {lowCount > 0 && <option value={LOW_STOCK_FILTER}>{t('inv.lowFilter', { count: lowCount })}</option>}
              {counts.map((entry) => (
                <option key={entry.category} value={entry.category}>
                  {categoryLabel(entry.category, t)} ({entry.count})
                </option>
              ))}
            </select>
          </div>

          {items.length === 0 ? (
            <Empty>{t('inv.emptyAll')}</Empty>
          ) : groups.length === 0 ? (
            <Empty>{t('inv.emptyResults')}</Empty>
          ) : (
            <div className="inventory-groups">
              {groups.map((group) => (
                <section
                  key={group.category}
                  className="inventory-group"
                  data-category={group.category}
                >
                  <h3 className="inventory-group-title">
                    {categoryLabel(group.category, t)}
                    <span className="inventory-group-count">{group.items.length}</span>
                  </h3>
                  <ul className="inventory-list">
                    {group.items.map((item) => (
                      <li
                        key={item.id}
                        className="inventory-row"
                        data-item-id={item.id}
                        data-low={isLowStock(item) ? 'true' : undefined}
                      >
                        <button
                          type="button"
                          className="inventory-row-main"
                          aria-label={t('inv.editItem', { name: item.name })}
                          onClick={() => {
                            setFormError('');
                            setForm({ mode: 'edit', id: item.id });
                          }}
                        >
                          <span className="inventory-name">
                            {item.name}
                            {item.reusable && (
                              <span className="inventory-reusable-badge">{t('inv.reusableBadge')}</span>
                            )}
                            {isLowStock(item) && (
                              <span className="inventory-low-badge" title={t('inv.lowHint', { min: item.minQuantity ?? 0 })}>
                                {t('inv.lowBadge')}
                              </span>
                            )}
                          </span>
                          {item.spec && <span className="inventory-spec">{item.spec}</span>}
                        </button>
                        <div className="inventory-stepper">
                          <button
                            type="button"
                            className="icon-button inventory-step"
                            data-inventory-dec={item.id}
                            aria-label={t('inv.decrease', { name: item.name })}
                            disabled={item.quantity <= 0}
                            onClick={() => adjust(item, -1)}
                          >
                            <Minus size={16} aria-hidden="true" />
                          </button>
                          <span className="inventory-qty" data-testid="inventory-qty" aria-live="polite">
                            {item.quantity}
                          </span>
                          <button
                            type="button"
                            className="icon-button inventory-step"
                            data-inventory-inc={item.id}
                            aria-label={t('inv.increase', { name: item.name })}
                            onClick={() => adjust(item, 1)}
                          >
                            <Plus size={16} aria-hidden="true" />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </section>
      )}

      {bulkOpen && (
        <InventoryBulkAdd
          items={items}
          categories={formCategories}
          busy={bulkBusy}
          error={bulkError}
          onSubmit={(rows) => void submitBulk(rows)}
          onClose={() => {
            if (!bulkBusy) setBulkOpen(false);
          }}
        />
      )}

      {catMove && (
        <InventoryCategoryMove
          items={items}
          categories={formCategories}
          initialTarget={catMove.target}
          suggestedIds={catMove.suggested}
          busy={catMoveBusy}
          error={catMoveError}
          onSubmit={(target, ids) => void submitCategoryMove(target, ids)}
          onClose={() => {
            if (!catMoveBusy) setCatMove(null);
          }}
        />
      )}

      {form && (form.mode === 'add' || editing) && (
        <InventoryItemForm
          key={form.mode === 'edit' ? form.id : 'new'}
          item={editing}
          categories={formCategories}
          defaultCategory={activeCategory ?? DEFAULT_CATEGORIES[0]}
          busy={formBusy}
          error={formError}
          onSubmit={(draft) => void submitForm(draft)}
          onDelete={() => void deleteFromForm()}
          onClose={closeForm}
        />
      )}
    </div>
  );
}
