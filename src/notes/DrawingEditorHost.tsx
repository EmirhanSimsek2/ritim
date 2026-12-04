import { Suspense, lazy } from 'react';
import ErrorBoundary from '../components/ErrorBoundary';
import type { DrawingScene } from './drawing';
import '../drawing.css';

// §5.1: Excalidraw (büyük paket) yalnızca çizim açılınca yüklenir; ilk açılış paketine girmez.
const DrawingEditor = lazy(() => import('./DrawingEditor'));

const TEXT = { loading: 'Çizim aracı yükleniyor…' };

type Props = {
  initialScene: DrawingScene | null;
  onSave: (scene: DrawingScene, svg: string) => Promise<string | null>;
  onClose: () => void;
};

export default function DrawingEditorHost(props: Props) {
  return (
    <ErrorBoundary scope="drawing-editor">
      <Suspense
        fallback={
          <div className="drawing-loading" role="status">
            {TEXT.loading}
          </div>
        }
      >
        <DrawingEditor {...props} />
      </Suspense>
    </ErrorBoundary>
  );
}
