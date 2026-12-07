import { useMemo, useState, type FormEvent } from 'react';
import { useT, LocalText } from '../i18n/index.ts';
import { Plus, X } from 'lucide-react';
import { COURSES, type Course, type ProjectSpace } from '../lib/model';
import { NOTE_PRIORITIES, type Note } from '../lib/notes';
import {
  addNoteTags,
  formatSpaceSelection,
  parsePrioritySelection,
  parseSpaceSelection,
  removeNoteTag,
  SPACE_VALUE_INBOX,
  SPACE_VALUE_NONE,
  type NotePriority,
} from './detail';

// §9.1: Tür, aşama, BOM ve bağlantı düzenleyicileri arayüzden kalktı; veri modeli ve .md dışa aktarım korunur.
// Metinler i18n anahtarlarından (noteMeta.*, notes.priority*) seçili dilde üretilir.
function useText() {
  const t = useT();
  return useMemo(
    () => ({
      panelTitle: t('noteMeta.panelTitle'),
      spaceLabel: t('noteMeta.spaceLabel'),
      spaceInbox: t('noteMeta.spaceInbox'),
      spaceNone: t('noteMeta.spaceNone'),
      courseGroup: t('noteMeta.courseGroup'),
      projectGroup: t('noteMeta.projectGroup'),
      archivedGroup: t('noteMeta.archivedGroup'),
      archivedSuffix: t('noteMeta.archivedSuffix'),
      priorityLabel: t('noteMeta.priorityLabel'),
      priorityNone: t('noteMeta.priorityNone'),
      priorities: {
        high: t('notes.priorityHigh'),
        medium: t('notes.priorityMedium'),
        low: t('notes.priorityLow'),
      } as Record<NotePriority, string>,
      tagInputLabel: t('noteMeta.tagInputLabel'),
      tagPlaceholder: t('noteMeta.tagPlaceholder'),
      addTag: t('noteMeta.addTag'),
      removeTag: (tag: string) => t('noteMeta.removeTag', { tag }),
      toastSpace: t('noteMeta.toastSpace'),
      toastPriority: t('noteMeta.toastPriority'),
      toastTagAdded: t('noteMeta.toastTagAdded'),
      toastTagRemoved: t('noteMeta.toastTagRemoved'),
    }),
    [t],
  );
}

type Props = {
  note: Note;
  projectSpaces: readonly ProjectSpace[];
  /** Kullanıcının dersleri (`resolveCourses(state)`); verilmezse eski 6 sabit ders. */
  courses?: readonly Course[];
  busy: boolean;
  onChange: (patch: Partial<Note>, message: string) => Promise<boolean>;
  onTagClick?: (tag: string) => void;
};

export default function NoteDetailMeta({
  note,
  projectSpaces,
  courses = COURSES,
  busy,
  onChange,
  onTagClick,
}: Props) {
  const TEXT = useText();
  const [tagInput, setTagInput] = useState('');
  const [tagError, setTagError] = useState('');

  const activeProjects = projectSpaces.filter((space) => !space.archived);
  const activeCourseList = courses.filter((course) => !course.archived);
  const currentArchivedCourse =
    note.space?.type === 'course'
      ? courses.find((course) => course.id === note.space?.id && course.archived) ?? null
      : null;
  const currentArchivedProject =
    note.space?.type === 'project'
      ? projectSpaces.find((space) => space.id === note.space?.id && space.archived) ?? null
      : null;

  async function handleSpaceChange(value: string) {
    const parsed = parseSpaceSelection(value, projectSpaces, courses);
    if (!parsed.ok) return;
    await onChange(parsed.value, TEXT.toastSpace);
  }

  async function handlePriorityChange(value: string) {
    await onChange({ priority: parsePrioritySelection(value) }, TEXT.toastPriority);
  }

  async function handleAddTag(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || tagInput.trim() === '') return;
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

  return (
    <div className="note-meta-row" aria-label={TEXT.panelTitle} role="group" data-testid="note-detail-meta">
      <select
        className="note-meta-select"
        aria-label={TEXT.spaceLabel}
        disabled={busy}
        value={formatSpaceSelection(note)}
        onChange={(event) => handleSpaceChange(event.target.value)}
      >
        <option value={SPACE_VALUE_INBOX}>{TEXT.spaceInbox}</option>
        <option value={SPACE_VALUE_NONE}>{TEXT.spaceNone}</option>
        <optgroup label={TEXT.courseGroup}>
          {activeCourseList.map((course) => (
            <option key={course.id} value={`course:${course.id}`}>
              {course.code ? `${course.name} (${course.code})` : course.name}
            </option>
          ))}
          {currentArchivedCourse && (
            <option value={`course:${currentArchivedCourse.id}`}>
              {currentArchivedCourse.name} ({TEXT.archivedSuffix})
            </option>
          )}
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

      <select
        className="note-meta-select"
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

      <form className="note-tag-form" onSubmit={handleAddTag}>
        <input
          type="text"
          className="note-tag-input"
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
        <button
          type="submit"
          className="icon-button note-tag-add"
          aria-label={TEXT.addTag}
          disabled={busy || tagInput.trim() === ''}
        >
          <Plus size={14} aria-hidden="true" />
        </button>
      </form>

      {tagError && (
        <p className="notes-inline-error danger note-meta-error" role="alert">
          <LocalText text={tagError} />
        </p>
      )}
    </div>
  );
}
