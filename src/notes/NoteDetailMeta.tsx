import { useState, type FormEvent } from 'react';
import { ArrowUpRight, Plus, Trash2, X } from 'lucide-react';
import { COURSES, type ProjectSpace } from '../lib/model';
import {
  NOTE_KINDS,
  NOTE_PRIORITIES,
  NOTE_STAGES,
  type Note,
  type NoteKind,
} from '../lib/notes';
import {
  addBomItem,
  addNoteLink,
  addNoteTags,
  changeNoteKind,
  formatSpaceSelection,
  isSafeHttpsUrl,
  parsePrioritySelection,
  parseSpaceSelection,
  parseStageSelection,
  removeBomItem,
  removeNoteLink,
  removeNoteTag,
  SPACE_VALUE_INBOX,
  SPACE_VALUE_NONE,
  toggleBomItem,
  updateBomItemQty,
  type NoteLinkKind,
  type NotePriority,
  type NoteStage,
} from './detail';

const TEXT = {
  panelTitle: 'Not ayrıntıları',
  spaceLabel: 'Alan',
  spaceInbox: 'Gelen Kutusu',
  spaceNone: 'Alan yok',
  courseGroup: 'Ders alanları',
  projectGroup: 'Proje alanları',
  archivedGroup: 'Arşivlenmiş proje alanı',
  archivedSuffix: 'Arşiv',
  kindLabel: 'Tür',
  kinds: {
    note: 'Not',
    idea: 'Fikir',
    lab: 'Lab / Ders',
  } as Record<NoteKind, string>,
  stageLabel: 'Aşama',
  stageNone: 'Aşama yok',
  stages: {
    idea: 'Fikir',
    research: 'Araştırma',
    design: 'Tasarım',
    prototype: 'Prototip',
    done: 'Tamamlandı',
  } as Record<NoteStage, string>,
  priorityLabel: 'Öncelik',
  priorityNone: 'Öncelik yok',
  priorities: {
    high: 'Yüksek',
    medium: 'Orta',
    low: 'Düşük',
  } as Record<NotePriority, string>,
  tagsHeading: 'Etiketler',
  tagsEmpty: 'Henüz etiket yok.',
  tagInputLabel: 'Yeni etiket',
  tagPlaceholder: 'etiket ekle (ör. esp32, güç)',
  add: 'Ekle',
  removeTag: (tag: string) => `${tag} etiketini kaldır`,
  bomHeading: 'Malzeme listesi (BOM)',
  bomEmpty: 'Henüz malzeme eklenmedi.',
  bomPartLabel: 'Parça adı',
  bomPartPlaceholder: 'Parça adı (ör. ESP32-WROOM-32)',
  bomQtyLabel: 'Adet',
  bomNoteLabel: 'Malzeme notu',
  bomNotePlaceholder: 'Kısa not (isteğe bağlı)',
  bomDecrease: (part: string) => `${part} adedini azalt`,
  bomIncrease: (part: string) => `${part} adedini artır`,
  bomRemove: (part: string) => `${part} malzemesini sil`,
  bomToggle: (part: string) => `${part} tamamlandı`,
  linksHeading: 'Bağlantılar',
  linksEmpty: 'Henüz bağlantı eklenmedi.',
  linkUrlLabel: 'Bağlantı adresi',
  linkUrlPlaceholder: 'https://...',
  linkTitleLabel: 'Bağlantı başlığı',
  linkTitlePlaceholder: 'Başlık (isteğe bağlı)',
  linkKindLabel: 'Bağlantı türü',
  linkKinds: {
    datasheet: 'Datasheet',
    github: 'GitHub',
    other: 'Diğer',
  } as Record<NoteLinkKind, string>,
  linkHttpsHint: 'Yalnızca https:// ile başlayan bağlantılar eklenebilir.',
  linkRemove: (label: string) => `${label} bağlantısını sil`,
  toastSpace: 'Alan güncellendi',
  toastKind: 'Not türü güncellendi',
  toastStage: 'Aşama güncellendi',
  toastPriority: 'Öncelik güncellendi',
  toastTagAdded: 'Etiket eklendi',
  toastTagRemoved: 'Etiket kaldırıldı',
  toastBomAdded: 'Malzeme eklendi',
  toastBomUpdated: 'Malzeme listesi güncellendi',
  toastBomRemoved: 'Malzeme silindi',
  toastLinkAdded: 'Bağlantı eklendi',
  toastLinkRemoved: 'Bağlantı silindi',
};

type Props = {
  note: Note;
  projectSpaces: readonly ProjectSpace[];
  busy: boolean;
  onChange: (patch: Partial<Note>, message: string) => Promise<boolean>;
  onTagClick?: (tag: string) => void;
};

export default function NoteDetailMeta({
  note,
  projectSpaces,
  busy,
  onChange,
  onTagClick,
}: Props) {
  const [tagInput, setTagInput] = useState('');
  const [tagError, setTagError] = useState('');

  const [bomPart, setBomPart] = useState('');
  const [bomQty, setBomQty] = useState('1');
  const [bomNote, setBomNote] = useState('');
  const [bomError, setBomError] = useState('');

  const [linkUrl, setLinkUrl] = useState('');
  const [linkLabel, setLinkLabel] = useState('');
  const [linkKind, setLinkKind] = useState<NoteLinkKind>('datasheet');
  const [linkError, setLinkError] = useState('');

  const activeProjects = projectSpaces.filter((space) => !space.archived);
  const currentArchivedProject =
    note.space?.type === 'project'
      ? projectSpaces.find((space) => space.id === note.space?.id && space.archived) ?? null
      : null;

  const doneBomCount = note.bom.filter((item) => item.done).length;

  async function handleSpaceChange(value: string) {
    const parsed = parseSpaceSelection(value, projectSpaces);
    if (!parsed.ok) return;
    await onChange(parsed.value, TEXT.toastSpace);
  }

  async function handleKindChange(value: string) {
    if (!(NOTE_KINDS as readonly string[]).includes(value)) return;
    await onChange(changeNoteKind(note, value as NoteKind), TEXT.toastKind);
  }

  async function handleStageChange(value: string) {
    if (note.kind !== 'idea') return;
    await onChange({ stage: parseStageSelection(value) }, TEXT.toastStage);
  }

  async function handlePriorityChange(value: string) {
    await onChange({ priority: parsePrioritySelection(value) }, TEXT.toastPriority);
  }

  async function handleAddTag(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const result = addNoteTags(note.tags, tagInput);
    if (!result.ok) {
      setTagError(result.error);
      return;
    }
    setTagError('');
    if (await onChange({ tags: result.value }, TEXT.toastTagAdded)) {
      setTagInput('');
    }
  }

  async function handleRemoveTag(tag: string) {
    if (busy) return;
    setTagError('');
    await onChange({ tags: removeNoteTag(note.tags, tag) }, TEXT.toastTagRemoved);
  }

  async function handleAddBom(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const result = addBomItem(note.bom, { part: bomPart, qty: bomQty, note: bomNote });
    if (!result.ok) {
      setBomError(result.error);
      return;
    }
    setBomError('');
    if (await onChange({ bom: result.value }, TEXT.toastBomAdded)) {
      setBomPart('');
      setBomQty('1');
      setBomNote('');
    }
  }

  async function handleToggleBom(id: string) {
    if (busy) return;
    setBomError('');
    await onChange({ bom: toggleBomItem(note.bom, id) }, TEXT.toastBomUpdated);
  }

  async function handleBomQtyStep(id: string, nextQty: number) {
    if (busy) return;
    const result = updateBomItemQty(note.bom, id, nextQty);
    if (!result.ok) {
      setBomError(result.error);
      return;
    }
    setBomError('');
    await onChange({ bom: result.value }, TEXT.toastBomUpdated);
  }

  async function handleRemoveBom(id: string) {
    if (busy) return;
    setBomError('');
    await onChange({ bom: removeBomItem(note.bom, id) }, TEXT.toastBomRemoved);
  }

  async function handleAddLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const result = addNoteLink(note.links, {
      url: linkUrl,
      label: linkLabel,
      kind: linkKind,
    });
    if (!result.ok) {
      setLinkError(result.error);
      return;
    }
    setLinkError('');
    if (await onChange({ links: result.value }, TEXT.toastLinkAdded)) {
      setLinkUrl('');
      setLinkLabel('');
    }
  }

  async function handleRemoveLink(id: string) {
    if (busy) return;
    setLinkError('');
    await onChange({ links: removeNoteLink(note.links, id) }, TEXT.toastLinkRemoved);
  }

  return (
    <aside className="notes-meta-panel" aria-label={TEXT.panelTitle} data-testid="note-detail-meta">
      <div className="notes-meta-section">
        <div className="notes-meta-grid">
          <label className="field notes-meta-field">
            <span>{TEXT.spaceLabel}</span>
            <select
              aria-label={TEXT.spaceLabel}
              disabled={busy}
              value={formatSpaceSelection(note)}
              onChange={(event) => handleSpaceChange(event.target.value)}
            >
              <option value={SPACE_VALUE_INBOX}>{TEXT.spaceInbox}</option>
              <option value={SPACE_VALUE_NONE}>{TEXT.spaceNone}</option>
              <optgroup label={TEXT.courseGroup}>
                {COURSES.map((course) => (
                  <option key={course.id} value={`course:${course.id}`}>
                    {course.name} ({course.code})
                  </option>
                ))}
              </optgroup>
              {activeProjects.length > 0 && (
                <optgroup label={TEXT.projectGroup}>
                  {activeProjects.map((space) => (
                    <option key={space.id} value={`project:${space.id}`}>
                      {space.name} ({space.code})
                    </option>
                  ))}
                </optgroup>
              )}
              {currentArchivedProject && (
                <optgroup label={TEXT.archivedGroup}>
                  <option value={`project:${currentArchivedProject.id}`}>
                    {currentArchivedProject.name} ({currentArchivedProject.code}) · {TEXT.archivedSuffix}
                  </option>
                </optgroup>
              )}
            </select>
          </label>

          <label className="field notes-meta-field">
            <span>{TEXT.kindLabel}</span>
            <select
              aria-label={TEXT.kindLabel}
              disabled={busy}
              value={note.kind}
              onChange={(event) => handleKindChange(event.target.value)}
            >
              {NOTE_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {TEXT.kinds[kind]}
                </option>
              ))}
            </select>
          </label>

          {note.kind === 'idea' && (
            <label className="field notes-meta-field">
              <span>{TEXT.stageLabel}</span>
              <select
                aria-label={TEXT.stageLabel}
                disabled={busy}
                value={note.stage ?? ''}
                onChange={(event) => handleStageChange(event.target.value)}
              >
                <option value="">{TEXT.stageNone}</option>
                {NOTE_STAGES.map((stage) => (
                  <option key={stage} value={stage}>
                    {TEXT.stages[stage]}
                  </option>
                ))}
              </select>
            </label>
          )}

          <label className="field notes-meta-field">
            <span>{TEXT.priorityLabel}</span>
            <select
              aria-label={TEXT.priorityLabel}
              disabled={busy}
              value={note.priority ?? ''}
              onChange={(event) => handlePriorityChange(event.target.value)}
            >
              <option value="">{TEXT.priorityNone}</option>
              {NOTE_PRIORITIES.map((priority) => (
                <option key={priority} value={priority}>
                  {TEXT.priorities[priority]}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      <div className="notes-meta-section">
        <div className="notes-meta-heading">
          <h3>{TEXT.tagsHeading}</h3>
          {note.tags.length > 0 && <span className="notes-count">{note.tags.length}</span>}
        </div>
        {note.tags.length > 0 ? (
          <div className="notes-tag-edit-list">
            {note.tags.map((tag) => (
              <span key={tag} className="notes-tag-pill">
                {onTagClick ? (
                  <button
                    type="button"
                    className="notes-tag-pill-label"
                    onClick={() => onTagClick(tag)}
                  >
                    #{tag}
                  </button>
                ) : (
                  <span className="notes-tag-pill-label">#{tag}</span>
                )}
                <button
                  type="button"
                  className="notes-tag-pill-remove"
                  disabled={busy}
                  aria-label={TEXT.removeTag(tag)}
                  onClick={() => handleRemoveTag(tag)}
                >
                  <X size={13} aria-hidden="true" />
                </button>
              </span>
            ))}
          </div>
        ) : (
          <p className="muted notes-meta-empty">{TEXT.tagsEmpty}</p>
        )}
        <form className="notes-inline-form" onSubmit={handleAddTag}>
          <input
            type="text"
            aria-label={TEXT.tagInputLabel}
            placeholder={TEXT.tagPlaceholder}
            value={tagInput}
            maxLength={120}
            disabled={busy}
            onChange={(event) => {
              setTagInput(event.target.value);
              if (tagError) setTagError('');
            }}
          />
          <button type="submit" className="button secondary notes-compact-btn" disabled={busy}>
            <Plus size={14} aria-hidden="true" />
            {TEXT.add}
          </button>
        </form>
        {tagError && (
          <p className="notes-inline-error danger" role="alert">
            {tagError}
          </p>
        )}
      </div>

      <div className="notes-meta-section">
        <div className="notes-meta-heading">
          <h3>{TEXT.bomHeading}</h3>
          {note.bom.length > 0 && (
            <span className="pill">
              {doneBomCount}/{note.bom.length}
            </span>
          )}
        </div>
        {note.bom.length > 0 ? (
          <ul className="notes-bom-list">
            {note.bom.map((item) => (
              <li key={item.id} className={item.done ? 'done' : ''}>
                <label className="notes-bom-check">
                  <input
                    type="checkbox"
                    checked={item.done}
                    disabled={busy}
                    aria-label={TEXT.bomToggle(item.part)}
                    onChange={() => handleToggleBom(item.id)}
                  />
                  <span className="notes-bom-text">
                    <strong>{item.part}</strong>
                    {item.note && <small>{item.note}</small>}
                  </span>
                </label>
                <div className="notes-bom-controls">
                  <div className="notes-qty-stepper">
                    <button
                      type="button"
                      className="icon-button notes-qty-btn"
                      disabled={busy || item.qty <= 1}
                      aria-label={TEXT.bomDecrease(item.part)}
                      onClick={() => handleBomQtyStep(item.id, item.qty - 1)}
                    >
                      −
                    </button>
                    <span className="notes-qty-value">×{item.qty}</span>
                    <button
                      type="button"
                      className="icon-button notes-qty-btn"
                      disabled={busy || item.qty >= 100000}
                      aria-label={TEXT.bomIncrease(item.part)}
                      onClick={() => handleBomQtyStep(item.id, item.qty + 1)}
                    >
                      +
                    </button>
                  </div>
                  <button
                    type="button"
                    className="icon-button danger"
                    disabled={busy}
                    aria-label={TEXT.bomRemove(item.part)}
                    onClick={() => handleRemoveBom(item.id)}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted notes-meta-empty">{TEXT.bomEmpty}</p>
        )}
        <form className="notes-bom-form" onSubmit={handleAddBom}>
          <div className="notes-bom-form-row">
            <input
              type="text"
              aria-label={TEXT.bomPartLabel}
              placeholder={TEXT.bomPartPlaceholder}
              value={bomPart}
              maxLength={120}
              disabled={busy}
              onChange={(event) => {
                setBomPart(event.target.value);
                if (bomError) setBomError('');
              }}
            />
            <input
              type="number"
              className="notes-bom-qty-input"
              aria-label={TEXT.bomQtyLabel}
              min={1}
              max={100000}
              step={1}
              value={bomQty}
              disabled={busy}
              onChange={(event) => {
                setBomQty(event.target.value);
                if (bomError) setBomError('');
              }}
            />
          </div>
          <div className="notes-inline-form">
            <input
              type="text"
              aria-label={TEXT.bomNoteLabel}
              placeholder={TEXT.bomNotePlaceholder}
              value={bomNote}
              maxLength={200}
              disabled={busy}
              onChange={(event) => {
                setBomNote(event.target.value);
                if (bomError) setBomError('');
              }}
            />
            <button type="submit" className="button secondary notes-compact-btn" disabled={busy}>
              <Plus size={14} aria-hidden="true" />
              {TEXT.add}
            </button>
          </div>
        </form>
        {bomError && (
          <p className="notes-inline-error danger" role="alert">
            {bomError}
          </p>
        )}
      </div>

      <div className="notes-meta-section">
        <div className="notes-meta-heading">
          <h3>{TEXT.linksHeading}</h3>
          {note.links.length > 0 && <span className="notes-count">{note.links.length}</span>}
        </div>
        {note.links.length > 0 ? (
          <ul className="notes-links-list">
            {note.links.map((link) => {
              const safeUrl = isSafeHttpsUrl(link.url);
              const displayLabel = link.label || link.url;
              return (
                <li key={link.id}>
                  <div className="notes-link-main">
                    <span className="note-meta-pill">{TEXT.linkKinds[link.kind]}</span>
                    {safeUrl ? (
                      <a
                        href={link.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-button notes-link-anchor"
                      >
                        <span>{displayLabel}</span>
                        <ArrowUpRight size={14} aria-hidden="true" />
                      </a>
                    ) : (
                      <span className="muted">{displayLabel}</span>
                    )}
                  </div>
                  <button
                    type="button"
                    className="icon-button danger"
                    disabled={busy}
                    aria-label={TEXT.linkRemove(displayLabel)}
                    onClick={() => handleRemoveLink(link.id)}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="muted notes-meta-empty">{TEXT.linksEmpty}</p>
        )}
        <form className="notes-link-form" onSubmit={handleAddLink}>
          <input
            type="url"
            aria-label={TEXT.linkUrlLabel}
            placeholder={TEXT.linkUrlPlaceholder}
            value={linkUrl}
            maxLength={500}
            disabled={busy}
            onChange={(event) => {
              setLinkUrl(event.target.value);
              if (linkError) setLinkError('');
            }}
          />
          <div className="notes-link-form-row">
            <input
              type="text"
              aria-label={TEXT.linkTitleLabel}
              placeholder={TEXT.linkTitlePlaceholder}
              value={linkLabel}
              maxLength={120}
              disabled={busy}
              onChange={(event) => {
                setLinkLabel(event.target.value);
                if (linkError) setLinkError('');
              }}
            />
            <select
              aria-label={TEXT.linkKindLabel}
              value={linkKind}
              disabled={busy}
              onChange={(event) => setLinkKind(event.target.value as NoteLinkKind)}
            >
              <option value="datasheet">{TEXT.linkKinds.datasheet}</option>
              <option value="github">{TEXT.linkKinds.github}</option>
              <option value="other">{TEXT.linkKinds.other}</option>
            </select>
            <button type="submit" className="button secondary notes-compact-btn" disabled={busy}>
              <Plus size={14} aria-hidden="true" />
              {TEXT.add}
            </button>
          </div>
          <p className="helper notes-meta-hint">{TEXT.linkHttpsHint}</p>
        </form>
        {linkError && (
          <p className="notes-inline-error danger" role="alert">
            {linkError}
          </p>
        )}
      </div>
    </aside>
  );
}
