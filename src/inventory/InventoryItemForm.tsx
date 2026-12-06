import { useRef, useState, type FormEvent } from 'react';
import { Trash2, X } from 'lucide-react';
import { useDialogTrap } from '../components/useDialogTrap';
import { MAX_QUANTITY, type InventoryItem } from '../lib/inventory';
import { useT, LocalText } from '../i18n/index.ts';
import { categoryLabel } from './logic';

const CUSTOM = '__custom__';

export type InventoryDraft = {
  name: string;
  category: string;
  spec: string;
  quantity: number;
  reusable: boolean;
  /** Azalma uyarısı eşiği; boş bırakılırsa undefined (uyarı yok). */
  minQuantity: number | undefined;
};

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
  const t = useT();
  const initialCategory = item?.category ?? defaultCategory;
  const [name, setName] = useState(item?.name ?? '');
  const [choice, setChoice] = useState(
    categories.includes(initialCategory) ? initialCategory : (categories[0] ?? CUSTOM),
  );
  const [custom, setCustom] = useState('');
  const [spec, setSpec] = useState(item?.spec ?? '');
  const [quantity, setQuantity] = useState(String(item?.quantity ?? 1));
  const [reusable, setReusable] = useState(item?.reusable ?? false);
  const [minQuantity, setMinQuantity] = useState(item?.minQuantity ? String(item.minQuantity) : '');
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
      setLocalError(t('invForm.invalidQuantity'));
      return;
    }
    const minText = minQuantity.trim();
    const min = minText === '' ? 0 : Number(minText);
    if (!Number.isInteger(min) || min < 0 || min > MAX_QUANTITY) {
      setLocalError(t('invForm.invalidMin'));
      return;
    }
    setLocalError('');
    onSubmit({
      name,
      category: choice === CUSTOM ? custom : choice,
      spec,
      quantity: amount,
      reusable,
      minQuantity: min > 0 && !reusable ? min : undefined,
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
          <h2 id="inventory-form-title">{item ? t('invForm.editTitle') : t('invForm.addTitle')}</h2>
          <button
            type="button"
            className="icon-button"
            disabled={busy}
            aria-label={t('invForm.close')}
            onClick={onClose}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </header>
        <form className="inventory-form" onSubmit={submit} noValidate>
          <label className="field">
            <span>{t('invForm.name')}</span>
            <input
              ref={nameRef}
              name="name"
              value={name}
              maxLength={120}
              placeholder={t('invForm.namePlaceholder')}
              autoComplete="off"
              required
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className="field">
            <span>{t('invForm.category')}</span>
            <select
              name="category"
              value={choice}
              onChange={(event) => setChoice(event.target.value)}
            >
              {categories.map((category) => (
                <option key={category} value={category}>
                  {categoryLabel(category, t)}
                </option>
              ))}
              <option value={CUSTOM}>{t('invForm.customOption')}</option>
            </select>
          </label>
          {choice === CUSTOM && (
            <label className="field">
              <span>{t('invForm.customLabel')}</span>
              <input
                name="customCategory"
                value={custom}
                maxLength={40}
                placeholder={t('invForm.customPlaceholder')}
                autoComplete="off"
                onChange={(event) => setCustom(event.target.value)}
              />
            </label>
          )}
          <label className="field">
            <span>{t('invForm.spec')}</span>
            <input
              name="spec"
              value={spec}
              maxLength={200}
              placeholder={t('invForm.specPlaceholder')}
              autoComplete="off"
              onChange={(event) => setSpec(event.target.value)}
            />
          </label>
          <label className="field">
            <span>{t('invForm.quantity')}</span>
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

          {!reusable && (
            <label className="field">
              <span>{t('invForm.minQuantity')}</span>
              <input
                name="minQuantity"
                type="number"
                inputMode="numeric"
                min={0}
                max={MAX_QUANTITY}
                step={1}
                value={minQuantity}
                placeholder={t('invForm.minPlaceholder')}
                onChange={(event) => setMinQuantity(event.target.value)}
              />
              <small className="inventory-field-hint">{t('invForm.minHint')}</small>
            </label>
          )}

          <label className="inventory-reusable">
            <input
              type="checkbox"
              name="reusable"
              checked={reusable}
              onChange={(event) => setReusable(event.target.checked)}
            />
            <span>
              <strong>{t('invForm.reusable')}</strong>
              <small>{t('invForm.reusableHint')}</small>
            </span>
          </label>

          {shownError && (
            <p className="inventory-form-error danger" role="alert">
              <LocalText text={shownError} />
            </p>
          )}

          {confirmingDelete && item ? (
            <div className="inventory-delete-confirm" role="alertdialog" data-testid="inventory-delete-confirm">
              <p>{t('invForm.deleteAsk', { name: item.name })}</p>
              <div className="inventory-form-actions">
                <button
                  type="button"
                  className="button secondary danger"
                  data-testid="inventory-delete-yes"
                  disabled={busy}
                  onClick={onDelete}
                >
                  {busy ? t('invForm.deleting') : t('invForm.deleteConfirm')}
                </button>
                <button
                  type="button"
                  className="button secondary"
                  disabled={busy}
                  onClick={() => setConfirmingDelete(false)}
                >
                  {t('invForm.cancel')}
                </button>
              </div>
            </div>
          ) : (
            <div className="inventory-form-actions">
              <button type="submit" className="button primary" disabled={busy}>
                {busy ? t('invForm.saving') : t('invForm.save')}
              </button>
              <button type="button" className="button secondary" disabled={busy} onClick={onClose}>
                {t('invForm.cancel')}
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
                  {t('invForm.delete')}
                </button>
              )}
            </div>
          )}
        </form>
      </div>
    </div>
  );
}
