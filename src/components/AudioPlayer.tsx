import { mediaUrl } from '../lib/voice';

const TEXT = {
  label: 'Ses kaydı oynatıcısı',
  unsupported: 'Tarayıcın ses oynatmayı desteklemiyor.',
};

type Props = {
  // Yüklenmemiş kayıt için yerel blob: URL; yüklendiyse /api/media/:id kullanılır (§5.3).
  blobUrl?: string | null;
  mediaId?: string | null;
};

export default function AudioPlayer({ blobUrl, mediaId }: Props) {
  const src = blobUrl || (mediaId ? mediaUrl(mediaId) : '');
  if (!src) return null;
  return (
    <audio
      className="audio-player"
      controls
      preload="metadata"
      src={src}
      aria-label={TEXT.label}
    >
      {TEXT.unsupported}
    </audio>
  );
}
