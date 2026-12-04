import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  Camera,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Paperclip,
  Trash2,
  X,
} from 'lucide-react';
import type { Note } from '../lib/notes';
import {
  MAX_MEDIA_PER_NOTE,
  deleteMedia,
  formatMediaBytes,
  mediaUrl,
  prepareAttachmentFile,
  uploadMedia,
  type NoteMediaItem,
} from '../lib/media';
import '../note-attachments.css';

const TEXT = {
  heading: 'Ekler',
  empty: 'Henüz fotoğraf veya PDF eklenmedi.',
  pickFile: 'Fotoğraf / PDF seç',
  takePhoto: 'Fotoğraf çek',
  fileInputLabel: 'Fotoğraf veya PDF dosyası seç',
  cameraInputLabel: 'Kamera ile fotoğraf çek veya dosya seç',
  hint: 'Görseller en uzun kenar 2560 px olarak küçültülür (en fazla 10 MB; PDF 20 MB).',
  demoDisabled: 'Fotoğraf ve PDF ekleme önizlemede kapalı.',
  limitReached: `Bir nota en fazla ${MAX_MEDIA_PER_NOTE} ek yüklenebilir.`,
  preparing: (index: number, total: number) =>
    total > 1 ? `Görsel hazırlanıyor (${index}/${total})…` : 'Dosya hazırlanıyor…',
  uploading: (index: number, total: number) =>
    total > 1 ? `Yükleniyor (${index}/${total})…` : 'Yükleniyor…',
  unexpectedError: 'Dosya eklenirken beklenmeyen bir hata oluştu. Yeniden dene.',
  saveFailed: 'Ek yüklendi ancak not güncellenemedi. Yeniden dene.',
  open: 'Aç',
  openNewTab: 'Yeni sekmede aç',
  closePreview: 'Önizlemeyi kapat',
  previewImage: (name: string) => `${name} görselini büyüt`,
  removeLabel: (name: string) => `${name} ekini sil`,
  removeConfirm: (name: string) => `"${name}" eki kalıcı olarak silinsin mi?`,
  pdfBadge: 'PDF',
};

type Props = {
  note: Note;
  demo?: boolean;
  busy?: boolean;
  onAttachMedia?: (item: NoteMediaItem) => Promise<boolean>;
  onRemoveMedia?: (item: NoteMediaItem) => Promise<boolean>;
};

export default function NoteAttachments({
  note,
  demo = false,
  busy = false,
  onAttachMedia,
  onRemoveMedia,
}: Props) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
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

  useEffect(() => {
    if (!previewItem) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setPreviewItem(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewItem]);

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
          errors.push(`${file.name || 'Dosya'}: ${prepared.error}`);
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
        });
        if (!mountedRef.current || controller.signal.aborted) break;
        if (!uploaded.ok) {
          errors.push(`${prepared.name}: ${uploaded.error}`);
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

  const previewUrl = previewItem && !demo ? mediaUrl(previewItem.id) : null;

  return (
    <div className="notes-meta-section" data-testid="note-attachments">
      <div className="notes-meta-heading">
        <h3>{TEXT.heading}</h3>
        {attachments.length > 0 && <span className="notes-count">{attachments.length}</span>}
      </div>

      {attachments.length > 0 ? (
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
      ) : (
        <p className="muted notes-meta-empty">{TEXT.empty}</p>
      )}

      <div className="note-attachments-controls">
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*,application/pdf"
          capture="environment"
          className="notes-sr-only"
          aria-label={TEXT.cameraInputLabel}
          data-testid="attachment-camera-input"
          disabled={addDisabled}
          onChange={handleFileSelection}
        />
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*,application/pdf"
          multiple
          className="notes-sr-only"
          aria-label={TEXT.fileInputLabel}
          data-testid="attachment-file-input"
          disabled={addDisabled}
          onChange={handleFileSelection}
        />
        <button
          type="button"
          className="button secondary notes-compact-btn"
          data-attachment-action="pick"
          disabled={addDisabled}
          onClick={() => fileInputRef.current?.click()}
        >
          <Paperclip size={14} aria-hidden="true" />
          {TEXT.pickFile}
        </button>
        <button
          type="button"
          className="button secondary notes-compact-btn"
          data-attachment-action="camera"
          disabled={addDisabled}
          onClick={() => cameraInputRef.current?.click()}
        >
          <Camera size={14} aria-hidden="true" />
          {TEXT.takePhoto}
        </button>
      </div>

      {statusText && (
        <p className="note-attachment-status" role="status">
          {statusText}
        </p>
      )}

      {demo ? (
        <p className="helper notes-meta-hint note-attachments-demo-hint">{TEXT.demoDisabled}</p>
      ) : limitReached ? (
        <p className="helper notes-meta-hint">{TEXT.limitReached}</p>
      ) : (
        <p className="helper notes-meta-hint">{TEXT.hint}</p>
      )}

      {error && (
        <p className="notes-inline-error danger" role="alert">
          {error}
        </p>
      )}

      {previewItem && previewUrl && (
        <div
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
        </div>
      )}
    </div>
  );
}
