import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useT, type MessageKey, LocalText } from '../i18n/index.ts';
import { Archive, ArchiveRestore, Check, FolderOpen, FolderPlus, Palette, Pencil, Plus, X } from 'lucide-react';
import type { ProjectSpace } from '../lib/model';
import { findProjectForSpace, type Project } from '../lib/projects';
import {
  DEFAULT_PROJECT_SPACE_COLOR,
  PROJECT_SPACE_COLORS,
  type ProjectSpaceAction,
} from '../lib/project-spaces';

// Varsayılan renk örneklerinin (lib/project-spaces.ts) çevrilmiş adları; hex → anahtar.
const COLOR_NAME_KEYS: Record<string, MessageKey> = {
  '#3c8c6c': 'spaces.color.sage',
  '#22c55e': 'spaces.color.emerald',
  '#389789': 'spaces.color.teal',
  '#06b6d4': 'spaces.color.cyan',
  '#6b9eca': 'spaces.color.sky',
  '#3b82f6': 'spaces.color.cobalt',
  '#6c7be4': 'spaces.color.indigo',
  '#8b5cf6': 'spaces.color.violet',
  '#ae77bd': 'spaces.color.lavender',
  '#d946ef': 'spaces.color.orchid',
  '#c96b7b': 'spaces.color.rose',
  '#ef4444': 'spaces.color.crimson',
  '#f97316': 'spaces.color.coral',
  '#c98056': 'spaces.color.cinnamon',
  '#ceab45': 'spaces.color.mustard',
  '#94a3b8': 'spaces.color.silver',
};

// Metinler i18n anahtarlarından (spaces.*) seçili dilde üretilir.
function useText() {
  const t = useT();
  return useMemo(
    () => ({
      colorName: (hex: string, fallback: string) => {
        const key = COLOR_NAME_KEYS[hex.toLowerCase()];
        return key ? t(key) : fallback;
      },
      heading: t('spaces.heading'),
      newSpace: t('spaces.newSpace'),
      noProjects: t('spaces.noProjects'),
      editButton: (name: string) => t('spaces.editButton', { name }),
      createTitle: t('spaces.createTitle'),
      editTitle: t('spaces.editTitle'),
      closeForm: t('spaces.closeForm'),
      nameLabel: t('spaces.nameLabel'),
      namePlaceholder: t('spaces.namePlaceholder'),
      codeLabel: t('spaces.codeLabel'),
      codePlaceholder: t('spaces.codePlaceholder'),
      colorLabel: t('spaces.colorLabel'),
      customColorLabel: t('spaces.color.custom'),
      createSubmit: t('spaces.createSubmit'),
      saveSubmit: t('spaces.saveSubmit'),
      cancel: t('spaces.cancel'),
      archive: t('spaces.archive'),
      unarchive: t('spaces.unarchive'),
      archiveHint: t('spaces.archiveHint'),
      archivedSummary: (count: number) => t('spaces.archivedSummary', { count }),
      nameRequired: t('spaces.nameRequired'),
      codeRequired: t('spaces.codeRequired'),
      linkedProjectLabel: t('spaces.linkedProject'),
      linkedNone: t('spaces.linkedNone'),
      linkedElsewhere: (project: string, space: string) =>
        t('spaces.projectLinkedElsewhere', { project, space }),
      createProjectToo: t('spaces.createProjectToo'),
      createProjectNow: t('spaces.createProjectNow'),
      openProject: (project: string) => t('spaces.openProject', { project }),
    }),
    [t],
  );
}

type FormMode = { type: 'create' } | { type: 'edit'; space: ProjectSpace } | null;

type Props = {
  projectSpaces: readonly ProjectSpace[];
  spaceCounts: Record<string, number>;
  selectedSpaceKey: string | null;
  busy: boolean;
  onSelectSpace: (spaceKey: string | null) => void;
  onAction?: (action: ProjectSpaceAction) => Promise<boolean>;
  onEditingChange?: (editing: boolean) => void;
  /** Proje ↔ Alan 1:1 bağı (tek gerçek kaynak `Project.spaceId`). */
  projects?: readonly Project[];
  onOpenProject?: (projectId: string) => void;
  /** Diyalog doğrudan bu alanın düzenleme formuyla açılır ("Projeye bağla"). */
  initialEditSpaceId?: string | null;
};

const NO_PROJECTS: readonly Project[] = [];

export default function ProjectSpaceManager({
  projectSpaces,
  spaceCounts,
  selectedSpaceKey,
  busy,
  onSelectSpace,
  onAction,
  onEditingChange,
  projects = NO_PROJECTS,
  onOpenProject,
  initialEditSpaceId = null,
}: Props) {
  const TEXT = useText();
  const initialEdit =
    onAction && initialEditSpaceId
      ? (projectSpaces.find((space) => space.id === initialEditSpaceId) ?? null)
      : null;
  const [mode, setMode] = useState<FormMode>(() => (initialEdit ? { type: 'edit', space: initialEdit } : null));
  const [name, setName] = useState(initialEdit?.name ?? '');
  const [code, setCode] = useState(initialEdit?.code ?? '');
  const [color, setColor] = useState<string>(initialEdit?.color ?? DEFAULT_PROJECT_SPACE_COLOR);
  const [formError, setFormError] = useState('');
  const [linkedId, setLinkedId] = useState(
    () => (initialEdit ? (findProjectForSpace(projects, initialEdit.id)?.id ?? '') : ''),
  );
  const [createProjectToo, setCreateProjectToo] = useState(false);
  const editingSpaceId = mode?.type === 'edit' ? mode.space.id : null;
  const originalLinkedId = editingSpaceId ? (findProjectForSpace(projects, editingSpaceId)?.id ?? '') : '';
  const spaceById = useMemo(() => new Map(projectSpaces.map((space) => [space.id, space])), [projectSpaces]);
  const projectOptions = useMemo(
    () =>
      [...projects].sort((a, b) => {
        const aArchived = a.status === 'archived' ? 1 : 0;
        const bArchived = b.status === 'archived' ? 1 : 0;
        return aArchived - bArchived || a.name.localeCompare(b.name, 'tr');
      }),
    [projects],
  );

  const activeSpaces = projectSpaces.filter((space) => !space.archived);
  const archivedSpaces = projectSpaces.filter((space) => space.archived);
  const colorSwatches: readonly { readonly hex: string; readonly label: string }[] =
    PROJECT_SPACE_COLORS.some(
      (swatch) => swatch.hex.toLowerCase() === color.toLowerCase(),
    )
      ? PROJECT_SPACE_COLORS
      : [{ hex: color, label: color }, ...PROJECT_SPACE_COLORS];

  useEffect(() => {
    onEditingChange?.(mode !== null);
    return () => onEditingChange?.(false);
  }, [mode, onEditingChange]);

  function openCreate() {
    setMode({ type: 'create' });
    setName('');
    setCode('');
    setColor(DEFAULT_PROJECT_SPACE_COLOR);
    setFormError('');
    setLinkedId('');
    setCreateProjectToo(false);
  }

  function openEdit(space: ProjectSpace) {
    setMode({ type: 'edit', space });
    setName(space.name);
    setCode(space.code);
    setColor(space.color);
    setFormError('');
    setLinkedId(findProjectForSpace(projects, space.id)?.id ?? '');
    setCreateProjectToo(false);
  }

  function closeForm() {
    setMode(null);
    setFormError('');
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await submitForm(mode?.type === 'create' && createProjectToo);
  }

  // `createProject`: alan adıyla yeni proje oluşturup bağlar (oluşturma onay kutusu / düzenlemede "+ Proje oluştur").
  async function submitForm(createProject: boolean) {
    if (!onAction || !mode || busy) return;
    const trimmedName = name.trim();
    const trimmedCode = code.trim();
    if (!trimmedName || trimmedName.length > 60) {
      setFormError(TEXT.nameRequired);
      return;
    }
    if (!trimmedCode || trimmedCode.length > 12) {
      setFormError(TEXT.codeRequired);
      return;
    }
    setFormError('');
    const link = createProject
      ? { createProject: true }
      : mode.type === 'create'
        ? linkedId
          ? { linkedProjectId: linkedId }
          : {}
        : linkedId !== originalLinkedId
          ? { linkedProjectId: linkedId || null }
          : {};
    const action: ProjectSpaceAction =
      mode.type === 'create'
        ? { type: 'create', name: trimmedName, code: trimmedCode, color, ...link }
        : { type: 'edit', id: mode.space.id, name: trimmedName, code: trimmedCode, color, ...link };
    if (await onAction(action)) {
      closeForm();
    }
  }

  async function handleArchiveToggle(space: ProjectSpace, archived: boolean) {
    if (!onAction || busy) return;
    setFormError('');
    if (await onAction({ type: 'archive', id: space.id, archived })) {
      if (archived && selectedSpaceKey === `project:${space.id}`) {
        onSelectSpace(null);
      }
      if (mode?.type === 'edit' && mode.space.id === space.id) {
        closeForm();
      }
    }
  }

  function renderProjectBadge(space: ProjectSpace) {
    const linked = findProjectForSpace(projects, space.id);
    if (!linked) return null;
    return (
      <button
        type="button"
        className="notes-space-project-badge"
        data-testid={`space-project-badge-${space.id}`}
        aria-label={TEXT.openProject(linked.name)}
        title={TEXT.openProject(linked.name)}
        disabled={!onOpenProject}
        onClick={() => onOpenProject?.(linked.id)}
      >
        <FolderOpen size={13} aria-hidden="true" />
        <span>{linked.name}</span>
      </button>
    );
  }

  return (
    <div className="notes-projects-block" data-testid="project-space-manager">
      <div className="notes-projects-header">
        <h3>{TEXT.heading}</h3>
        {onAction && (
          <button
            type="button"
            className="text-button"
            disabled={busy}
            onClick={openCreate}
          >
            <Plus size={14} aria-hidden="true" />
            {TEXT.newSpace}
          </button>
        )}
      </div>

      {activeSpaces.length > 0 ? (
        <div className="notes-spaces-grid">
          {activeSpaces.map((space) => {
            const key = `project:${space.id}`;
            const selected = selectedSpaceKey === key;
            return (
              <div key={space.id} className="notes-space-item">
                <button
                  type="button"
                  className={`notes-space-chip ${selected ? 'selected' : ''}`}
                  aria-pressed={selected}
                  onClick={() => onSelectSpace(selected ? null : key)}
                >
                  <i className="notes-space-dot" style={{ background: space.color }} />
                  <span className="notes-space-name">{space.name}</span>
                  <small>{space.code}</small>
                  <span className="notes-count">{spaceCounts[key] ?? 0}</span>
                </button>
                {renderProjectBadge(space)}
                {onAction && (
                  <button
                    type="button"
                    className="icon-button notes-space-edit-btn"
                    disabled={busy}
                    aria-label={TEXT.editButton(space.name)}
                    onClick={() => openEdit(space)}
                  >
                    <Pencil size={14} aria-hidden="true" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <p className="muted">{TEXT.noProjects}</p>
      )}

      {mode && onAction && (
        <form
          className="notes-space-form"
          aria-label={mode.type === 'create' ? TEXT.createTitle : TEXT.editTitle}
          onSubmit={handleSubmit}
        >
          <div className="notes-space-form-header">
            <strong>{mode.type === 'create' ? TEXT.createTitle : TEXT.editTitle}</strong>
            <button
              type="button"
              className="icon-button"
              disabled={busy}
              aria-label={TEXT.closeForm}
              onClick={closeForm}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
          <div className="notes-space-form-fields">
            <label className="field notes-meta-field">
              <span>{TEXT.nameLabel}</span>
              <input
                type="text"
                required
                maxLength={60}
                placeholder={TEXT.namePlaceholder}
                value={name}
                disabled={busy}
                onChange={(event) => {
                  setName(event.target.value);
                  if (formError) setFormError('');
                }}
              />
            </label>
            <label className="field notes-meta-field">
              <span>{TEXT.codeLabel}</span>
              <input
                type="text"
                required
                maxLength={12}
                placeholder={TEXT.codePlaceholder}
                value={code}
                disabled={busy}
                onChange={(event) => {
                  setCode(event.target.value);
                  if (formError) setFormError('');
                }}
              />
            </label>
          </div>
          <div className="notes-color-picker">
            <span>{TEXT.colorLabel}</span>
            <div className="notes-color-swatches" role="group" aria-label={TEXT.colorLabel}>
              {colorSwatches.map((swatch) => {
                const active = color.toLowerCase() === swatch.hex.toLowerCase();
                return (
                  <button
                    key={swatch.hex}
                    type="button"
                    className={`notes-color-swatch ${active ? 'selected' : ''}`}
                    style={{ background: swatch.hex }}
                    aria-label={TEXT.colorName(swatch.hex, swatch.label)}
                    aria-pressed={active}
                    disabled={busy}
                    onClick={() => setColor(swatch.hex)}
                  >
                    {active && <Check size={14} aria-hidden="true" />}
                  </button>
                );
              })}
              <label
                className="notes-color-swatch notes-color-custom"
                title={TEXT.customColorLabel}
                aria-label={TEXT.customColorLabel}
              >
                <Palette size={14} aria-hidden="true" />
                <input
                  type="color"
                  className="notes-color-custom-input"
                  data-testid="custom-space-color-input"
                  aria-label={TEXT.customColorLabel}
                  value={/^#[0-9a-fA-F]{6}$/.test(color) ? color : DEFAULT_PROJECT_SPACE_COLOR}
                  disabled={busy}
                  onChange={(event) => setColor(event.target.value)}
                />
              </label>
            </div>
          </div>
          <div className="notes-space-link">
            <label className="field notes-meta-field">
              <span>{TEXT.linkedProjectLabel}</span>
              <select
                value={linkedId}
                disabled={busy || createProjectToo}
                data-testid="space-linked-project"
                onChange={(event) => setLinkedId(event.target.value)}
              >
                <option value="">{TEXT.linkedNone}</option>
                {projectOptions.map((project) => {
                  const other =
                    project.spaceId && project.spaceId !== editingSpaceId
                      ? spaceById.get(project.spaceId)
                      : undefined;
                  return (
                    <option key={project.id} value={project.id}>
                      {other ? TEXT.linkedElsewhere(project.name, other.name) : project.name}
                    </option>
                  );
                })}
              </select>
            </label>
            {mode.type === 'create' ? (
              <label className="notes-space-create-project">
                <input
                  type="checkbox"
                  checked={createProjectToo}
                  disabled={busy}
                  data-testid="space-create-project"
                  onChange={(event) => setCreateProjectToo(event.target.checked)}
                />
                <span>{TEXT.createProjectToo}</span>
              </label>
            ) : (
              !originalLinkedId && (
                <button
                  type="button"
                  className="text-button notes-space-create-project-btn"
                  disabled={busy}
                  data-testid="space-create-project-now"
                  onClick={() => void submitForm(true)}
                >
                  <FolderPlus size={14} aria-hidden="true" />
                  {TEXT.createProjectNow}
                </button>
              )
            )}
          </div>
          {formError && (
            <p className="notes-inline-error danger" role="alert">
              <LocalText text={formError} />
            </p>
          )}
          <div className="notes-space-form-actions">
            <button type="submit" className="button primary" disabled={busy}>
              {mode.type === 'create' ? TEXT.createSubmit : TEXT.saveSubmit}
            </button>
            <button
              type="button"
              className="button secondary"
              disabled={busy}
              onClick={closeForm}
            >
              {TEXT.cancel}
            </button>
            {mode.type === 'edit' && (
              <button
                type="button"
                className="button secondary"
                disabled={busy}
                onClick={() => handleArchiveToggle(mode.space, !mode.space.archived)}
              >
                {mode.space.archived ? (
                  <ArchiveRestore size={15} aria-hidden="true" />
                ) : (
                  <Archive size={15} aria-hidden="true" />
                )}
                {mode.space.archived ? TEXT.unarchive : TEXT.archive}
              </button>
            )}
          </div>
          {mode.type === 'edit' && <p className="helper notes-meta-hint">{TEXT.archiveHint}</p>}
        </form>
      )}

      {archivedSpaces.length > 0 && (
        <details className="notes-archived-spaces">
          <summary>{TEXT.archivedSummary(archivedSpaces.length)}</summary>
          <ul className="notes-archived-spaces-list">
            {archivedSpaces.map((space) => {
              const key = `project:${space.id}`;
              return (
                <li key={space.id}>
                  <span className="notes-archived-space-label">
                    <i className="notes-space-dot" style={{ background: space.color }} />
                    <strong>{space.name}</strong>
                    <small>{space.code}</small>
                    <span className="notes-count">{spaceCounts[key] ?? 0}</span>
                  </span>
                  {renderProjectBadge(space)}
                  {onAction && (
                    <div className="notes-archived-space-actions">
                      <button
                        type="button"
                        className="text-button"
                        disabled={busy}
                        onClick={() => openEdit(space)}
                      >
                        <Pencil size={13} aria-hidden="true" />
                        {TEXT.editTitle}
                      </button>
                      <button
                        type="button"
                        className="text-button"
                        disabled={busy}
                        onClick={() => handleArchiveToggle(space, false)}
                      >
                        <ArchiveRestore size={13} aria-hidden="true" />
                        {TEXT.unarchive}
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </details>
      )}
    </div>
  );
}
