import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { createPortal } from 'react-dom';
import { useLocalizeText, useT, LocalText } from '../i18n/index.ts';
import { ExternalLink, FileText, Image as ImageIcon, Trash2, X } from 'lucide-react';
import type { Note } from '../lib/notes';
import CollapsibleSection from './CollapsibleSection';
import {
  MAX_MEDIA_PER_NOTE,
  deleteMedia,
  formatMediaBytes,
  mediaUrl,
  prepareAttachmentFile,
  uploadMedia,
  type NoteMediaItem,
} from '../lib/media';
import { acceptImagesAndPdf, readClipboardFiles } from '../lib/clipboard-files';
import { usePasteFiles } from '../components/usePasteFiles';
import { useDialogTrap } from '../components/useDialogTrap';
import '../note-attachments.css';

// Metinler i18n anahtarlarından (noteAtt.*) seçili dilde üretilir.
function useText() {
  const t = useT();
  return useMemo(
    () => ({
      heading: t('noteAtt.heading'),
      fileInputLabel: t('noteAtt.fileInputLabel'),
      demoDisabled: t('noteAtt.demoDisabled'),
      limitReached: t('notes.mediaLimit', { max: MAX_MEDIA_PER_NOTE }),
      preparing: (index: number, total: number) =>
        total > 1
          ? t('noteAtt.preparingImage', { index, total })
          : t('noteAtt.preparingFile'),
      uploading: (index: number, total: number) =>
        total > 1 ? t('noteAtt.uploadingMany', { index, total }) : t('noteAtt.uploading'),
      unexpectedError: t('noteAtt.unexpectedError'),
      saveFailed: t('noteAtt.saveFailed'),
      open: t('noteAtt.open'),
      openNewTab: t('noteAtt.openNewTab'),
      closePreview: t('noteAtt.closePreview'),
      previewImage: (name: string) => t('noteAtt.previewImage', { name }),
      removeLabel: (name: string) => t('noteAtt.removeLabel', { name }),
      removeConfirm: (name: string) => t('noteAtt.removeConfirm', { name }),
      fileFallback: t('noteAtt.fileFallback'),
      paste: (reason: 'unsupported' | 'denied' | 'empty') => t(`bulk.paste_${reason}`),
      pdfBadge: 'PDF',
    }),
    [t],
  );
}

type Props = {
  note: Note;
  demo?: boolean;
  busy?: boolean;
  onAttachMedia?: (item: NoteMediaItem) => Promise<boolean>;
  onRemoveMedia?: (item: NoteMediaItem) => Promise<boolean>;
  controlRef?: { current: NoteAttachmentsHandle | null };
  // disabledReason değişince üst bileşeni bilgilendirir (menü maddesi yeniden çizilsin).
  onDisabledReasonChange?: (reason: string | null) => void;
};

export type NoteAttachmentsHandle = {
  pick: () => void;
  /** "Panodan yapıştır": panodaki görsel/PDF'yi nota ekler (telefonda Ctrl+V yerine). */
  paste: () => void;
  // null → ekleme açık; metin → menü maddesi kapalı olmalı (önizleme / ek sınırı).
  disabledReason: string | null;
};

export default function NoteAttachments({
  note,
  demo = false,
  busy = false,
  onAttachMedia,
  onRemoveMedia,
  controlRef,
  onDisabledReasonChange,
}: Props) {
  const TEXT = useText();
  const lt = useLocalizeText();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const lightboxRef = useRef<HTMLDivElement | null>(null);
  const lightboxCloseRef = useRef<HTMLButtonElement | null>(null);
  const pasteFromClipboardRef = useRef<() => Promise<void>>(async () => {});
  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  const [statusText, setStatusText] = useState('');
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [previewItem, setPreviewItem] = useState<NoteMediaItem | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  const previewUrl = previewItem && !demo ? mediaUrl(previewItem.id) : null;

  useDialogTrap({
    active: Boolean(previewItem && previewUrl),
    dialogRef: lightboxRef,
    initialFocusRef: lightboxCloseRef,
    focusKey: previewItem?.id ?? null,
    onClose: () => setPreviewItem(null),
  });

  const attachments = note.media.filter(
    (item) => item.kind === 'image' || item.kind === 'pdf',
  );
  const totalMediaCount = note.media.length;
  const limitReached = totalMediaCount >= MAX_MEDIA_PER_NOTE;
  const controlsDisabled = demo || busy || uploading || removingId !== null;
  const addDisabled = controlsDisabled || limitReached || !onAttachMedia;

  async function handleFileSelection(event: ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.target.files ?? []);
    event.target.value = '';
    await uploadFiles(selected);
  }

  // Dosya seçici, Ctrl+V ve "Panodan yapıştır" aynı yükleme yolunu kullanır.
  async function uploadFiles(selected: File[]) {
    if (selected.length === 0 || addDisabled || !onAttachMedia) return;

    const controller = new AbortController();
    abortRef.current = controller;
    setUploading(true);
    setError('');

    let currentCount = totalMediaCount;
    const errors: string[] = [];

    try {
      for (let i = 0; i < selected.length; i++) {
        if (!mountedRef.current || controller.signal.aborted) break;
        if (currentCount >= MAX_MEDIA_PER_NOTE) {
          errors.push(TEXT.limitReached);
          break;
        }
        const file = selected[i];
        setStatusText(TEXT.preparing(i + 1, selected.length));
        const prepared = await prepareAttachmentFile(file);
        if (!mountedRef.current || controller.signal.aborted) break;
        if (!prepared.ok) {
          errors.push(`${file.name || TEXT.fileFallback}: ${lt(prepared.error)}`);
          continue;
        }

        setStatusText(TEXT.uploading(i + 1, selected.length));
        const uploaded = await uploadMedia({
          noteId: note.id,
          kind: prepared.kind,
          blob: prepared.blob,
          mime: prepared.mime,
          name: prepared.name,
          signal: controller.signal,
          queueOffline: true,
        });
        if (!mountedRef.current || controller.signal.aborted) break;
        if (!uploaded.ok) {
          errors.push(`${prepared.name}: ${lt(uploaded.error)}`);
          continue;
        }

        let attached = false;
        try {
          attached = await onAttachMedia(uploaded.item);
        } catch {
          attached = false;
        }
        if (!mountedRef.current) {
          if (!attached) void deleteMedia(uploaded.item.id);
          break;
        }
        if (!attached) {
          // Not kaydı başarısızsa sunucuda yetim medya nesnesi bırakma.
          void deleteMedia(uploaded.item.id);
          errors.push(TEXT.saveFailed);
          break;
        }
        currentCount++;
      }
    } catch {
      // Beklenmeyen istisna (okuma/küçültme/yükleme): sessizce reddetme, kullanıcıya göster.
      errors.push(TEXT.unexpectedError);
    } finally {
      if (mountedRef.current && errors.length > 0) {
        setError(errors.join(' '));
      }
      if (abortRef.current === controller) abortRef.current = null;
      if (mountedRef.current) {
        setUploading(false);
        setStatusText('');
      }
    }
  }

  async function handleRemove(item: NoteMediaItem) {
    if (controlsDisabled || !onRemoveMedia) return;
    if (typeof confirm === 'function' && !confirm(TEXT.removeConfirm(item.name))) return;
    setRemovingId(item.id);
    setError('');
    try {
      const removed = await onRemoveMedia(item);
      if (mountedRef.current && removed && previewItem?.id === item.id) {
        setPreviewItem(null);
      }
    } finally {
      if (mountedRef.current) setRemovingId(null);
    }
  }

  async function pasteFromClipboard() {
    if (addDisabled) return;
    const result = await readClipboardFiles(acceptImagesAndPdf);
    if (!mountedRef.current) return;
    if (result.ok) await uploadFiles(result.files);
    else setError(TEXT.paste(result.reason));
  }

  pasteFromClipboardRef.current = pasteFromClipboard;

  usePasteFiles({
    enabled: !addDisabled,
    accept: acceptImagesAndPdf,
    scopeRef: rootRef,
    onFiles: (files) => void uploadFiles(files),
  });

  // §9.1: "+ Ekle ▾" menüsü dosya seçiciyi buradan açar; boş durumda yalnızca gizli girdi kalır.
  useEffect(() => {
    if (!controlRef) return;
    const handle: NoteAttachmentsHandle = {
      pick: () => fileInputRef.current?.click(),
      paste: () => void pasteFromClipboardRef.current(),
      disabledReason: addDisabled
        ? demo
          ? TEXT.demoDisabled
          : limitReached
            ? TEXT.limitReached
            : ''
        : null,
    };
    controlRef.current = handle;
    onDisabledReasonChange?.(handle.disabledReason);
    return () => {
      if (controlRef.current === handle) controlRef.current = null;
    };
  }, [controlRef, addDisabled, demo, limitReached, onDisabledReasonChange, TEXT]);

  return (
    <div ref={rootRef} className="note-attachments" data-testid="note-attachments">
      {attachments.length > 0 && (
        <CollapsibleSection title={TEXT.heading} count={attachments.length}>
        <ul className="note-attachments-list">
          {attachments.map((item) => {
            const href = demo ? null : mediaUrl(item.id);
            const removing = removingId === item.id;
            return (
              <li
                key={item.id}
                className={`note-attachment-item note-attachment-${item.kind}`}
                data-attachment-id={item.id}
                data-attachment-kind={item.kind}
              >
                {item.kind === 'image' ? (
                  href ? (
                    <button
                      type="button"
                      className="note-attachment-thumb-btn"
                      aria-label={TEXT.previewImage(item.name)}
                      onClick={() => setPreviewItem(item)}
                    >
                      <img
                        src={href}
                        alt={item.name}
                        loading="lazy"
                        className="note-attachment-thumb"
                      />
                    </button>
                  ) : (
                    <div className="note-attachment-thumb-placeholder" aria-hidden="true">
                      <ImageIcon size={20} />
                    </div>
                  )
                ) : (
                  <div className="note-attachment-pdf-badge" aria-hidden="true">
                    <FileText size={18} />
                    <span>{TEXT.pdfBadge}</span>
                  </div>
                )}

                <div className="note-attachment-info">
                  <strong className="note-attachment-name" title={item.name}>
                    {item.name}
                  </strong>
                  <small className="note-attachment-size">{formatMediaBytes(item.bytes)}</small>
                </div>

                <div className="note-attachment-actions">
                  {href && (
                    <a
                      href={href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={
                        item.kind === 'pdf'
                          ? 'button secondary note-attachment-open-btn'
                          : 'text-button note-attachment-open-link'
                      }
                    >
                      <span>{TEXT.open}</span>
                      <ExternalLink size={13} aria-hidden="true" />
                    </a>
                  )}
                  <button
                    type="button"
                    className="icon-button danger"
                    disabled={controlsDisabled || removing || !onRemoveMedia}
                    aria-label={TEXT.removeLabel(item.name)}
                    onClick={() => handleRemove(item)}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
        </CollapsibleSection>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,application/pdf"
        multiple
        className="notes-sr-only"
        tabIndex={-1}
        aria-label={TEXT.fileInputLabel}
        data-testid="attachment-file-input"
        disabled={addDisabled}
        onChange={handleFileSelection}
      />

      {statusText && (
        <p className="note-attachment-status" role="status">
          {statusText}
        </p>
      )}

      {error && (
        <p className="notes-inline-error danger" role="alert">
          <LocalText text={error} />
        </p>
      )}

      {/* In the body: the note panel scrolls and blurs its backdrop, so a fixed layer inside it would be cut off. */}
      {previewItem && previewUrl && createPortal(
        <div
          ref={lightboxRef}
          className="note-lightbox-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={previewItem.name}
          onClick={(event) => {
            if (event.target === event.currentTarget) setPreviewItem(null);
          }}
        >
          <div className="note-lightbox-card">
            <header className="note-lightbox-header">
              <div className="note-lightbox-title">
                <strong>{previewItem.name}</strong>
                <small>{formatMediaBytes(previewItem.bytes)}</small>
              </div>
              <div className="note-lightbox-actions">
                <a
                  href={previewUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="button secondary notes-compact-btn"
                >
                  <span>{TEXT.openNewTab}</span>
                  <ExternalLink size={14} aria-hidden="true" />
                </a>
                <button
                  ref={lightboxCloseRef}
                  type="button"
                  className="icon-button"
                  aria-label={TEXT.closePreview}
                  onClick={() => setPreviewItem(null)}
                >
                  <X size={18} aria-hidden="true" />
                </button>
              </div>
            </header>
            <div className="note-lightbox-body">
              <img src={previewUrl} alt={previewItem.name} className="note-lightbox-img" />
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
