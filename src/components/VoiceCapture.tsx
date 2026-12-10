import { useEffect, useMemo, useRef, useState } from 'react';
import { Mic, RotateCcw, Square } from 'lucide-react';
import type { Note } from '../lib/notes';
import {
  MAX_AUDIO_BYTES,
  MAX_VOICE_MS,
  buildAudioMedia,
  buildVoiceNote,
  formatDuration,
  pickRecorderMime,
} from '../lib/voice';
import AudioPlayer from './AudioPlayer';
import { useT, LocalText } from '../i18n/index.ts';

// Metinler i18n anahtarlarından (voice.*) seçili dilde üretilir.
function useText() {
  const t = useT();
  return useMemo(
    () => ({
      start: t('voice.start'),
      starting: t('voice.starting'),
      stop: t('voice.stop'),
      recording: t('voice.recording'),
      limit: t('voice.limit'),
      idleHint: t('voice.idleHint'),
      unsupported: t('voice.unsupported'),
      micDenied: t('voice.micDenied'),
      recordError: t('voice.recordError'),
      tooLarge: t('voice.tooLarge'),
      autoStopped: t('voice.autoStopped'),
      save: t('voice.save'),
      saving: t('voice.saving'),
      retry: t('voice.retry'),
      rerecord: t('voice.rerecord'),
      cancel: t('voice.cancel'),
      elapsedLabel: t('voice.elapsed'),
      retryHint: t('voice.retryHint'),
    }),
    [t],
  );
}

export type VoiceSaveResult = { ok: true } | { ok: false; error: string };

type Props = {
  createNote: (note: Note) => Promise<{ ok: true; note: Note } | { ok: false; error: string }>;
  attachAudio: (
    note: Note,
    media: Note['media'][number],
    blob: Blob,
  ) => Promise<VoiceSaveResult>;
  onBusyChange?: (busy: boolean) => void;
  onDone: () => void;
  onCancel: () => void;
  /** Kıvılcım alan seçicisinin değeri; not kayıt anında oluşturulduğu için son seçim geçerlidir. */
  space?: Note['space'];
};

type Phase = 'idle' | 'recording' | 'review';

export default function VoiceCapture({
  createNote,
  attachAudio,
  onBusyChange,
  onDone,
  onCancel,
  space = null,
}: Props) {
  const TEXT = useText();
  const [phase, setPhase] = useState<Phase>('idle');
  const [starting, setStarting] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const startingRef = useRef(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startedAtRef = useRef(0);
  const blobRef = useRef<{ blob: Blob; mime: string } | null>(null);
  // Yeniden denemede aynı not/medya kimlikleri kullanılır (sunucu yüklemesi idempotent).
  const noteRef = useRef<Note | null>(null);
  const mediaRef = useRef<Note['media'][number] | null>(null);
  const urlRef = useRef<string | null>(null);

  const supported =
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    !!navigator.mediaDevices?.getUserMedia &&
    typeof MediaRecorder !== 'undefined' &&
    pickRecorderMime((m) => MediaRecorder.isTypeSupported(m)) !== null;

  function clearTimer() {
    if (timerRef.current !== null) clearInterval(timerRef.current);
    timerRef.current = null;
  }

  function releaseStream() {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimer();
      const recorder = recorderRef.current;
      if (recorder) {
        recorder.ondataavailable = null;
        recorder.onerror = null;
        recorder.onstop = null;
        if (recorder.state !== 'inactive') recorder.stop();
      }
      recorderRef.current = null;
      releaseStream();
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
    };
  }, []);

  function discard() {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
    blobRef.current = null;
    noteRef.current = null;
    mediaRef.current = null;
    setBlobUrl(null);
    setFailed(false);
    setError('');
    setElapsed(0);
    setPhase('idle');
  }

  async function startRecording() {
    if (startingRef.current || phase !== 'idle') return;
    setError('');
    setInfo('');
    const mime = pickRecorderMime((m) => MediaRecorder.isTypeSupported(m));
    if (!mime) {
      setError(TEXT.unsupported);
      return;
    }
    startingRef.current = true;
    setStarting(true);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      startingRef.current = false;
      if (mountedRef.current) {
        setStarting(false);
        setError(TEXT.micDenied);
      }
      return;
    }
    // İzin penceresi açıkken bileşen söküldüyse akışı hemen kapatıp çık.
    if (!mountedRef.current) {
      stream.getTracks().forEach((track) => track.stop());
      startingRef.current = false;
      return;
    }
    streamRef.current = stream;
    chunksRef.current = [];
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, { mimeType: mime });
    } catch {
      releaseStream();
      startingRef.current = false;
      setStarting(false);
      setError(TEXT.recordError);
      return;
    }
    recorderRef.current = recorder;
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunksRef.current.push(event.data);
    };
    recorder.onerror = () => {
      clearTimer();
      releaseStream();
      recorderRef.current = null;
      if (!mountedRef.current) return;
      setError(TEXT.recordError);
      setPhase('idle');
    };
    recorder.onstop = () => {
      clearTimer();
      releaseStream();
      recorderRef.current = null;
      if (!mountedRef.current) return;
      const blob = new Blob(chunksRef.current, { type: mime });
      chunksRef.current = [];
      if (blob.size === 0) {
        setError(TEXT.recordError);
        setPhase('idle');
        return;
      }
      if (blob.size > MAX_AUDIO_BYTES) {
        setError(TEXT.tooLarge);
        setPhase('idle');
        return;
      }
      blobRef.current = { blob, mime };
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      const url = URL.createObjectURL(blob);
      urlRef.current = url;
      setBlobUrl(url);
      setPhase('review');
    };
    try {
      startedAtRef.current = Date.now();
      setElapsed(0);
      recorder.start(1000);
    } catch {
      recorderRef.current = null;
      releaseStream();
      startingRef.current = false;
      setStarting(false);
      setError(TEXT.recordError);
      return;
    }
    startingRef.current = false;
    setStarting(false);
    setPhase('recording');
    timerRef.current = setInterval(() => {
      const ms = Date.now() - startedAtRef.current;
      setElapsed(Math.min(ms, MAX_VOICE_MS));
      if (ms >= MAX_VOICE_MS) {
        setInfo(TEXT.autoStopped);
        stopRecording();
      }
    }, 250);
  }

  function stopRecording() {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') recorder.stop();
  }

  async function save() {
    const recorded = blobRef.current;
    if (!recorded || saving) return;
    setSaving(true);
    onBusyChange?.(true);
    setError('');
    try {
      if (!noteRef.current) {
        const created = await createNote(buildVoiceNote({ space }));
        if (!created.ok) {
          setError(created.error);
          setFailed(true);
          return;
        }
        noteRef.current = created.note;
      }
      if (!mediaRef.current) {
        mediaRef.current = buildAudioMedia({
          mime: recorded.mime,
          bytes: recorded.blob.size,
        });
      }
      const result = await attachAudio(noteRef.current, mediaRef.current, recorded.blob);
      if (!result.ok) {
        setError(result.error);
        setFailed(true);
        return;
      }
      onDone();
    } finally {
      setSaving(false);
      onBusyChange?.(false);
    }
  }

  return (
    <div className="voice-capture" data-phase={phase}>
      {phase !== 'review' && (
        <div className="voice-recorder">
          <button
            type="button"
            className={`voice-record-button${phase === 'recording' ? ' is-recording' : ''}`}
            aria-label={phase === 'recording' ? TEXT.stop : TEXT.start}
            disabled={(!supported && phase === 'idle') || starting}
            onClick={() => (phase === 'recording' ? stopRecording() : void startRecording())}
          >
            {phase === 'recording' ? (
              <Square size={22} aria-hidden="true" />
            ) : (
              <Mic size={22} aria-hidden="true" />
            )}
          </button>
          <div className="voice-meta">
            <span
              className="voice-timer"
              role="timer"
              aria-label={TEXT.elapsedLabel}
              aria-live="off"
            >
              {`${formatDuration(elapsed)} / ${formatDuration(MAX_VOICE_MS)}`}
            </span>
            <small className="quick-hint">
              {phase === 'recording' ? (
                <span className="voice-live">
                  <span className="voice-dot" aria-hidden="true" />
                  {TEXT.recording}
                </span>
              ) : starting ? (
                TEXT.starting
              ) : supported ? (
                `${TEXT.idleHint} ${TEXT.limit}.`
              ) : (
                TEXT.unsupported
              )}
            </small>
          </div>
        </div>
      )}

      {phase === 'review' && (
        <div className="voice-review">
          <AudioPlayer blobUrl={blobUrl} />
          <small className="quick-hint">
            {formatDuration(elapsed)}
            {failed ? ` · ${TEXT.retryHint}` : ''}
          </small>
        </div>
      )}

      {info && (
        <div className="record-notice" role="status">
          {info}
        </div>
      )}
      {error && (
        <div className="error-banner quick-error" role="alert">
          <LocalText text={error} />
        </div>
      )}

      <div className="quick-dialog-actions voice-actions">
        <button type="button" className="button secondary" disabled={saving} onClick={onCancel}>
          {TEXT.cancel}
        </button>
        {phase === 'review' && (
          <>
            <button type="button" className="button secondary" disabled={saving} onClick={discard}>
              <RotateCcw size={15} aria-hidden="true" />
              {TEXT.rerecord}
            </button>
            <button type="button" className="button primary" disabled={saving} onClick={() => void save()}>
              {saving ? TEXT.saving : failed ? TEXT.retry : TEXT.save}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
