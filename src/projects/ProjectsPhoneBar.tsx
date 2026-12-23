import type { Ref } from 'react';
import { ChevronDown, Filter, Plus } from 'lucide-react';
import { useT } from '../i18n/index.ts';

export const CREATE_FORM_ID = 'projects-create-form';
export const KIND_FILTER_ID = 'projects-kind-filters';

type Props = {
  createOpen: boolean;
  createDisabled: boolean;
  onToggleCreate: () => void;
  createRef: Ref<HTMLButtonElement>;
  kindOpen: boolean;
  /** Label of the chosen kind; null while every kind is shown. */
  kind: string | null;
  onToggleKind: () => void;
  kindRef: Ref<HTMLButtonElement>;
};

// Phones: one row that opens the create form and the kind filters.
export default function ProjectsPhoneBar({
  createOpen,
  createDisabled,
  onToggleCreate,
  createRef,
  kindOpen,
  kind,
  onToggleKind,
  kindRef,
}: Props) {
  const t = useT();
  return (
    <div className="projects-phone-bar">
      <button
        ref={createRef}
        type="button"
        className="button secondary"
        aria-expanded={createOpen}
        aria-controls={CREATE_FORM_ID}
        disabled={createDisabled}
        data-testid="project-new-toggle"
        onClick={onToggleCreate}
      >
        <Plus size={16} aria-hidden="true" />
        <span>{t('proj.newProject')}</span>
      </button>
      <button
        ref={kindRef}
        type="button"
        className={`projects-kind-toggle ${kind ? 'is-active' : ''}`}
        aria-expanded={kindOpen}
        aria-controls={KIND_FILTER_ID}
        data-testid="project-kind-toggle"
        onClick={onToggleKind}
      >
        <Filter size={14} aria-hidden="true" />
        <span>{kind ? t('proj.kindFilterActive', { kind }) : t('proj.kindFilter')}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
    </div>
  );
}
