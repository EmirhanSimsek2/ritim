import { useEffect, useRef, useState } from 'react';
import { PenTool } from 'lucide-react';
import type { Note } from '../lib/notes';
import type { NotesClient } from '../lib/notes-api';
import CollapsibleSection from './CollapsibleSection';
import DrawingEditorHost from './DrawingEditorHost';
import { drawingPreviewSrc, isSceneObject, type DrawingScene } from './drawing';
import { useT, LocalText } from '../i18n/index.ts';

export type DrawingPanelHandle = { open: () => void };

type Props = {
  note: Note;
  client: NotesClient;
  busy: boolean;
  onSaveDrawing: (note: Note, scene: DrawingScene, svg: string) => Promise<string | null>;
  // §9.1: "+ Ekle ▾" menüsündeki "Çizim" maddesi editörü buradan açar.
  controlRef?: { current: DrawingPanelHandle | null };
  // Telefonda çizim editörü açılmaz (Excalidraw dar ekranda kararsız); önizleme görünür kalır.
  allowEdit?: boolean;
};

export default function DrawingPanel({ note, client, busy, onSaveDrawing, controlRef, allowEdit = true }: Props) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [scene, setScene] = useState<DrawingScene | null>(null);
  const preview = drawingPreviewSrc(note);

  async function openEditor() {
    if (loading || busy || !allowEdit) return;
    setError('');
    let loaded: DrawingScene | null = null;
    if (note.drawing) {
      setLoading(true);
      try {
        const raw = await client.getScene(note.id);
        loaded = isSceneObject(raw) ? raw : null;
      } catch (cause) {
        setError(cause instanceof Error && cause.message ? cause.message : t('drawing.sceneError'));
        return;
      } finally {
        setLoading(false);
      }
    }
    setScene(loaded);
    setOpen(true);
  }

  // openEditor her render'da yenilenir; kol en güncel kapanımı çağırır.
  const openEditorRef = useRef(openEditor);
  openEditorRef.current = openEditor;
  useEffect(() => {
    if (!controlRef) return;
    const handle: DrawingPanelHandle = { open: () => void openEditorRef.current() };
    controlRef.current = handle;
    return () => {
      if (controlRef.current === handle) controlRef.current = null;
    };
  }, [controlRef]);

  return (
    <div className="note-drawing" data-testid="note-drawing">
      {preview && (
        <CollapsibleSection title={t('drawing.heading')}>
          <img className="note-drawing-preview" src={preview} alt={t('drawing.alt')} />
          {allowEdit && (
            <button
              type="button"
              className="text-button note-drawing-edit"
              disabled={busy || loading}
              onClick={() => void openEditor()}
            >
              <PenTool size={14} aria-hidden="true" />
              {loading ? t('drawing.opening') : t('drawing.edit')}
            </button>
          )}
        </CollapsibleSection>
      )}
      {error && (
        <div className="error-banner" role="alert">
          <LocalText text={error} />
        </div>
      )}
      {open && allowEdit && (
        <DrawingEditorHost
          initialScene={scene}
          onSave={(nextScene, svg) => onSaveDrawing(note, nextScene, svg)}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}
