import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Minus, Plus, RefreshCw, Search, X } from 'lucide-react';
import Empty from '../components/Empty';
import {
  DEFAULT_CATEGORIES,
  inventoryItemSchema,
  type InventoryItem,
} from '../lib/inventory';
import type { InventoryClient } from '../lib/inventory-api';
import InventoryItemForm, { type InventoryDraft } from './InventoryItemForm';
import {
  categoryChoices,
  categoryCounts,
  clampQuantity,
  createQuantityBatcher,
  filterInventory,
  groupInventory,
  type QuantityBatcher,
} from './logic';
import '../inventory.css';

const TEXT = {
  addItem: 'Parça ekle',
  searchLabel: 'Envanterde ara',
  searchPlaceholder: 'Ad, değer veya kategori ara…',
  clearSearch: 'Aramayı temizle',
  categoryFilter: 'Kategori filtresi',
  allCategories: 'Tüm kategoriler',
  loading: 'Envanter yükleniyor…',
  retry: 'Yeniden yükle',
  dismissError: 'Hatayı kapat',
  emptyAll: 'Envanterin henüz boş. “Parça ekle” ile elindeki komponentleri kaydetmeye başla.',
  emptyResults: 'Aramana uyan parça bulunamadı.',
  noSpec: 'Değer belirtilmedi',
  decrease: (name: string) => `${name}: adedi azalt`,
  increase: (name: string) => `${name}: adedi artır`,
  editItem: (name: string) => `${name}: düzenle`,
  summary: (parts: number, units: number) => `${parts} çeşit · ${units} adet`,
  saved: 'Parça kaydedildi.',
  deleted: 'Parça silindi.',
  notFound: 'Parça bulunamadı. Liste yenilendi.',
};

const QUANTITY_BATCH_MS = 600;

type FormState = { mode: 'add' } | { mode: 'edit'; id: string } | null;

type Props = {
  client: InventoryClient;
  resetKey?: number;
  // Komut paleti "Parça ekle": true iken ekleme formu açılır, ardından onAddRequestHandled çağrılır.
  addRequested?: boolean;
  initialItems?: InventoryItem[];
  onAddRequestHandled?: () => void;
  onNotice?: (message: string) => void;
};

export default function InventoryView({
  client,
  resetKey = 0,
  addRequested = false,
  initialItems,
  onAddRequestHandled,
  onNotice,
}: Props) {
  const [items, setItems] = useState<InventoryItem[]>(initialItems ?? []);
  const [loading, setLoading] = useState(initialItems === undefined);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(null);
  const [formBusy, setFormBusy] = useState(false);
  const [formError, setFormError] = useState('');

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

  const loadItems = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError('');
      try {
        const loaded = await clientRef.current.list(signal);
        if (signal?.aborted) return;
        commit(loaded);
      } catch (cause) {
        if (signal?.aborted) return;
        setError(cause instanceof Error ? cause.message : 'Envanter yüklenemedi.');
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [commit],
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
          setError(TEXT.notFound);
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
        setFormError(parsed.error.issues[0]?.message ?? 'Parçayı kontrol et.');
        return;
      }
      const result = await client.save(parsed.data, base);
      if (result.ok) {
        upsert(result.item);
        setForm(null);
        onNotice?.(TEXT.saved);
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
        onNotice?.(TEXT.deleted);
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

  const counts = useMemo(() => categoryCounts(items), [items]);
  // Filtre seçili kategori artık boşsa (son parçası silindi) otomatik "tümü"ne düşer.
  const activeCategory = category !== null && counts.some((entry) => entry.category === category) ? category : null;
  const groups = useMemo(
    () => groupInventory(filterInventory(items, query, activeCategory)),
    [items, query, activeCategory],
  );
  const totalUnits = useMemo(() => items.reduce((sum, item) => sum + item.quantity, 0), [items]);
  const editing = form?.mode === 'edit' ? (items.find((entry) => entry.id === form.id) ?? null) : null;
  const formCategories = useMemo(
    () => categoryChoices(items, editing?.category),
    [items, editing?.category],
  );

  return (
    <div className="inventory-shell" data-testid="inventory-view">
      <div className="inventory-header-bar">
        <p className="inventory-summary" data-testid="inventory-summary">
          {TEXT.summary(items.length, totalUnits)}
        </p>
        <button
          type="button"
          className="button primary"
          data-testid="inventory-add-btn"
          onClick={openAdd}
        >
          <Plus size={16} aria-hidden="true" />
          {TEXT.addItem}
        </button>
      </div>

      {error && (
        <div className="error-banner" role="alert">
          <span>{error}</span>
          <div className="inventory-error-actions">
            <button type="button" className="text-button" onClick={() => void loadItems()}>
              <RefreshCw size={14} aria-hidden="true" />
              {TEXT.retry}
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label={TEXT.dismissError}
              onClick={() => setError('')}
            >
              <X size={16} />
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <section className="card inventory-loading" role="status">
          <p>{TEXT.loading}</p>
        </section>
      ) : (
        <section className="card inventory-pane">
          <div className="inventory-controls">
            <label className="inventory-search-box">
              <Search size={15} aria-hidden="true" />
              <input
                type="search"
                aria-label={TEXT.searchLabel}
                placeholder={TEXT.searchPlaceholder}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
              {query && (
                <button
                  type="button"
                  className="icon-button inventory-search-clear"
                  aria-label={TEXT.clearSearch}
                  onClick={() => setQuery('')}
                >
                  <X size={14} />
                </button>
              )}
            </label>
            <select
              className="inventory-category-filter"
              data-testid="inventory-category-filter"
              aria-label={TEXT.categoryFilter}
              value={activeCategory ?? ''}
              onChange={(event) => setCategory(event.target.value || null)}
            >
              <option value="">{TEXT.allCategories}</option>
              {counts.map((entry) => (
                <option key={entry.category} value={entry.category}>
                  {entry.category} ({entry.count})
                </option>
              ))}
            </select>
          </div>

          {items.length === 0 ? (
            <Empty>{TEXT.emptyAll}</Empty>
          ) : groups.length === 0 ? (
            <Empty>{TEXT.emptyResults}</Empty>
          ) : (
            <div className="inventory-groups">
              {groups.map((group) => (
                <section
                  key={group.category}
                  className="inventory-group"
                  data-category={group.category}
                >
                  <h3 className="inventory-group-title">
                    {group.category}
                    <span className="inventory-group-count">{group.items.length}</span>
                  </h3>
                  <ul className="inventory-list">
                    {group.items.map((item) => (
                      <li key={item.id} className="inventory-row" data-item-id={item.id}>
                        <button
                          type="button"
                          className="inventory-row-main"
                          aria-label={TEXT.editItem(item.name)}
                          onClick={() => {
                            setFormError('');
                            setForm({ mode: 'edit', id: item.id });
                          }}
                        >
                          <span className="inventory-name">{item.name}</span>
                          <span className="inventory-spec">{item.spec || TEXT.noSpec}</span>
                        </button>
                        <div className="inventory-stepper">
                          <button
                            type="button"
                            className="icon-button inventory-step"
                            data-inventory-dec={item.id}
                            aria-label={TEXT.decrease(item.name)}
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
                            aria-label={TEXT.increase(item.name)}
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
