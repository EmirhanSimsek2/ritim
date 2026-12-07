import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Camera, Download, ImagePlus, Trash2, X } from 'lucide-react';
import { activeCourses, activeTerm, resolveCourses } from '../lib/academics';
import {
  buildStoreZip,
  coursePhotoFileUrl,
  readJpegExifTimestamp,
  suggestPhotoClassification,
  timestampToIstanbul,
  type CoursePhoto,
} from '../lib/course-photos';
import { prepareAttachmentFile } from '../lib/media';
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

type StagedPhoto = {
  file: File;
  previewUrl: string;
  courseId: string;
  termId: string;
  week: number;
  takenDate: string;
  takenAt: number;
  caption: string;
  matchedFromSchedule: boolean;
};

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
  const [filterCourse, setFilterCourse] = useState('all');
  const [filterWeek, setFilterWeek] = useState('all');
  const [staged, setStaged] = useState<StagedPhoto | null>(null);
  const [uploading, setUploading] = useState(false);
  const [zipping, setZipping] = useState(false);
  const [error, setError] = useState('');
  const [lightbox, setLightbox] = useState<CoursePhoto | null>(null);

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const pickerInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (demo) return;
    let cancelled = false;
    setLoading(true);
    void fetch('/api/course-photos', { credentials: 'same-origin' })
      .then((res) => (res.ok ? (res.json() as Promise<{ photos?: CoursePhoto[] }>) : Promise.reject(new Error('load'))))
      .then((data) => {
        if (!cancelled) setPhotos(data.photos ?? []);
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
    const url = staged?.previewUrl;
    return () => {
      if (url && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url);
    };
  }, [staged?.previewUrl]);

  async function stageFile(file: File) {
    setError('');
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
    setStaged({
      file,
      previewUrl,
      courseId: suggestion.courseId,
      termId: suggestion.termId,
      week: suggestion.week,
      takenDate: suggestion.takenDate,
      takenAt: suggestion.takenAt,
      caption: '',
      matchedFromSchedule: suggestion.matchedFromSchedule,
    });
  }

  function handleFileInput(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) void stageFile(file);
  }

  async function saveStaged(andCaptureAnother: boolean) {
    if (!staged || uploading || demo || readOnly) return;
    setUploading(true);
    setError('');
    try {
      const prepared = await prepareAttachmentFile(staged.file);
      if (!prepared.ok) {
        setError(prepared.error);
        return;
      }
      const id = crypto.randomUUID().toLowerCase();
      const params = new URLSearchParams({
        id,
        courseId: staged.courseId,
        termId: staged.termId,
        week: String(staged.week),
        takenDate: staged.takenDate,
        takenAt: String(staged.takenAt),
        caption: staged.caption.trim(),
      });
      const res = await fetch(`/api/course-photos?${params.toString()}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': prepared.mime },
        body: prepared.blob,
      });
      const data = (await res.json().catch(() => ({}))) as { photo?: CoursePhoto; error?: string };
      if (!res.ok || !data.photo) {
        setError(data.error || t('photos.errUpload'));
        return;
      }
      setPhotos((prev) => [data.photo!, ...prev]);
      setStaged(null);
      onNotice?.(t('photos.msgSaved'));
      if (andCaptureAnother) {
        setTimeout(() => cameraInputRef.current?.click(), 50);
      }
    } catch {
      setError(t('photos.errUpload'));
    } finally {
      setUploading(false);
    }
  }

  async function removePhoto(photo: CoursePhoto) {
    if (demo || readOnly) return;
    setError('');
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
    }
  }

  const visiblePhotos = useMemo(
    () =>
      photos.filter(
        (p) =>
          (filterCourse === 'all' || p.courseId === filterCourse) &&
          (filterWeek === 'all' || String(p.week) === filterWeek),
      ),
    [photos, filterCourse, filterWeek],
  );

  const availableWeeks = useMemo(
    () => Array.from(new Set(photos.map((p) => p.week))).sort((a, b) => b - a),
    [photos],
  );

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
      for (let i = 0; i < visiblePhotos.length; i++) {
        const p = visiblePhotos[i];
        const res = await fetch(coursePhotoFileUrl(p.id), { credentials: 'same-origin' });
        if (!res.ok) continue;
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
      const zip = buildStoreZip(entries);
      const blob = new Blob([zip as unknown as BlobPart], { type: 'application/zip' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const slug = filterCourse === 'all' ? term.id : filterCourse;
      const wk = filterWeek === 'all' ? 'all' : `w${filterWeek}`;
      a.download = `pid-ders-fotograflari-${slug}-${wk}.zip`;
      a.click();
      URL.revokeObjectURL(url);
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
          {staged && (
            <div className="course-photo-capture" data-testid="course-photo-staged">
              {staged.previewUrl && (
                <img
                  className="course-photo-preview-img"
                  src={staged.previewUrl}
                  alt={t('photos.previewAlt')}
                />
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
                    onChange={(e) => setStaged({ ...staged, takenDate: e.target.value })}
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
                  onClick={() => setStaged(null)}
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
                  {uploading ? t('quick.saving') : t('quick.save')}
                </button>
              </div>
            </div>
          )}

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
                value={filterWeek}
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

          {loading ? (
            <p className="helper">{t('notes.loading')}</p>
          ) : grouped.length === 0 ? (
            <p className="helper">{t('photos.empty')}</p>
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
                          <img
                            className="course-photo-thumb"
                            src={coursePhotoFileUrl(photo.id)}
                            alt={photo.caption || `${c?.name ?? photo.courseId} W${photo.week}`}
                            loading="lazy"
                            onClick={() => setLightbox(photo)}
                          />
                          <div className="course-photo-tile-meta">
                            <span>
                              {photo.caption || formatDate(photo.takenDate, false, intl)}
                            </span>
                            <button
                              type="button"
                              className="icon-button danger"
                              aria-label={t('photos.deleteAria')}
                              disabled={readOnly}
                              onClick={() => void removePhoto(photo)}
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {lightbox && (
        <div
          className="course-photo-lightbox"
          role="dialog"
          aria-modal="true"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setLightbox(null);
          }}
        >
          <div className="course-photo-lightbox-inner">
            <div className="course-photo-lightbox-bar">
              <strong>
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
