import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Camera, ChevronDown, Download, ImagePlus, Trash2, X } from 'lucide-react';
import { activeCourses, activeTerm, resolveCourses } from '../lib/academics';
import {
  buildStoreZipParts,
  fetchAllCoursePhotos,
  coursePhotoFileUrl,
  MAX_PHOTO_BATCH,
  readJpegExifTimestamp,
  suggestPhotoClassification,
  timestampToIstanbul,
  type CoursePhoto,
} from '../lib/course-photos';
import { prepareAttachmentFile } from '../lib/media';
import { useDialogTrap } from './useDialogTrap';
import { formatDate, type TrackerState } from '../lib/model';
import { INTL_LOCALES, LocalText, useLocale, useT } from '../i18n/index.ts';
import { Field } from './FormFields';
import '../course-photos.css';

type Props = {
  state: TrackerState;
  demo?: boolean;
  readOnly?: boolean;
  onNotice?: (message: string) => void;
};

type StagedItem = {
  localId: string;
  file: File;
  previewUrl: string;
  takenDate: string;
  takenAt: number;
};

type StagedBatch = {
  items: StagedItem[];
  courseId: string;
  termId: string;
  week: number;
  takenDate: string;
  dateOverridden: boolean;
  caption: string;
  matchedFromSchedule: boolean;
};

function isNarrowViewport(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(max-width: 720px)').matches
    );
  } catch {
    return false;
  }
}

export default function CoursePhotosSection({
  state,
  demo = false,
  readOnly = false,
  onNotice,
}: Props) {
  const t = useT();
  const intl = INTL_LOCALES[useLocale().locale];
  const allCourses = resolveCourses(state);
  const selectableCourses = activeCourses(state);
  const term = activeTerm(state);
  const courseMap = useMemo(() => new Map(allCourses.map((c) => [c.id, c])), [allCourses]);

  const [photos, setPhotos] = useState<CoursePhoto[]>([]);
  const [loading, setLoading] = useState(!demo);
  const [galleryOpen, setGalleryOpen] = useState(() => !isNarrowViewport());
  const [filterCourse, setFilterCourse] = useState('all');
  const [filterWeek, setFilterWeek] = useState('all');
  const [staged, setStaged] = useState<StagedBatch | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ done: number; total: number } | null>(null);
  const [zipping, setZipping] = useState(false);
  const [error, setError] = useState('');
  const [lightbox, setLightbox] = useState<CoursePhoto | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const lightboxRef = useRef<HTMLDivElement | null>(null);
  // Esc ile kapanır, Tab pencerede kalır, kapanınca odak açan küçük resme döner.
  useDialogTrap({ active: !!lightbox, dialogRef: lightboxRef, focusKey: lightbox?.id ?? null, onClose: () => setLightbox(null) });

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const pickerInputRef = useRef<HTMLInputElement | null>(null);
  const previewUrlsRef = useRef<Set<string>>(new Set());

  function revokePreviewUrl(url: string) {
    if (!url) return;
    previewUrlsRef.current.delete(url);
    if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url);
  }

  function clearStaged() {
    setStaged((prev) => {
      if (prev) prev.items.forEach((item) => revokePreviewUrl(item.previewUrl));
      return null;
    });
  }

  function removeStagedItem(localId: string) {
    setStaged((prev) => {
      if (!prev) return null;
      const target = prev.items.find((i) => i.localId === localId);
      if (target) revokePreviewUrl(target.previewUrl);
      const rest = prev.items.filter((i) => i.localId !== localId);
      return rest.length > 0 ? { ...prev, items: rest } : null;
    });
  }

  useEffect(() => {
    if (demo) return;
    let cancelled = false;
    setLoading(true);
    void fetchAllCoursePhotos((url) => fetch(url, { credentials: 'same-origin' }))
      .then((all) => {
        if (!cancelled) setPhotos(all);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [demo]);

  useEffect(() => {
    const urls = previewUrlsRef.current;
    return () => {
      urls.forEach((url) => {
        if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url);
      });
      urls.clear();
    };
  }, []);

  async function readFileItem(file: File): Promise<{
    item: StagedItem;
    suggestion: ReturnType<typeof suggestPhotoClassification>;
  }> {
    // Canvas sıkıştırma EXIF'i sildiği için çekim zamanı önce okunur.
    let ts = timestampToIstanbul(file.lastModified || Date.now());
    try {
      const head = new Uint8Array(await file.slice(0, 131072).arrayBuffer());
      const exif = readJpegExifTimestamp(head);
      if (exif) ts = exif;
    } catch {
      // EXIF okunamazsa lastModified / şimdiki zaman kullanılır.
    }
    const suggestion = suggestPhotoClassification(state, ts);
    const previewUrl =
      typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : '';
    if (previewUrl) previewUrlsRef.current.add(previewUrl);
    return {
      item: {
        localId: crypto.randomUUID(),
        file,
        previewUrl,
        takenDate: suggestion.takenDate,
        takenAt: suggestion.takenAt,
      },
      suggestion,
    };
  }

  async function stageFiles(files: File[]) {
    if (files.length === 0) return;
    setError('');
    const existingCount = staged?.items.length ?? 0;
    const remainingSlots = Math.max(0, MAX_PHOTO_BATCH - existingCount);
    if (remainingSlots === 0) {
      setError(t('photos.errBatchLimit', { max: MAX_PHOTO_BATCH }));
      return;
    }
    const trimmed = files.length > remainingSlots;
    const batchFiles = files.slice(0, remainingSlots);
    const prepared = await Promise.all(batchFiles.map((file) => readFileItem(file)));
    if (prepared.length === 0) return;
    if (trimmed) {
      setError(t('photos.errBatchLimit', { max: MAX_PHOTO_BATCH }));
    }
    const first = prepared[0].suggestion;
    const newItems = prepared.map((p) => p.item);
    setStaged((prev) => {
      if (prev) {
        return { ...prev, items: [...prev.items, ...newItems] };
      }
      return {
        items: newItems,
        courseId: first.courseId,
        termId: first.termId,
        week: first.week,
        takenDate: first.takenDate,
        dateOverridden: false,
        caption: '',
        matchedFromSchedule: first.matchedFromSchedule,
      };
    });
  }

  function handleFileInput(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (files.length > 0) void stageFiles(files);
  }

  async function saveStaged(andCaptureAnother: boolean) {
    if (!staged || staged.items.length === 0 || uploading || demo || readOnly) return;
    const snapshot = staged;
    const total = snapshot.items.length;
    setUploading(true);
    setUploadProgress({ done: 0, total });
    setError('');
    const failedItems: StagedItem[] = [];
    const uploadedPhotos: CoursePhoto[] = [];
    let lastError = '';
    let stopEarly = false;

    try {
      for (let i = 0; i < snapshot.items.length; i++) {
        const item = snapshot.items[i];
        if (stopEarly) {
          failedItems.push(item);
          continue;
        }
        try {
          const prepared = await prepareAttachmentFile(item.file);
          if (!prepared.ok) {
            lastError = prepared.error;
            failedItems.push(item);
            continue;
          }
          // Kimlik hazırlarken üretilir: yeniden denemede aynı kimlik gider, sunucu çift kayıt açmaz.
          const id = item.localId.toLowerCase();
          const params = new URLSearchParams({
            id,
            courseId: snapshot.courseId,
            termId: snapshot.termId,
            week: String(snapshot.week),
            takenDate: snapshot.dateOverridden ? snapshot.takenDate : item.takenDate,
            takenAt: String(item.takenAt),
            caption: snapshot.caption.trim(),
          });
          const res = await fetch(`/api/course-photos?${params.toString()}`, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': prepared.mime },
            body: prepared.blob,
          });
          const data = (await res.json().catch(() => ({}))) as { photo?: CoursePhoto; error?: string };
          if (!res.ok || !data.photo) {
            lastError = data.error || t('photos.errUpload');
            failedItems.push(item);
            // Depolama/işlem kotası veya oturum hatasında kalanları boşuna deneme.
            if (res.status === 401 || res.status === 429 || res.status === 507) {
              stopEarly = true;
            }
            continue;
          }
          uploadedPhotos.push(data.photo);
          revokePreviewUrl(item.previewUrl);
          setPhotos((prev) => [data.photo!, ...prev.filter((p) => p.id !== data.photo!.id)]);
          setUploadProgress({ done: uploadedPhotos.length, total });
        } catch {
          lastError = t('photos.errUpload');
          failedItems.push(item);
          stopEarly = true;
        }
      }

      if (failedItems.length === 0) {
        setStaged(null);
        onNotice?.(
          uploadedPhotos.length === 1
            ? t('photos.msgSaved')
            : t('photos.msgSavedMany', { count: uploadedPhotos.length }),
        );
        if (andCaptureAnother) {
          setTimeout(() => cameraInputRef.current?.click(), 50);
        }
      } else {
        setStaged({ ...snapshot, items: failedItems });
        setError(
          uploadedPhotos.length > 0
            ? t('photos.errPartialUpload', { saved: uploadedPhotos.length, failed: failedItems.length })
            : lastError || t('photos.errUpload'),
        );
      }
    } finally {
      setUploading(false);
      setUploadProgress(null);
    }
  }

  async function removePhoto(photo: CoursePhoto) {
    if (demo || readOnly || deleting) return;
    setError('');
    setDeleting(true);
    try {
      const res = await fetch(`/api/course-photos/${encodeURIComponent(photo.id)}`, {
        method: 'DELETE',
        credentials: 'same-origin',
      });
      if (!res.ok) {
        setError(t('photos.errDelete'));
        return;
      }
      setPhotos((prev) => prev.filter((p) => p.id !== photo.id));
      if (lightbox?.id === photo.id) setLightbox(null);
      onNotice?.(t('photos.msgDeleted'));
    } catch {
      setError(t('photos.errDelete'));
    } finally {
      setDeleting(false);
      setConfirmId(null);
    }
  }

  const availableWeeks = useMemo(
    () => Array.from(new Set(photos.map((p) => p.week))).sort((a, b) => b - a),
    [photos],
  );

  const effectiveFilterWeek =
    filterWeek === 'all' || availableWeeks.includes(Number(filterWeek))
      ? filterWeek
      : 'all';

  const visiblePhotos = useMemo(
    () =>
      photos.filter(
        (p) =>
          (filterCourse === 'all' || p.courseId === filterCourse) &&
          (effectiveFilterWeek === 'all' || String(p.week) === effectiveFilterWeek),
      ),
    [photos, filterCourse, effectiveFilterWeek],
  );

  const latestPhoto = photos[0] ?? null;

  const grouped = useMemo(() => {
    const map = new Map<string, { courseId: string; week: number; items: CoursePhoto[] }>();
    for (const p of visiblePhotos) {
      const key = `${p.courseId}:${p.week}`;
      const bucket = map.get(key);
      if (bucket) bucket.items.push(p);
      else map.set(key, { courseId: p.courseId, week: p.week, items: [p] });
    }
    return Array.from(map.values());
  }, [visiblePhotos]);

  async function downloadZip() {
    if (zipping || visiblePhotos.length === 0 || demo) return;
    setZipping(true);
    setError('');
    try {
      const entries = [];
      let skipped = 0;
      for (let i = 0; i < visiblePhotos.length; i++) {
        const p = visiblePhotos[i];
        const res = await fetch(coursePhotoFileUrl(p.id), { credentials: 'same-origin' });
        if (!res.ok) {
          skipped++;
          continue;
        }
        const data = new Uint8Array(await res.arrayBuffer());
        const ext = p.mime === 'image/webp' ? 'webp' : p.mime === 'image/png' ? 'png' : 'jpg';
        const cName = (courseMap.get(p.courseId)?.code || p.courseId).replace(/[^A-Za-z0-9_-]+/g, '_');
        entries.push({
          name: `${cName}/week-${String(p.week).padStart(2, '0')}/${p.takenDate}_${String(i + 1).padStart(2, '0')}.${ext}`,
          data,
        });
      }
      if (entries.length === 0) {
        setError(t('photos.errZip'));
        return;
      }
      const blob = new Blob(buildStoreZipParts(entries) as unknown as BlobPart[], { type: 'application/zip' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const slug = filterCourse === 'all' ? term.id : filterCourse;
      const wk = effectiveFilterWeek === 'all' ? 'all' : `w${effectiveFilterWeek}`;
      a.download = `ritim-ders-fotograflari-${slug}-${wk}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      // Hemen iptal edilirse Safari/Firefox indirmeyi başlatmadan keser.
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      if (skipped > 0) setError(t('photos.zipPartial', { count: String(skipped) }));
    } catch {
      setError(t('photos.errZip'));
    } finally {
      setZipping(false);
    }
  }

  return (
    <section className="card" data-testid="course-photos-card">
      <div className="card-heading">
        <div>
          <h2>{t('photos.title')}</h2>
          <p>{t('photos.subtitle')}</p>
        </div>
        <div className="schedule-header-actions">
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            hidden
            tabIndex={-1}
            onChange={handleFileInput}
          />
          <input
            ref={pickerInputRef}
            type="file"
            accept="image/*"
            multiple
            hidden
            tabIndex={-1}
            onChange={handleFileInput}
          />
          <button
            type="button"
            className="button primary"
            disabled={demo || readOnly || uploading}
            onClick={() => cameraInputRef.current?.click()}
          >
            <Camera size={16} />
            {t('photos.captureBtn')}
          </button>
          <button
            type="button"
            className="button secondary"
            disabled={demo || readOnly || uploading}
            onClick={() => pickerInputRef.current?.click()}
          >
            <ImagePlus size={16} />
            {t('photos.pickBtn')}
          </button>
        </div>
      </div>

      {error && (
        <div className="error-banner" role="alert">
          <LocalText text={error} />
        </div>
      )}

      {demo ? (
        <p className="helper">{t('photos.demoNote')}</p>
      ) : (
        <>
          {staged && staged.items.length > 0 && (
            <div className="course-photo-capture" data-testid="course-photo-staged">
              {staged.items.length === 1 ? (
                staged.items[0].previewUrl && (
                  <img
                    className="course-photo-preview-img"
                    src={staged.items[0].previewUrl}
                    alt={t('photos.previewAlt')}
                  />
                )
              ) : (
                <>
                  <div className="course-photo-staged-head">
                    <strong>{t('photos.selectedCount', { count: staged.items.length })}</strong>
                    {staged.items.length < MAX_PHOTO_BATCH && (
                      <button
                        type="button"
                        className="button secondary"
                        disabled={uploading}
                        onClick={() => pickerInputRef.current?.click()}
                      >
                        <ImagePlus size={14} />
                        {t('photos.addMore')}
                      </button>
                    )}
                  </div>
                  <div className="course-photo-staged-grid">
                    {staged.items.map((item) => (
                      <div className="course-photo-staged-item" key={item.localId}>
                        {item.previewUrl && (
                          <img src={item.previewUrl} alt={t('photos.previewAlt')} />
                        )}
                        <button
                          type="button"
                          className="course-photo-staged-remove"
                          aria-label={t('photos.removeStagedAria')}
                          disabled={uploading}
                          onClick={() => removeStagedItem(item.localId)}
                        >
                          <X size={13} />
                        </button>
                      </div>
                    ))}
                  </div>
                </>
              )}
              {staged.matchedFromSchedule && (
                <small className="helper">{t('photos.autoMatched')}</small>
              )}
              <div className="form-grid">
                <Field label={t('entry.course')}>
                  <select
                    value={staged.courseId}
                    disabled={uploading}
                    onChange={(e) => setStaged({ ...staged, courseId: e.target.value })}
                  >
                    {selectableCourses.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.code ? `${c.code} · ${c.name}` : c.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label={t('photos.weekLabel')}>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={staged.week}
                    disabled={uploading}
                    onChange={(e) =>
                      setStaged({ ...staged, week: Math.max(1, Math.min(30, Number(e.target.value) || 1)) })
                    }
                  />
                </Field>
              </div>
              <div className="form-grid">
                <Field label={t('entry.date')}>
                  <input
                    type="date"
                    value={staged.takenDate}
                    disabled={uploading}
                    onChange={(e) =>
                      setStaged({ ...staged, takenDate: e.target.value, dateOverridden: true })
                    }
                  />
                </Field>
                <Field label={t('photos.captionLabel')}>
                  <input
                    type="text"
                    maxLength={200}
                    value={staged.caption}
                    disabled={uploading}
                    placeholder={t('photos.captionPh')}
                    onChange={(e) => setStaged({ ...staged, caption: e.target.value })}
                  />
                </Field>
              </div>
              <div className="schedule-inline-actions">
                <button
                  type="button"
                  className="button secondary"
                  disabled={uploading}
                  onClick={clearStaged}
                >
                  {t('quick.cancel')}
                </button>
                <button
                  type="button"
                  className="button secondary"
                  disabled={uploading}
                  onClick={() => void saveStaged(true)}
                >
                  <Camera size={15} />
                  {t('photos.saveAndNext')}
                </button>
                <button
                  type="button"
                  className="button primary"
                  disabled={uploading}
                  onClick={() => void saveStaged(false)}
                >
                  {uploading
                    ? uploadProgress && uploadProgress.total > 1
                      ? t('photos.uploadingProgress', uploadProgress)
                      : t('quick.saving')
                    : staged.items.length > 1
                      ? t('photos.saveCount', { count: staged.items.length })
                      : t('quick.save')}
                </button>
              </div>
            </div>
          )}

          {loading ? (
            <p className="helper">{t('notes.loading')}</p>
          ) : photos.length === 0 ? (
            <p className="helper">{t('photos.empty')}</p>
          ) : (
            <div className={`course-photos-archive ${galleryOpen ? 'is-open' : ''}`}>
              <button
                type="button"
                className="course-photos-archive-toggle"
                data-testid="course-photos-gallery-toggle"
                aria-expanded={galleryOpen}
                onClick={() => setGalleryOpen((v) => !v)}
              >
                <span className="course-photos-archive-summary">
                  <strong>{t('photos.archiveSummary', { count: photos.length })}</strong>
                  {latestPhoto && (
                    <small>
                      {courseMap.get(latestPhoto.courseId)?.code ||
                        courseMap.get(latestPhoto.courseId)?.name ||
                        latestPhoto.courseId}{' '}
                      · {t('photos.weekOption', { week: latestPhoto.week })}
                    </small>
                  )}
                </span>
                <ChevronDown size={16} aria-hidden="true" className="collapsible-chevron" />
              </button>

              {galleryOpen && (
                <div className="course-photos-archive-body">
                  <div className="course-photos-bar">
                    <div className="course-photos-filters">
                      <select
                        aria-label={t('entry.course')}
                        value={filterCourse}
                        onChange={(e) => setFilterCourse(e.target.value)}
                      >
                        <option value="all">{t('photos.allCourses')}</option>
                        {allCourses.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                      <select
                        aria-label={t('photos.weekLabel')}
                        value={effectiveFilterWeek}
                        onChange={(e) => setFilterWeek(e.target.value)}
                      >
                        <option value="all">{t('photos.allWeeks')}</option>
                        {availableWeeks.map((w) => (
                          <option key={w} value={String(w)}>
                            {t('photos.weekOption', { week: w })}
                          </option>
                        ))}
                      </select>
                    </div>
                    {visiblePhotos.length > 0 && (
                      <button
                        type="button"
                        className="button secondary"
                        disabled={zipping}
                        onClick={() => void downloadZip()}
                      >
                        <Download size={15} />
                        {zipping ? t('photos.zipping') : t('photos.downloadZip', { count: visiblePhotos.length })}
                      </button>
                    )}
                  </div>

                  {grouped.length === 0 ? (
                    <p className="helper">{t('photos.emptyFilter')}</p>
                  ) : (
                    <div className="course-photo-groups">
                      {grouped.map((g) => {
                        const c = courseMap.get(g.courseId);
                        return (
                          <div key={`${g.courseId}:${g.week}`}>
                            <div className="course-photo-group-head">
                              <strong>
                                {c?.name ?? g.courseId} · {t('photos.weekOption', { week: g.week })}
                              </strong>
                              <small>{g.items.length}</small>
                            </div>
                            <div className="course-photo-grid">
                              {g.items.map((photo) => (
                                <div className="course-photo-tile" key={photo.id}>
                                  <button
                                    type="button"
                                    className="course-photo-thumb-button"
                                    aria-label={t('photos.openAria', { name: photo.caption || `${c?.name ?? photo.courseId} W${photo.week}` })}
                                    onClick={() => setLightbox(photo)}
                                  >
                                    <img
                                      className="course-photo-thumb"
                                      src={coursePhotoFileUrl(photo.id)}
                                      alt=""
                                      loading="lazy"
                                    />
                                  </button>
                                  <div className="course-photo-tile-meta">
                                    <span>
                                      {photo.caption || formatDate(photo.takenDate, false, intl)}
                                    </span>
                                    <button
                                      type="button"
                                      className="icon-button danger"
                                      aria-label={t('photos.deleteAria')}
                                      aria-expanded={confirmId === photo.id}
                                      disabled={readOnly || deleting}
                                      onClick={() => setConfirmId(confirmId === photo.id ? null : photo.id)}
                                    >
                                      <Trash2 size={13} />
                                    </button>
                                  </div>
                                  {confirmId === photo.id && (
                                    <PhotoDeleteConfirm
                                      busy={deleting}
                                      onConfirm={() => void removePhoto(photo)}
                                      onCancel={() => setConfirmId(null)}
                                    />
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {lightbox && (
        <div
          ref={lightboxRef}
          className="course-photo-lightbox"
          role="dialog"
          aria-modal="true"
          aria-labelledby="course-photo-lightbox-title"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setLightbox(null);
          }}
        >
          <div className="course-photo-lightbox-inner">
            <div className="course-photo-lightbox-bar">
              <strong id="course-photo-lightbox-title">
                {courseMap.get(lightbox.courseId)?.name ?? lightbox.courseId} ·{' '}
                {t('photos.weekOption', { week: lightbox.week })} ·{' '}
                {formatDate(lightbox.takenDate, false, intl)}
              </strong>
              <button
                type="button"
                className="icon-button"
                aria-label={t('quick.close')}
                onClick={() => setLightbox(null)}
              >
                <X size={18} />
              </button>
            </div>
            <img src={coursePhotoFileUrl(lightbox.id)} alt={lightbox.caption || t('photos.previewAlt')} />
            {lightbox.caption && <p className="helper">{lightbox.caption}</p>}
          </div>
        </div>
      )}
    </section>
  );
}

/** The server deletes the photo for good, so this asks first. Focus starts on Cancel; Escape cancels. */
function PhotoDeleteConfirm({ busy, onConfirm, onCancel }: { busy: boolean; onConfirm: () => void; onCancel: () => void }) {
  const t = useT();
  const boxRef = useRef<HTMLDivElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const textId = useId();
  useEffect(() => cancelRef.current?.focus(), []);
  // Back to the delete button of the same photo.
  function cancel() {
    boxRef.current?.parentElement?.querySelector<HTMLElement>('.course-photo-tile-meta button')?.focus();
    onCancel();
  }
  return (
    <div
      ref={boxRef}
      className="course-photo-confirm"
      role="alertdialog"
      aria-labelledby={textId}
      data-testid="course-photo-delete-confirm"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || busy) return;
        e.stopPropagation();
        cancel();
      }}
    >
      <p id={textId}>{t('photos.deleteAsk')}</p>
      <button type="button" className="button secondary danger" data-testid="course-photo-delete-yes" disabled={busy} onClick={onConfirm}>
        {t('photos.deleteConfirm')}
      </button>
      <button ref={cancelRef} type="button" className="button secondary" disabled={busy} onClick={cancel}>
        {t('quick.cancel')}
      </button>
    </div>
  );
}
