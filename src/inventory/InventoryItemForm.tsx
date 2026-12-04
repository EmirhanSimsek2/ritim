import { useRef, useState, type FormEvent } from 'react';
import { Trash2, X } from 'lucide-react';
import { useDialogTrap } from '../components/useDialogTrap';
import { MAX_QUANTITY, type InventoryItem } from '../lib/inventory';

const TEXT = {
  addTitle: 'Parça ekle',
  editTitle: 'Parçayı düzenle',
  name: 'Parça adı',
  namePlaceholder: 'ör. Arduino Uno R3',
  category: 'Kategori',
  customOption: 'Özel kategori…',
  customLabel: 'Özel kategori adı',
  customPlaceholder: 'ör. Step motor',
  spec: 'Değer / özellik',
  specPlaceholder: 'ör. 10 kΩ ¼W, 5 mm kırmızı, IRLZ44N',
  quantity: 'Adet',
  save: 'Kaydet',
  saving: 'Kaydediliyor…',
  cancel: 'Vazgeç',
  close: 'Pencereyi kapat',
  delete: 'Sil',
  deleteAsk: (name: string) => `“${name}” envanterden silinsin mi? Bu işlem geri alınamaz.`,
  deleteConfirm: 'Evet, sil',
  deleting: 'Siliniyor…',
  invalidQuantity: 'Adet 0 ile 1 000 000 arasında tam sayı olmalı.',
};

const CUSTOM = '__custom__';

export type InventoryDraft = { name: string; category: string; spec: string; quantity: number };

type Props = {
  item: InventoryItem | null; // null → yeni parça
  categories: readonly string[];
  defaultCategory: string;
  busy: boolean;
  error: string;
  onSubmit: (draft: InventoryDraft) => void;
  onDelete: () => void;
  onClose: () => void;
};

export default function InventoryItemForm({
  item,
  categories,
  defaultCategory,
  busy,
  error,
  onSubmit,
  onDelete,
  onClose,
}: Props) {
  const initialCategory = item?.category ?? defaultCategory;
  const [name, setName] = useState(item?.name ?? '');
  const [choice, setChoice] = useState(
    categories.includes(initialCategory) ? initialCategory : (categories[0] ?? CUSTOM),
  );
  const [custom, setCustom] = useState('');
  const [spec, setSpec] = useState(item?.spec ?? '');
  const [quantity, setQuantity] = useState(String(item?.quantity ?? 1));
  const [localError, setLocalError] = useState('');
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const nameRef = useRef<HTMLInputElement | null>(null);
  useDialogTrap({ active: true, dialogRef, initialFocusRef: nameRef, onClose, disabled: busy });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const amount = Number(quantity);
    if (quantity.trim() === '' || !Number.isInteger(amount) || amount < 0 || amount > MAX_QUANTITY) {
      setLocalError(TEXT.invalidQuantity);
      return;
    }
    setLocalError('');
    onSubmit({
      name,
      category: choice === CUSTOM ? custom : choice,
      spec,
      quantity: amount,
    });
  }

  const shownError = localError || error;

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="modal inventory-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="inventory-form-title"
        data-testid="inventory-form"
      >
        <header>
          <h2 id="inventory-form-title">{item ? TEXT.editTitle : TEXT.addTitle}</h2>
          <button
            type="button"
            className="icon-button"
            disabled={busy}
            aria-label={TEXT.close}
            onClick={onClose}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </header>
        <form className="inventory-form" onSubmit={submit} noValidate>
          <label className="field">
            <span>{TEXT.name}</span>
            <input
              ref={nameRef}
              name="name"
              value={name}
              maxLength={120}
              placeholder={TEXT.namePlaceholder}
              autoComplete="off"
              required
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className="field">
            <span>{TEXT.category}</span>
            <select
              name="category"
              value={choice}
              onChange={(event) => setChoice(event.target.value)}
            >
              {categories.map((category) => (
                <option key={category} value={category}>
                  {category}
                </option>
              ))}
              <option value={CUSTOM}>{TEXT.customOption}</option>
            </select>
          </label>
          {choice === CUSTOM && (
            <label className="field">
              <span>{TEXT.customLabel}</span>
              <input
                name="customCategory"
                value={custom}
                maxLength={40}
                placeholder={TEXT.customPlaceholder}
                autoComplete="off"
                onChange={(event) => setCustom(event.target.value)}
              />
            </label>
          )}
          <label className="field">
            <span>{TEXT.spec}</span>
            <input
              name="spec"
              value={spec}
              maxLength={200}
              placeholder={TEXT.specPlaceholder}
              autoComplete="off"
              onChange={(event) => setSpec(event.target.value)}
            />
          </label>
          <label className="field">
            <span>{TEXT.quantity}</span>
            <input
              name="quantity"
              type="number"
              inputMode="numeric"
              min={0}
              max={MAX_QUANTITY}
              step={1}
              value={quantity}
              onChange={(event) => setQuantity(event.target.value)}
            />
          </label>

          {shownError && (
            <p className="inventory-form-error danger" role="alert">
              {shownError}
            </p>
          )}

          {confirmingDelete && item ? (
            <div className="inventory-delete-confirm" role="alertdialog" data-testid="inventory-delete-confirm">
              <p>{TEXT.deleteAsk(item.name)}</p>
              <div className="inventory-form-actions">
                <button
                  type="button"
                  className="button secondary danger"
                  data-testid="inventory-delete-yes"
                  disabled={busy}
                  onClick={onDelete}
                >
                  {busy ? TEXT.deleting : TEXT.deleteConfirm}
                </button>
                <button
                  type="button"
                  className="button secondary"
                  disabled={busy}
                  onClick={() => setConfirmingDelete(false)}
                >
                  {TEXT.cancel}
                </button>
              </div>
            </div>
          ) : (
            <div className="inventory-form-actions">
              <button type="submit" className="button primary" disabled={busy}>
                {busy ? TEXT.saving : TEXT.save}
              </button>
              <button type="button" className="button secondary" disabled={busy} onClick={onClose}>
                {TEXT.cancel}
              </button>
              {item && (
                <button
                  type="button"
                  className="text-button danger inventory-delete-btn"
                  data-testid="inventory-delete-btn"
                  disabled={busy}
                  onClick={() => setConfirmingDelete(true)}
                >
                  <Trash2 size={15} aria-hidden="true" />
                  {TEXT.delete}
                </button>
              )}
            </div>
          )}
        </form>
      </div>
    </div>
  );
}
