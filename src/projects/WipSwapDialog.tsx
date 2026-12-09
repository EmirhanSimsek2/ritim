import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRightLeft, PauseCircle, X } from 'lucide-react';
import type { Project } from '../lib/projects';
import { useDialogTrap } from '../components/useDialogTrap';
import { useT } from '../i18n/index.ts';

type Props = {
  target: Project;
  activeList: readonly Project[];
  wipLimit: number;
  busy: boolean;
  onSwap: (parkId: string, parkNote: string) => void;
  onOverride: () => void;
  onCancel: () => void;
};

export default function WipSwapDialog({
  target,
  activeList,
  wipLimit,
  busy,
  onSwap,
  onOverride,
  onCancel,
}: Props) {
  const t = useT();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const [selectedParkId, setSelectedParkId] = useState<string>(activeList[0]?.id ?? '');
  const [parkNote, setParkNote] = useState('');

  // Diyalog açıkken başka cihazdan senkron gelirse seçili aktif projeyi güncel listeyle uyumlu tut.
  useEffect(() => {
    if (!activeList.some((item) => item.id === selectedParkId)) {
      setSelectedParkId(activeList[0]?.id ?? '');
    }
  }, [activeList, selectedParkId]);

  useDialogTrap({ active: true, dialogRef, onClose: onCancel, disabled: busy });

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedParkId || busy) return;
    onSwap(selectedParkId, parkNote);
  }

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
    >
      <div
        ref={dialogRef}
        className="modal projects-swap-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="projects-swap-title"
        data-testid="wip-swap-dialog"
      >
        <div className="projects-swap-head">
          <div>
            <h2 id="projects-swap-title">{t('proj.swapTitle', { active: activeList.length, limit: wipLimit })}</h2>
            <p>{t('proj.swapDesc', { name: target.name })}</p>
          </div>
          <button type="button" className="icon-button" aria-label={t('proj.swapCancel')} disabled={busy} onClick={onCancel}>
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <form className="projects-swap-form" onSubmit={handleSubmit}>
          <fieldset className="projects-swap-fieldset">
            <legend>{t('proj.swapPickLabel')}</legend>
            {activeList.map((item) => (
              <label
                key={item.id}
                className={`projects-swap-option ${selectedParkId === item.id ? 'is-picked' : ''}`}
              >
                <input
                  type="radio"
                  name="park-project"
                  value={item.id}
                  checked={selectedParkId === item.id}
                  disabled={busy}
                  onChange={() => setSelectedParkId(item.id)}
                />
                <PauseCircle size={15} aria-hidden="true" />
                <span>{item.name}</span>
              </label>
            ))}
          </fieldset>

          <input
            className="projects-swap-note"
            value={parkNote}
            maxLength={300}
            placeholder={t('proj.swapParkNotePlaceholder')}
            aria-label={t('proj.swapParkNotePlaceholder')}
            disabled={busy}
            onChange={(event) => setParkNote(event.target.value)}
          />

          <div className="projects-swap-actions">
            <button
              type="submit"
              className="button primary"
              data-testid="wip-swap-confirm"
              disabled={busy || !selectedParkId}
            >
              <ArrowRightLeft size={15} aria-hidden="true" />
              {t('proj.swapConfirm')}
            </button>
            <button
              type="button"
              className="button secondary"
              data-testid="wip-swap-override"
              disabled={busy}
              onClick={onOverride}
            >
              {t('proj.swapOverride')}
            </button>
            <button type="button" className="text-button" disabled={busy} onClick={onCancel}>
              {t('proj.swapCancel')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
