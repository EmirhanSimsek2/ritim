import { useEffect, useRef, useState } from 'react';
import { FileText, LoaderCircle, Mic, Settings } from 'lucide-react';
import AudioPlayer from '../components/AudioPlayer';
import type { Note } from '../lib/notes';
import {
  TRANSCRIBE_SETTINGS_HINT,
  loadTranscribeConfig,
  pickTranscribeSource,
  transcribeMedia,
  type TranscribeResult,
} from '../lib/transcribe';

const TEXT = {
  sectionLabel: 'Ses kayıtları',
  heading: 'Ses kayıtları',
  defaultName: 'Ses kaydı',
  transcribe: 'Yazıya dök',
  retranscribe: 'Yeniden yazıya dök',
  transcribing: 'Yazıya dökülüyor…',
  demoDisabled: 'Ses oynatma ve yazıya dökme önizlemede kapalıdır.',
  summaryHeading: 'Özet',
  transcriptHeading: 'Transkript',
  emptyTranscript: 'Kayıtta konuşma algılanamadı.',
  openSettings: 'Ayarlar\'ı aç',
};

type ItemFeedback = {
  message: string;
  isHint: boolean;
  showSettings: boolean;
};

type Props = {
  note: Note;
  demo: boolean;
  busy: boolean;
  workersAiAvailable: boolean;
  onWorkersAiUnavailable: () => void;
  onSaveTranscript: (mediaId: string, result: TranscribeResult) => Promise<boolean>;
  onOpenSettings?: () => void;
};

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${bytes} B`;
}

export default function NoteAudioSection({
  note,
  demo,
  busy,
  workersAiAvailable,
  onWorkersAiUnavailable,
  onSaveTranscript,
  onOpenSettings,
}: Props) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Record<string, ItemFeedback>>({});
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const audioItems = note.media.filter((item) => item.kind === 'audio');
  if (audioItems.length === 0) return null;

  // Önizlemede gerçek cihaz localStorage anahtarı okunmaz (§3.3).
  const userConfig = demo ? null : loadTranscribeConfig();
  const source = pickTranscribeSource(userConfig, workersAiAvailable);

  async function handleTranscribe(item: Note['media'][number]) {
    if (demo || busy || activeId !== null) return;
    setActiveId(item.id);
    setFeedback((prev) => {
      const next = { ...prev };
      delete next[item.id];
      return next;
    });
    try {
      const outcome = await transcribeMedia(item.id, {
        mime: item.mime,
        lang: 'tr',
        workersAiAvailable,
      });
      if (!mountedRef.current) return;
      if (!outcome.ok) {
        if (outcome.workersAiUnavailable) onWorkersAiUnavailable();
        setFeedback((prev) => ({
          ...prev,
          [item.id]: {
            message: outcome.error,
            isHint: outcome.code === 'unavailable',
            showSettings:
              outcome.code === 'unavailable' ||
              outcome.code === 'invalid_key' ||
              outcome.code === 'quota',
          },
        }));
        return;
      }
      const { transcript, summary } = outcome.result;
      if (!transcript && summary.length === 0) {
        setFeedback((prev) => ({
          ...prev,
          [item.id]: {
            message: TEXT.emptyTranscript,
            isHint: true,
            showSettings: false,
          },
        }));
        return;
      }
      await onSaveTranscript(item.id, outcome.result);
    } finally {
      if (mountedRef.current) setActiveId(null);
    }
  }

  return (
    <section
      className="notes-audio-section"
      aria-label={TEXT.sectionLabel}
      data-testid="note-audio-section"
    >
      <div className="notes-audio-heading">
        <h3>
          <Mic size={14} aria-hidden="true" />
          {TEXT.heading}
        </h3>
        <span className="notes-count">{audioItems.length}</span>
      </div>

      <ul className="notes-audio-list">
        {audioItems.map((item) => {
          const isRunning = activeId === item.id;
          const summaryLines = (item.summary ?? []).map((line) => line.trim()).filter(Boolean);
          const transcriptText = (item.transcript ?? '').trim();
          const hasTranscript = transcriptText.length > 0 || summaryLines.length > 0;
          const itemFeedback = feedback[item.id];
          const showUnavailableHint = !demo && !itemFeedback && source === 'none';

          return (
            <li key={item.id} className="notes-audio-item" data-audio-id={item.id}>
              <div className="notes-audio-item-header">
                <div className="notes-audio-item-meta">
                  <strong>{item.name.trim() || TEXT.defaultName}</strong>
                  <small>{formatBytes(item.bytes)}</small>
                </div>
                <button
                  type="button"
                  className="button secondary notes-audio-transcribe-btn"
                  data-transcribe-media={item.id}
                  disabled={demo || busy || activeId !== null}
                  title={demo ? TEXT.demoDisabled : undefined}
                  onClick={() => void handleTranscribe(item)}
                >
                  {isRunning ? (
                    <LoaderCircle size={14} className="spin" aria-hidden="true" />
                  ) : (
                    <FileText size={14} aria-hidden="true" />
                  )}
                  {isRunning
                    ? TEXT.transcribing
                    : hasTranscript
                      ? TEXT.retranscribe
                      : TEXT.transcribe}
                </button>
              </div>

              {demo ? (
                <p className="helper notes-audio-demo-hint">{TEXT.demoDisabled}</p>
              ) : (
                <AudioPlayer mediaId={item.id} />
              )}

              {itemFeedback && (
                <div
                  className={`notes-audio-feedback${itemFeedback.isHint ? '' : ' is-error'}`}
                  role={itemFeedback.isHint ? 'status' : 'alert'}
                >
                  <span>{itemFeedback.message}</span>
                  {itemFeedback.showSettings && onOpenSettings && (
                    <button type="button" className="text-button" onClick={onOpenSettings}>
                      <Settings size={14} aria-hidden="true" />
                      {TEXT.openSettings}
                    </button>
                  )}
                </div>
              )}

              {showUnavailableHint && (
                <div className="notes-audio-feedback" role="status">
                  <span>{TRANSCRIBE_SETTINGS_HINT}</span>
                  {onOpenSettings && (
                    <button type="button" className="text-button" onClick={onOpenSettings}>
                      <Settings size={14} aria-hidden="true" />
                      {TEXT.openSettings}
                    </button>
                  )}
                </div>
              )}

              {summaryLines.length > 0 && (
                <div className="notes-audio-summary">
                  <strong>{TEXT.summaryHeading}</strong>
                  <ul>
                    {summaryLines.map((line, index) => (
                      <li key={index}>{line}</li>
                    ))}
                  </ul>
                </div>
              )}

              {transcriptText && (
                <div className="notes-audio-transcript">
                  <strong>{TEXT.transcriptHeading}</strong>
                  <p>{transcriptText}</p>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
