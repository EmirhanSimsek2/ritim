import { mediaUrl } from '../lib/voice';
import { useT } from '../i18n/index.ts';

type Props = {
  // Yüklenmemiş kayıt için yerel blob: URL; yüklendiyse /api/media/:id kullanılır (§5.3).
  blobUrl?: string | null;
  mediaId?: string | null;
};

export default function AudioPlayer({ blobUrl, mediaId }: Props) {
  const t = useT();
  const src = blobUrl || (mediaId ? mediaUrl(mediaId) : '');
  if (!src) return null;
  return (
    <audio
      className="audio-player"
      controls
      preload="metadata"
      src={src}
      aria-label={t('audio.label')}
    >
      {t('audio.unsupported')}
    </audio>
  );
}
