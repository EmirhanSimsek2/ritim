import './excalidraw-env.ts';
import { useEffect, useRef, useState } from 'react';
import { Excalidraw, exportToSvg } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import { Check, X } from 'lucide-react';
import { useDialogTrap } from '../components/useDialogTrap';
import { buildScene, checkDrawingSave, isSceneObject, type DrawingScene } from './drawing';
import { useLocale, useT, LocalText } from '../i18n/index.ts';
import '../drawing.css';

// Excalidraw arayüz dili, uygulamanın seçili diline uyar.
const EXCALIDRAW_LANG = { tr: 'tr-TR', en: 'en' } as const;

type Props = {
  initialScene: DrawingScene | null;
  onSave: (scene: DrawingScene, svg: string) => Promise<string | null>;
  onClose: () => void;
};

type ExportArgs = Parameters<typeof exportToSvg>[0];

function sceneSignature(
  elements: readonly { id: string; version: number; isDeleted?: boolean }[],
  background: string,
  files: object,
): string {
  const parts = elements.filter((el) => !el.isDeleted).map((el) => `${el.id}:${el.version}`);
  return `${background}|${parts.join(',')}|${Object.keys(files).sort().join(',')}`;
}

export default function DrawingEditor({ initialScene, onSave, onClose }: Props) {
  const t = useT();
  const { locale } = useLocale();
  const TEXT = {
    title: t('drawing.heading'),
    close: t('drawing.close'),
    save: t('drawing.save'),
    saving: t('drawing.saving'),
    discardConfirm: t('drawing.discardConfirm'),
    saveError: t('drawing.saveError'),
  };
  const dialogRef = useRef<HTMLElement | null>(null);
  const latest = useRef<{ elements: ExportArgs['elements']; background: string; files: ExportArgs['files'] } | null>(null);
  const dirty = useRef(false);
  const baseline = useRef<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  function requestClose() {
    if (saving) return;
    if (dirty.current && typeof confirm === 'function' && !confirm(TEXT.discardConfirm)) return;
    onClose();
  }

  // Esc'i Excalidraw yönetir (menü/tuval/portal); diyalog yalnızca Kapat düğmesiyle kapanır.
  useDialogTrap({ active: true, dialogRef, onClose: requestClose, disabled: saving, closeOnEscape: false, trapFocus: false });

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (dirty.current) event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  async function handleSave() {
    if (saving) return;
    const current = latest.current;
    if (!current) {
      onClose();
      return;
    }
    setSaving(true);
    setError('');
    try {
      const scene = buildScene(current.elements, current.background, current.files as Record<string, unknown>);
      const live = scene.elements as ExportArgs['elements'];
      const svgEl = await exportToSvg({
        elements: live,
        appState: { exportBackground: true, viewBackgroundColor: current.background },
        files: current.files,
        exportPadding: 16,
        skipInliningFonts: true,
      } as ExportArgs);
      const svg = new XMLSerializer().serializeToString(svgEl);
      const check = checkDrawingSave(scene, svg);
      if (!check.ok) {
        setError(check.error);
        return;
      }
      const failure = await onSave(scene, svg);
      if (failure) {
        setError(failure || TEXT.saveError);
        return;
      }
      dirty.current = false;
      onClose();
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : TEXT.saveError);
    } finally {
      setSaving(false);
    }
  }

  const initialData = isSceneObject(initialScene)
    ? {
        elements: (initialScene.elements ?? []) as never,
        appState: { viewBackgroundColor: String((initialScene.appState as { viewBackgroundColor?: string } | undefined)?.viewBackgroundColor ?? '#ffffff') },
        files: (initialScene.files ?? {}) as never,
        scrollToContent: true,
      }
    : null;

  return (
    <div className="drawing-backdrop">
      <section
        ref={dialogRef}
        className="drawing-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={TEXT.title}
        data-testid="drawing-editor"
      >
        <header className="drawing-header">
          <h2>{TEXT.title}</h2>
          <div className="drawing-actions">
            <button type="button" className="button secondary" disabled={saving} onClick={requestClose}>
              <X size={15} aria-hidden="true" />
              {TEXT.close}
            </button>
            <button type="button" className="button primary" disabled={saving} onClick={() => void handleSave()}>
              <Check size={15} aria-hidden="true" />
              {saving ? TEXT.saving : TEXT.save}
            </button>
          </div>
        </header>
        {error && (
          <div className="error-banner drawing-error" role="alert">
            <LocalText text={error} />
          </div>
        )}
        <div className="drawing-canvas">
          <Excalidraw
            langCode={EXCALIDRAW_LANG[locale]}
            initialData={initialData}
            onChange={(elements, appState, files) => {
              // Yalnızca içerik (öğe sürümleri, arka plan, dosyalar) değişince kirli say;
              // kaydırma/yakınlaştırma/araç değişimleri onChange'i tetikler ama sahneyi değiştirmez.
              const signature = sceneSignature(elements, appState.viewBackgroundColor, files);
              if (baseline.current === null) baseline.current = signature;
              else if (signature !== baseline.current) dirty.current = true;
              latest.current = {
                elements,
                background: appState.viewBackgroundColor,
                files,
              };
            }}
          />
        </div>
      </section>
    </div>
  );
}
