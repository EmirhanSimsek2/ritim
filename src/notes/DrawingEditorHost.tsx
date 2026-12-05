import { Suspense, lazy } from 'react';
import ErrorBoundary from '../components/ErrorBoundary';
import type { DrawingScene } from './drawing';
import { useT } from '../i18n/index.ts';
import '../drawing.css';

// §5.1: Excalidraw (büyük paket) yalnızca çizim açılınca yüklenir; ilk açılış paketine girmez.
const DrawingEditor = lazy(() => import('./DrawingEditor'));

type Props = {
  initialScene: DrawingScene | null;
  onSave: (scene: DrawingScene, svg: string) => Promise<string | null>;
  onClose: () => void;
};

export default function DrawingEditorHost(props: Props) {
  const t = useT();
  return (
    <ErrorBoundary scope="drawing-editor">
      <Suspense
        fallback={
          <div className="drawing-loading" role="status">
            {t('drawing.loadingTool')}
          </div>
        }
      >
        <DrawingEditor {...props} />
      </Suspense>
    </ErrorBoundary>
  );
}
