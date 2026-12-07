import type { Note } from '../lib/notes';
import CollapsibleSection from './CollapsibleSection';
import { drawingPreviewSrc } from './drawing';
import { useT } from '../i18n/index.ts';
import '../drawing.css';

type Props = {
  note: Note;
};

/** Eski notlarda kayıtlı çizimler için salt-okunur önizleme (düzenleyici v3 Faz 1'de kaldırıldı). */
export default function DrawingPanel({ note }: Props) {
  const t = useT();
  const preview = drawingPreviewSrc(note);
  if (!preview) return null;

  return (
    <div className="note-drawing" data-testid="note-drawing">
      <CollapsibleSection title={t('drawing.heading')}>
        <img className="note-drawing-preview" src={preview} alt={t('drawing.alt')} />
      </CollapsibleSection>
    </div>
  );
}
