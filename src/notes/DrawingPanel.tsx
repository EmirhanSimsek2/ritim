import { useState } from 'react';
import { PenTool } from 'lucide-react';
import type { Note } from '../lib/notes';
import type { NotesClient } from '../lib/notes-api';
import DrawingEditorHost from './DrawingEditorHost';
import { drawingPreviewSrc, isSceneObject, type DrawingScene } from './drawing';

const TEXT = {
  heading: 'Çizim',
  add: 'Çizim ekle',
  edit: 'Çizimi düzenle',
  opening: 'Açılıyor…',
  alt: 'Not çizimi önizlemesi',
  sceneError: 'Çizim sahnesi yüklenemedi.',
};

type Props = {
  note: Note;
  client: NotesClient;
  busy: boolean;
  onSaveDrawing: (note: Note, scene: DrawingScene, svg: string) => Promise<string | null>;
};

export default function DrawingPanel({ note, client, busy, onSaveDrawing }: Props) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [scene, setScene] = useState<DrawingScene | null>(null);
  const preview = drawingPreviewSrc(note);

  async function openEditor() {
    if (loading || busy) return;
    setError('');
    let loaded: DrawingScene | null = null;
    if (note.drawing) {
      setLoading(true);
      try {
        const raw = await client.getScene(note.id);
        loaded = isSceneObject(raw) ? raw : null;
      } catch (cause) {
        setError(cause instanceof Error && cause.message ? cause.message : TEXT.sceneError);
        return;
      } finally {
        setLoading(false);
      }
    }
    setScene(loaded);
    setOpen(true);
  }

  return (
    <section className="note-drawing" aria-label={TEXT.heading} data-testid="note-drawing">
      <div className="note-drawing-heading">
        <h3>{TEXT.heading}</h3>
        <button
          type="button"
          className="button secondary"
          disabled={busy || loading}
          onClick={() => void openEditor()}
        >
          <PenTool size={15} aria-hidden="true" />
          {loading ? TEXT.opening : note.drawing ? TEXT.edit : TEXT.add}
        </button>
      </div>
      {preview && <img className="note-drawing-preview" src={preview} alt={TEXT.alt} />}
      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}
      {open && (
        <DrawingEditorHost
          initialScene={scene}
          onSave={(nextScene, svg) => onSaveDrawing(note, nextScene, svg)}
          onClose={() => setOpen(false)}
        />
      )}
    </section>
  );
}
