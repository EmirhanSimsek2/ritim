import { useEffect, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowRightLeft,
  Boxes,
  CalendarClock,
  Check,
  ClipboardCopy,
  FolderOpen,
  NotebookText,
  PackageCheck,
  Plus,
  RotateCcw,
  ShoppingCart,
  Trash2,
  X,
} from 'lucide-react';
import Empty from '../components/Empty';
import { type InventoryItem } from '../lib/inventory';
import {
  MAX_DUE_YEAR,
  MAX_PART_QUANTITY,
  MIN_DUE_YEAR,
  PROJECT_KINDS,
  PROJECT_STATUSES,
  findInventoryMatch,
  isBomExpandedByDefault,
  partStatus,
  planTransfer,
  projectProgress,
  type Project,
  type ProjectKind,
  type ProjectPart,
  type ProjectStatus,
} from '../lib/projects';
import { type Course, type ProjectSpace } from '../lib/model';
import { useT } from '../i18n/index.ts';
import ProjectStepsSection from './ProjectStepsSection';

type DetailProps = {
  project: Project;
  items: InventoryItem[];
  courses: readonly Course[];
  loadingItems: boolean;
  busy: boolean;
  statusLabel: Record<ProjectStatus, string>;
  kindLabel: Record<ProjectKind, string>;
  partName: string;
  partQty: string;
  linkedItem: InventoryItem | null;
  suggestions: InventoryItem[];
  onBack: () => void;
  onRename: (name: string) => void;
  onNote: (note: string) => void;
  onStatus: (status: ProjectStatus) => void;
  onKind: (kind: ProjectKind | '') => void;
  onCourse: (courseId: string) => void;
  onDueDate: (dueDate: string) => Promise<boolean>;
  onLocation: (location: string) => void;
  onParkNote: (parkNote: string) => void;
  onAddStep: (text: string) => Promise<boolean>;
  onToggleStep: (stepId: string) => void;
  onRemoveStep: (stepId: string) => void;
  onAddToPlan?: () => void;
  spaces: readonly ProjectSpace[];
  allProjects: readonly Project[];
  onSpace: (spaceId: string | null) => void;
  onCreateSpace?: () => void;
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

/** One project's page; every change goes through the callbacks of ProjectsView. */
export default function ProjectDetail({
  project,
  items,
  courses,
  loadingItems,
  busy,
  statusLabel,
  kindLabel,
  partName,
  partQty,
  linkedItem,
  suggestions,
  onBack,
  onRename,
  onNote,
  onStatus,
  onKind,
  onCourse,
  onDueDate,
  onLocation,
  onParkNote,
  onAddStep,
  onToggleStep,
  onRemoveStep,
  onAddToPlan,
  spaces,
  allProjects,
  onSpace,
  onCreateSpace,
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
  const [dueDate, setDueDate] = useState(project.dueDate ?? '');
  const [parkNote, setParkNote] = useState(project.parkNote ?? '');
  const [location, setLocation] = useState(project.location ?? '');
  const [bomOpen, setBomOpen] = useState(() => isBomExpandedByDefault(project));

  useEffect(() => setName(project.name), [project.name]);
  useEffect(() => setNote(project.note), [project.note]);
  useEffect(() => setDueDate(project.dueDate ?? ''), [project.dueDate]);
  useEffect(() => setParkNote(project.parkNote ?? ''), [project.parkNote]);
  useEffect(() => setLocation(project.location ?? ''), [project.location]);
  useEffect(() => {
    if (isBomExpandedByDefault(project)) setBomOpen(true);
  }, [project.kind, project.parts.length]);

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
  const visibleSpaces = spaces.filter((space) => !space.archived || space.id === project.spaceId);
  const linkedSpace = project.spaceId ? (spaces.find((space) => space.id === project.spaceId) ?? null) : null;
  const visibleCourses = courses.filter((course) => !course.archived || course.id === project.courseId);
  const showCourseField = (project.kind === 'school' || Boolean(project.courseId)) && visibleCourses.length > 0;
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
          data-testid="project-status-select"
          disabled={busy}
          onChange={(event) => onStatus(event.target.value as ProjectStatus)}
        >
          {PROJECT_STATUSES.map((status) => (
            <option key={status} value={status}>
              {statusLabel[status]}
            </option>
          ))}
        </select>
      </div>

      <div className="projects-meta-grid">
        <label className="projects-meta-field">
          <span>{t('proj.kindLabel')}</span>
          <select
            value={project.kind ?? ''}
            aria-label={t('proj.kindLabel')}
            data-testid="project-kind-select"
            disabled={busy}
            onChange={(event) => onKind(event.target.value as ProjectKind | '')}
          >
            <option value="">{t('proj.kindOther')}</option>
            {PROJECT_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {kindLabel[kind]}
              </option>
            ))}
          </select>
        </label>

        {showCourseField && (
          <label className="projects-meta-field">
            <span>{t('proj.courseLabel')}</span>
            <select
              value={project.courseId ?? ''}
              aria-label={t('proj.courseLabel')}
              data-testid="project-course-select"
              disabled={busy}
              onChange={(event) => onCourse(event.target.value)}
            >
              <option value="">{t('proj.courseNone')}</option>
              {visibleCourses.map((course) => (
                <option key={course.id} value={course.id}>
                  {course.code} · {course.name}
                </option>
              ))}
            </select>
          </label>
        )}

        <label className="projects-meta-field">
          <span>
            <CalendarClock size={12} aria-hidden="true" /> {t('proj.dueDateLabel')}
          </span>
          <input
            type="date"
            min={`${MIN_DUE_YEAR}-01-01`}
            max={`${MAX_DUE_YEAR}-12-31`}
            value={dueDate}
            aria-label={t('proj.dueDateLabel')}
            data-testid="project-due-input"
            disabled={busy}
            onChange={(event) => setDueDate(event.target.value)}
            onBlur={() => {
              const saved = project.dueDate ?? '';
              if (dueDate === saved) return;
              // Kayıt reddedilirse (ör. 2000–2100 dışı yıl) alan kayıtlı değere döner; ekran ile veri ayrışmaz.
              void onDueDate(dueDate).then((ok) => {
                if (!ok) setDueDate(saved);
              });
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur();
            }}
          />
        </label>

        <label className="projects-meta-field projects-meta-wide">
          <span>
            <FolderOpen size={12} aria-hidden="true" /> {t('proj.locationLabel')}
          </span>
          <input
            value={location}
            maxLength={240}
            placeholder={t('proj.locationPlaceholder')}
            aria-label={t('proj.locationLabel')}
            data-testid="project-location-input"
            disabled={busy}
            onChange={(event) => setLocation(event.target.value)}
            onBlur={() => onLocation(location)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur();
            }}
          />
        </label>
      </div>

      <label className={`projects-park-box ${project.status === 'parked' ? 'is-parked' : ''}`}>
        <span>{t('proj.parkNoteLabel')}</span>
        <input
          value={parkNote}
          maxLength={300}
          placeholder={t('proj.parkNotePlaceholder')}
          aria-label={t('proj.parkNoteLabel')}
          data-testid="project-park-note-input"
          disabled={busy}
          onChange={(event) => setParkNote(event.target.value)}
          onBlur={() => onParkNote(parkNote)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
          }}
        />
      </label>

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

      <div className="projects-space-row" data-testid="project-space-row">
        {visibleSpaces.length > 0 ? (
          <label className="projects-space-label">
            <span>{t('proj.spaceLabel')}</span>
            <select
              value={linkedSpace ? linkedSpace.id : ''}
              disabled={busy}
              data-testid="project-space-select"
              onChange={(event) => onSpace(event.target.value || null)}
            >
              <option value="">{t('proj.spaceNone')}</option>
              {visibleSpaces.map((space) => {
                const owner = allProjects.find((p) => p.id !== project.id && p.spaceId === space.id);
                const label = `${space.code} · ${space.name}`;
                return (
                  <option key={space.id} value={space.id}>
                    {owner ? t('proj.spaceLinkedOther', { space: label, project: owner.name }) : label}
                  </option>
                );
              })}
            </select>
          </label>
        ) : (
          <span className="projects-space-label">
            <span>{t('proj.spaceLabel')}</span>
            <span>{t('proj.spaceNone')}</span>
          </span>
        )}
        {!linkedSpace && onCreateSpace && (
          <button
            type="button"
            className="text-button"
            disabled={busy}
            data-testid="project-create-space"
            onClick={onCreateSpace}
          >
            <Plus size={14} aria-hidden="true" />
            {t('proj.createSpace')}
          </button>
        )}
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

      <ProjectStepsSection
        project={project}
        busy={busy}
        onAddStep={onAddStep}
        onToggleStep={onToggleStep}
        onRemoveStep={onRemoveStep}
        onAddToPlan={onAddToPlan}
      />

      <details
        className="projects-bom-details"
        data-testid="project-bom-details"
        open={bomOpen}
        onToggle={(event) => setBomOpen(event.currentTarget.open)}
      >
        <summary className="projects-bom-summary">
          <span>{total > 0 ? t('proj.bomToggle') : t('proj.bomToggleEmpty')}</span>
          {total > 0 && <span className="projects-parts-count">{t('proj.progress', { ready, total })}</span>}
        </summary>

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
      </details>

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
