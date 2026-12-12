import { useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { useT, type MessageKey } from '../i18n/index.ts';
import { resolveCourses } from '../lib/academics';
import { deleteMedia, uploadMedia } from '../lib/media';
import type { TrackerState } from '../lib/model';
import type { Note } from '../lib/notes';
import type { NotesClient } from '../lib/notes-api';
import {
  clearPendingQuickCapture,
  hasQuickCaptureParam,
  matchGlobalShortcut,
  nextOverlayOnPaletteShortcut,
  stripQuickCaptureParam,
  type QuickCaptureMode,
} from '../lib/quick-capture';
import { attachMediaToNote } from '../lib/voice';
import type { LatestRef, Notify } from './types';

export type QuickOverlay =
  | { type: 'capture'; mode: QuickCaptureMode }
  | { type: 'palette' }
  | null;

type QuickCaptureInput = {
  demo: boolean;
  data: TrackerState | null;
  notesClient: NotesClient;
  quickOverlay: QuickOverlay;
  setQuickOverlay: Dispatch<SetStateAction<QuickOverlay>>;
  /** Açık bir modal varken kısayollar yakalama/palet açmaz. */
  modalOpen: boolean;
  /** False in the desktop focus window: it shows no palette or quick capture, so their shortcuts must not open
   *  an invisible overlay. */
  shortcutsEnabled?: boolean;
  busy: RefObject<boolean>;
  latest: LatestRef;
  setToast: Notify;
  onQuickCaptureConsumed?: () => void;
};

/**
 * Kıvılcım (hızlı not / ses) ve Ctrl+K paleti: genel kısayollar, `?hizli=` parametresinin tüketilmesi,
 * paletteki not listesi ve hızlı yakalamanın kayıt işleyicileri.
 */
export function useQuickCapture({
  demo,
  data,
  notesClient,
  quickOverlay,
  setQuickOverlay,
  modalOpen,
  shortcutsEnabled = true,
  busy,
  latest,
  setToast,
  onQuickCaptureConsumed,
}: QuickCaptureInput) {
  const t = useT();
  const tRef = useRef(t);
  tRef.current = t;
  const quickConsumedRef = useRef(false);
  const [notesRefreshKey, setNotesRefreshKey] = useState(0);
  const [paletteNotes, setPaletteNotes] = useState<Note[]>([]);
  const [paletteLoading, setPaletteLoading] = useState(false);
  const [paletteError, setPaletteError] = useState('');
  // §4.3 & §7.4: ?hizli= parametresi ve bekleyen kısayol yalnızca veriler yüklenip
  // yakalama arayüzü hazır olduğunda temizlenir; oturum düşerse giriş sonrasında korunur.
  useEffect(() => {
    if (!data || quickConsumedRef.current) return;
    quickConsumedRef.current = true;
    if (hasQuickCaptureParam(location.search)) {
      history.replaceState(
        null,
        '',
        stripQuickCaptureParam(location.pathname, location.search, location.hash),
      );
    }
    if (!demo) {
      clearPendingQuickCapture();
      onQuickCaptureConsumed?.();
    }
  }, [data, demo, onQuickCaptureConsumed]);
  useEffect(() => {
    if (quickOverlay?.type !== 'palette') return;
    const controller = new AbortController();
    setPaletteLoading(true);
    setPaletteError('');
    notesClient
      .list(controller.signal)
      .then((loaded) => {
        if (!controller.signal.aborted) setPaletteNotes(loaded);
      })
      .catch((cause) => {
        if (!controller.signal.aborted) {
          setPaletteError(
            cause instanceof Error ? cause.message : tRef.current('quick.notesLoadFailed'),
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setPaletteLoading(false);
      });
    return () => controller.abort();
  }, [quickOverlay, notesClient]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const shortcut = matchGlobalShortcut(event);
      if (!shortcut || busy.current || !shortcutsEnabled) return;
      if (shortcut === 'command-palette') {
        event.preventDefault();
        if (modalOpen) return;
        setQuickOverlay((current) => nextOverlayOnPaletteShortcut(current, false));
        return;
      }
      if (shortcut === 'quick-note') {
        if (modalOpen) return;
        event.preventDefault();
        setQuickOverlay({ type: 'capture', mode: 'note' });
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modalOpen, shortcutsEnabled]);
  // Önizlemede (demo) bildirimin başına "Önizleme · " eklenir.
  const quickToast = (message: string) => (demo ? t('demo.prefix', { message }) : message);
  // Kıvılcım bir alana kaydedildiyse bildirim alan adını söyler; yoksa gelen kutusu metni kalır.
  function quickSpaceToast(note: Note, spaceKey: MessageKey, inboxKey: MessageKey) {
    // notes/filter burada statik içe aktarılmaz (§0.8: Tracker src/notes/ modüllerini ana pakete çekmez).
    const current = latest.current.data;
    const space = note.space;
    const name =
      current && space
        ? space.type === 'project'
          ? current.projectSpaces?.find((item) => item.id === space.id)?.name
          : resolveCourses(current).find((course) => course.id === space.id)?.name
        : undefined;
    return name ? t(spaceKey, { space: name }) : t(inboxKey);
  }
  function rememberSavedNote(note: Note) {
    setNotesRefreshKey((n) => n + 1);
    setPaletteNotes((prev) => [note, ...prev.filter((item) => item.id !== note.id)]);
  }
  async function saveQuickTextNote(note: Note) {
    const result = await notesClient.save(note, 0);
    if (!result.ok) {
      return { ok: false as const, error: result.error };
    }
    rememberSavedNote(result.note);
    setToast(quickToast(quickSpaceToast(result.note, 'quick.toastNoteSpace', 'quick.toastNote')));
    return { ok: true as const, note: result.note };
  }
  async function attachQuickAudio(note: Note, media: Note['media'][number], blob: Blob) {
    // Önizlemede (demo) ağ yok: yükleme atlanır, yalnızca bellek-içi nota eklenir.
    if (!demo) {
      const uploaded = await uploadMedia({
        id: media.id,
        noteId: note.id,
        kind: 'audio',
        name: media.name,
        mime: media.mime,
        blob,
        queueOffline: true,
      });
      if (!uploaded.ok) return { ok: false as const, error: uploaded.error };
    }
    const next = attachMediaToNote(note, media);
    if (!next) {
      if (!demo) void deleteMedia(media.id);
      return { ok: false as const, error: t('quick.audioAttachFailed') };
    }
    const result = await notesClient.save(next, note.version);
    if (!result.ok) {
      if (!demo) void deleteMedia(media.id);
      return { ok: false as const, error: result.error };
    }
    rememberSavedNote(result.note);
    setToast(quickToast(quickSpaceToast(result.note, 'quick.toastVoiceSpace', 'quick.toastVoice')));
    return { ok: true as const };
  }
  return {
    notesRefreshKey,
    paletteNotes,
    paletteLoading,
    paletteError,
    resetPaletteNotes: () => setPaletteNotes([]),
    saveQuickTextNote,
    attachQuickAudio,
  };
}

export type SaveQuickTextNote = ReturnType<typeof useQuickCapture>['saveQuickTextNote'];
