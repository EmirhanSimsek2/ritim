import { useId, useState, type ReactNode, type Ref } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { useT } from '../i18n/index.ts';

type Props = {
  // Always visible, left of the button.
  picker: ReactNode;
  // Number of active filters inside `children`.
  activeCount: number;
  buttonRef?: Ref<HTMLButtonElement>;
  children: ReactNode;
};

// Phones only: one row with the space picker and a "Filter" button; the other controls open below it.
export default function PhoneNoteFilters({ picker, activeCount, buttonRef, children }: Props) {
  const t = useT();
  const panelId = useId();
  const [open, setOpen] = useState(false);

  return (
    <>
      <div className="notes-filter-row">
        {picker}
        <button
          ref={buttonRef}
          type="button"
          className={`notes-filter-toggle ${activeCount > 0 ? 'is-active' : ''}`}
          data-testid="notes-filter-toggle"
          aria-expanded={open}
          aria-controls={panelId}
          aria-label={activeCount > 0 ? t('notes.filterToggleActive', { count: activeCount }) : undefined}
          onClick={() => setOpen((current) => !current)}
        >
          <SlidersHorizontal size={15} aria-hidden="true" />
          <span>{t('notes.filterToggle')}</span>
          {activeCount > 0 && <span className="notes-count">{activeCount}</span>}
        </button>
      </div>
      {/* Stays mounted while closed so aria-controls always points to an element. */}
      <div id={panelId} className="notes-filter-panel" data-testid="notes-filter-panel" hidden={!open}>
        {children}
      </div>
    </>
  );
}
