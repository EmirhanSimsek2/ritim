import { useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import { useDialogTrap } from '../components/useDialogTrap';
import { matchesInventory, type InventoryItem } from '../lib/inventory';
import { useT, LocalText } from '../i18n/index.ts';
import { categoryLabel } from './logic';

// Toplu kategori değiştirme: hedef kategori seçilir (ya da yeni kategori yazılır), parçalar işaretlenip taşınır.
// Yeni kategori ayrı bir kayıt değildir; parçalardan türetilir, ilk parça taşınınca listede görünür.
const CUSTOM = '__custom__';

type Props = {
  items: readonly InventoryItem[];
  categories: readonly string[];
  initialTarget: string;
  /** Önerilen parçalar listenin başında ve işaretli gelir (ör. Entegre olabilecek çipler). */
  suggestedIds?: readonly string[];
  busy: boolean;
  error: string;
  onSubmit: (target: string, ids: string[]) => void;
  onClose: () => void;
};

export default function InventoryCategoryMove({
  items,
  categories,
  initialTarget,
  suggestedIds = [],
  busy,
  error,
  onSubmit,
  onClose,
}: Props) {
  const t = useT();
  const [choice, setChoice] = useState(categories.includes(initialTarget) ? initialTarget : CUSTOM);
  const [custom, setCustom] = useState(categories.includes(initialTarget) ? '' : initialTarget);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Set<string>>(() => new Set(suggestedIds));
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  useDialogTrap({ active: true, dialogRef, initialFocusRef: searchRef, onClose, disabled: busy });

  const target = (choice === CUSTOM ? custom : choice).replace(/\s+/g, ' ').trim().slice(0, 40);
  const suggested = useMemo(() => new Set(suggestedIds), [suggestedIds]);
  const collator = useMemo(() => new Intl.Collator('tr'), []);
  // Zaten hedef kategoride olanlar listelenmez; önerilenler başta.
  const visible = useMemo(
    () =>
      items
        .filter((item) => item.category !== target && (!query.trim() || matchesInventory(item, query)))
        .sort(
          (a, b) =>
            Number(suggested.has(b.id)) - Number(suggested.has(a.id)) || collator.compare(a.name, b.name),
        ),
    [items, target, query, suggested, collator],
  );
  const chosenIds = items.filter((item) => selected.has(item.id) && item.category !== target).map((item) => item.id);

  function toggle(id: string, on: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="modal inventory-modal inventory-catmove"
        role="dialog"
        aria-modal="true"
        aria-labelledby="inventory-catmove-title"
        data-testid="inventory-catmove"
      >
        <header>
          <h2 id="inventory-catmove-title">{t('catMove.title')}</h2>
          <button type="button" className="icon-button" aria-label={t('invForm.close')} disabled={busy} onClick={onClose}>
            <X size={18} aria-hidden="true" />
          </button>
        </header>

        <div className="inventory-catmove-target">
          <label className="field">
            <span>{t('catMove.target')}</span>
            <select
              value={choice}
              disabled={busy}
              data-testid="catmove-target"
              onChange={(event) => setChoice(event.target.value)}
            >
              {categories.map((category) => (
                <option key={category} value={category}>
                  {categoryLabel(category, t)}
                </option>
              ))}
              <option value={CUSTOM}>{t('catMove.newCategory')}</option>
            </select>
          </label>
          {choice === CUSTOM && (
            <label className="field">
              <span>{t('invForm.customLabel')}</span>
              <input
                value={custom}
                maxLength={40}
                autoComplete="off"
                placeholder={t('invForm.customPlaceholder')}
                disabled={busy}
                data-testid="catmove-custom"
                onChange={(event) => setCustom(event.target.value)}
              />
            </label>
          )}
        </div>

        <label className="inventory-catmove-search">
          <Search size={15} aria-hidden="true" />
          <input
            ref={searchRef}
            type="search"
            value={query}
            placeholder={t('inv.searchPlaceholder')}
            aria-label={t('inv.searchLabel')}
            disabled={busy}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>

        {visible.length === 0 ? (
          <p className="inventory-bulk-nokey">{t('catMove.empty')}</p>
        ) : (
          <ul className="inventory-catmove-list" data-testid="catmove-list">
            {visible.map((item) => (
              <li key={item.id} data-catmove-item={item.id}>
                <label>
                  <input
                    type="checkbox"
                    checked={selected.has(item.id)}
                    disabled={busy}
                    onChange={(event) => toggle(item.id, event.target.checked)}
                  />
                  <span className="inventory-catmove-name">
                    {item.name}
                    {item.spec && <small>{item.spec}</small>}
                  </span>
                  <span className="inventory-catmove-from">
                    {suggested.has(item.id) && <em>{t('catMove.suggested')}</em>}
                    {categoryLabel(item.category, t)}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}

        {error && (
          <p className="inventory-form-error danger" role="alert">
            <LocalText text={error} />
          </p>
        )}

        <div className="inventory-form-actions">
          <button
            type="button"
            className="button primary"
            data-testid="catmove-submit"
            disabled={busy || !target || chosenIds.length === 0}
            onClick={() => onSubmit(target, chosenIds)}
          >
            {busy
              ? t('invForm.saving')
              : t('catMove.submit', { count: chosenIds.length, category: target ? categoryLabel(target, t) : '…' })}
          </button>
          <button type="button" className="button secondary" disabled={busy} onClick={onClose}>
            {t('invForm.cancel')}
          </button>
        </div>
      </div>
    </div>
  );
}
