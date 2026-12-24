import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { EditorContent, useEditor, useEditorState, type JSONContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import { createLowlight } from 'lowlight';
// highlight.js@11 exports haritası `lib/languages/*` import'unu ESM (`./es/languages/*.js`) olarak çözer.
import c from 'highlight.js/lib/languages/c';
import cpp from 'highlight.js/lib/languages/cpp';
import python from 'highlight.js/lib/languages/python';
import arduino from 'highlight.js/lib/languages/arduino';
import bash from 'highlight.js/lib/languages/bash';
import matlab from 'highlight.js/lib/languages/matlab';
import {
  Bold,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  List,
  ListChecks,
  ListOrdered,
  Code,
} from 'lucide-react';
import { noteText, type Note } from '../lib/notes.ts';
import type { NotesClient } from '../lib/notes-api.ts';
import {
  createNoteSaver,
  type NoteDraft,
  type NoteEditorHandle,
  type NoteSaver,
  type SaverState,
} from './note-saver.ts';
import { useLocalizeText, useT } from '../i18n/index.ts';
import '../note-editor.css';

// Metinler i18n anahtarlarından (noteEd.*) seçili dilde üretilir.
function useText() {
  const t = useT();
  return useMemo(
    () => ({
      editorLabel: t('noteEd.editorLabel'),
      toolbarLabel: t('noteEd.toolbarLabel'),
      h1: t('noteEd.h1'),
      h2: t('noteEd.h2'),
      h3: t('noteEd.h3'),
      bold: t('noteEd.bold'),
      italic: t('noteEd.italic'),
      bulletList: t('noteEd.bulletList'),
      orderedList: t('noteEd.orderedList'),
      taskList: t('noteEd.taskList'),
      inlineCode: t('noteEd.inlineCode'),
      codeBlock: t('noteEd.codeBlock'),
      codeLanguage: t('noteEd.codeLanguage'),
      autoLanguage: t('noteEd.autoLanguage'),
      statusDirty: t('noteEd.statusDirty'),
      statusSaving: t('noteEd.statusSaving'),
      statusSaved: t('noteEd.statusSaved'),
      statusQueued: t('noteEd.statusQueued'),
      statusError: (message: string) => t('noteEd.statusError', { message }),
      conflictTitle: t('noteEd.conflictTitle'),
      conflictBody: t('noteEd.conflictBody'),
      takeServer: t('noteEd.takeServer'),
      keepCopy: t('noteEd.keepCopy'),
      resolving: t('noteEd.resolving'),
    }),
    [t],
  );
}

// §4.4: yalnızca desteklenen 6 dil ve ESM yolları (lowlight `common` içindeki 37 dil paketi şişirmesin).
const lowlight = createLowlight({ c, cpp, python, arduino, bash, matlab });

const LANGUAGES: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'c', label: 'C' },
  { id: 'cpp', label: 'C++' },
  { id: 'python', label: 'Python' },
  { id: 'arduino', label: 'Arduino' },
  { id: 'matlab', label: 'MATLAB' },
  { id: 'bash', label: 'Bash' },
];

type Props = {
  note: Note;
  client: Pick<NotesClient, 'save'>;
  // §9.1: Üst bileşen başlık + editörü aynı kaydediciyle paylaşıyorsa buradan geçirir.
  saver?: NoteSaver;
  saverState?: SaverState;
  paused?: boolean;
  onSaved: (note: Note) => void;
  // Çakışma: sunucudaki notu al (null → sunucuda not artık yok).
  onTakeServer: (serverNote: Note | null) => Promise<boolean>;
  // Çakışma: yerel taslağı yeni bir not olarak sakla.
  onKeepCopy: (draft: NoteDraft, serverNote: Note | null) => Promise<boolean>;
  handleRef?: { current: NoteEditorHandle | null };
};

export default function NoteEditor({
  note,
  client,
  saver: externalSaver,
  saverState: externalSaverState,
  paused: externalPaused,
  onSaved,
  onTakeServer,
  onKeepCopy,
  handleRef,
}: Props) {
  const TEXT = useText();
  const lt = useLocalizeText();
  const [internalSaverState, setInternalSaverState] = useState<SaverState>({
    status: 'idle',
    error: '',
    serverNote: null,
  });
  const [resolving, setResolving] = useState(false);
  const [internalPaused, setInternalPaused] = useState(false);
  const paused = externalPaused ?? internalPaused;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const lastSyncedVersionRef = useRef(note.version);

  // Callback'ler her render'da değişebilir; kaydedici en güncel olanı çağırır.
  const [handlers] = useState(() => ({ onSaved }));
  handlers.onSaved = onSaved;

  const saver = useMemo(
    () =>
      externalSaver ??
      createNoteSaver({
        client,
        base: note,
        onSaved: (saved) => handlers.onSaved(saved),
        onState: setInternalSaverState,
      }),
    // Kaydedici not başına bir kez kurulur; sonraki prop değişimleri syncBase ile işlenir.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [externalSaver, client, note.id],
  );
  const saverRef = useRef(saver);
  saverRef.current = saver;

  const saverState = externalSaver
    ? (externalSaverState ?? externalSaver.getState())
    : internalSaverState;

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ codeBlock: false, link: false, underline: false }),
      TaskList,
      TaskItem.configure({ nested: true }),
      CodeBlockLowlight.configure({ lowlight }),
    ],
    content: note.doc as JSONContent,
    editorProps: {
      attributes: {
        class: 'note-editor-content',
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': TEXT.editorLabel,
      },
    },
    onUpdate: ({ editor: instance }) => {
      if (pausedRef.current) return;
      const json = instance.getJSON();
      saverRef.current.edit(json, noteText(json));
    },
  });

  const active = useEditorState({
    editor,
    selector: ({ editor: instance }) => ({
      h1: instance?.isActive('heading', { level: 1 }) ?? false,
      h2: instance?.isActive('heading', { level: 2 }) ?? false,
      h3: instance?.isActive('heading', { level: 3 }) ?? false,
      bold: instance?.isActive('bold') ?? false,
      italic: instance?.isActive('italic') ?? false,
      bulletList: instance?.isActive('bulletList') ?? false,
      orderedList: instance?.isActive('orderedList') ?? false,
      taskList: instance?.isActive('taskList') ?? false,
      code: instance?.isActive('code') ?? false,
      codeBlock: instance?.isActive('codeBlock') ?? false,
      language:
        (instance?.getAttributes('codeBlock').language as string | null | undefined) ?? '',
    }),
  });

  // Sayfa gizlenince / kapanırken bekleyen düzenlemeyi anında gönder; dış kaydedici varsa yaşam döngüsü üst bileşendedir.
  useEffect(() => {
    if (externalSaver) return;
    saver.setSilent(false);
    const flushNow = () => {
      void saver.flush();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushNow();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', flushNow);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', flushNow);
      saver.setSilent(true);
      flushNow();
    };
  }, [saver, externalSaver]);

  const conflict = saverState.status === 'conflict';
  const locked = conflict || paused;

  // Üst bileşenin şablon ekleme (flush), odak ve not silme (pause/resume/discard) eşgüdümü için kol.
  useEffect(() => {
    if (!handleRef) return;
    const handle: NoteEditorHandle = {
      noteId: note.id,
      flush: () => saver.flush(),
      // Silme/şablon sürerken yazım ve araç çubuğu kilitlenir: eski taslak sonradan yeni içeriğin üstüne yazılamaz.
      pause: () => {
        pausedRef.current = true;
        saver.pause();
        setInternalPaused(true);
        editor?.setEditable(false, false);
      },
      resume: () => {
        pausedRef.current = false;
        saver.resume();
        setInternalPaused(false);
        editor?.setEditable(saver.getState().status !== 'conflict', false);
      },
      discard: () => saver.discard(),
      focus: () => {
        editor?.commands.focus();
      },
    };
    handleRef.current = handle;
    return () => {
      if (handleRef.current === handle) handleRef.current = null;
    };
  }, [handleRef, note.id, saver, editor]);

  // Üst bileşen notu başka yolla güncellediyse (sabitle, şablon, yenile) taban sürümü ve içeriği eşle.
  useEffect(() => {
    if (!editor) return;
    const versionAdvanced = note.version > lastSyncedVersionRef.current;
    let canReload: boolean;
    if (externalSaver) {
      saver.syncBase(note);
      canReload = versionAdvanced && !saver.hasPending() && saver.getState().status !== 'conflict';
    } else {
      canReload = saver.syncBase(note);
    }
    if (note.version > lastSyncedVersionRef.current) {
      lastSyncedVersionRef.current = note.version;
    }
    if (canReload && JSON.stringify(editor.getJSON()) !== JSON.stringify(note.doc)) {
      editor.commands.setContent(note.doc as JSONContent, { emitUpdate: false });
    }
  }, [editor, note, saver, externalSaver]);

  useEffect(() => {
    editor?.setEditable(!locked, false);
  }, [editor, locked]);

  async function takeServer() {
    setResolving(true);
    try {
      const ok = await onTakeServer(saverState.serverNote);
      if (ok) saver.resolveConflict();
    } finally {
      setResolving(false);
    }
  }

  async function keepCopy() {
    if (!editor) return;
    setResolving(true);
    try {
      const json = editor.getJSON();
      const draft = saver.getDraft() ?? { title: note.title, doc: json, text: noteText(json) };
      const ok = await onKeepCopy(draft, saverState.serverNote);
      if (ok) saver.resolveConflict();
    } finally {
      setResolving(false);
    }
  }

  const statusText =
    saverState.status === 'dirty'
      ? TEXT.statusDirty
      : saverState.status === 'saving'
        ? TEXT.statusSaving
        : saverState.status === 'saved'
          ? saverState.queued
            ? TEXT.statusQueued
            : TEXT.statusSaved
          : saverState.status === 'error'
            ? TEXT.statusError(lt(saverState.error))
            : '';

  function tool(
    id: string,
    label: string,
    pressed: boolean,
    run: () => void,
    icon: ReactNode,
  ) {
    return (
      <button
        type="button"
        className="note-editor-btn"
        data-editor-action={id}
        aria-label={label}
        title={label}
        aria-pressed={pressed}
        disabled={!editor || locked}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          if (!editor || locked || pausedRef.current) return;
          run();
        }}
      >
        {icon}
      </button>
    );
  }

  const chain = () => editor!.chain().focus();

  return (
    <div className="note-editor" data-testid="note-editor">
      <div className="note-editor-toolbar" role="toolbar" aria-label={TEXT.toolbarLabel}>
        {tool('h1', TEXT.h1, active?.h1 ?? false, () => chain().toggleHeading({ level: 1 }).run(), <Heading1 size={16} aria-hidden="true" />)}
        {tool('h2', TEXT.h2, active?.h2 ?? false, () => chain().toggleHeading({ level: 2 }).run(), <Heading2 size={16} aria-hidden="true" />)}
        {tool('h3', TEXT.h3, active?.h3 ?? false, () => chain().toggleHeading({ level: 3 }).run(), <Heading3 size={16} aria-hidden="true" />)}
        <span className="note-editor-sep" aria-hidden="true" />
        {tool('bold', TEXT.bold, active?.bold ?? false, () => chain().toggleBold().run(), <Bold size={16} aria-hidden="true" />)}
        {tool('italic', TEXT.italic, active?.italic ?? false, () => chain().toggleItalic().run(), <Italic size={16} aria-hidden="true" />)}
        <span className="note-editor-sep" aria-hidden="true" />
        {tool('bulletList', TEXT.bulletList, active?.bulletList ?? false, () => chain().toggleBulletList().run(), <List size={16} aria-hidden="true" />)}
        {tool('orderedList', TEXT.orderedList, active?.orderedList ?? false, () => chain().toggleOrderedList().run(), <ListOrdered size={16} aria-hidden="true" />)}
        {tool('taskList', TEXT.taskList, active?.taskList ?? false, () => chain().toggleTaskList().run(), <ListChecks size={16} aria-hidden="true" />)}
        <span className="note-editor-sep" aria-hidden="true" />
        {tool('code', TEXT.inlineCode, active?.code ?? false, () => chain().toggleCode().run(), <Code size={16} aria-hidden="true" />)}
        {tool('codeBlock', TEXT.codeBlock, active?.codeBlock ?? false, () => chain().toggleCodeBlock().run(), <span aria-hidden="true">{'{ }'}</span>)}
        <select
          className="note-editor-lang"
          aria-label={TEXT.codeLanguage}
          data-editor-action="codeLanguage"
          disabled={!editor || locked || !active?.codeBlock}
          value={active?.language ?? ''}
          onChange={(event) => {
            if (!editor || locked || pausedRef.current) return;
            chain()
              .updateAttributes('codeBlock', { language: event.target.value || null })
              .run();
          }}
        >
          <option value="">{TEXT.autoLanguage}</option>
          {LANGUAGES.map((language) => (
            <option key={language.id} value={language.id}>
              {language.label}
            </option>
          ))}
        </select>
        <span
          className="note-editor-status"
          role="status"
          data-status={saverState.status}
        >
          {statusText}
        </span>
      </div>

      {conflict && (
        <div className="note-editor-conflict" role="alert" data-testid="note-editor-conflict">
          <strong>{TEXT.conflictTitle}</strong>
          <p>{TEXT.conflictBody}</p>
          <div className="note-editor-conflict-actions">
            <button
              type="button"
              className="button secondary"
              data-conflict-action="take-server"
              disabled={resolving}
              onClick={takeServer}
            >
              {resolving ? TEXT.resolving : TEXT.takeServer}
            </button>
            <button
              type="button"
              className="button primary"
              data-conflict-action="keep-copy"
              disabled={resolving}
              onClick={keepCopy}
            >
              {resolving ? TEXT.resolving : TEXT.keepCopy}
            </button>
          </div>
        </div>
      )}

      <div className="note-editor-surface">
        <EditorContent editor={editor} />
      </div>
    </div>
  );
}
