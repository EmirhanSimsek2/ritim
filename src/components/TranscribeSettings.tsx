import { useState } from 'react';
import { KeyRound, Trash2 } from 'lucide-react';
import {
  clearTranscribeConfig,
  isProvider,
  loadTranscribeConfig,
  saveTranscribeConfig,
  type TranscribeProvider,
} from '../lib/transcribe';

const TEXT = {
  title: 'AI yazıya dökme',
  intro:
    'İstersen kendi Gemini veya Groq anahtarınla ses notlarını yazıya dök. Anahtar yalnızca bu cihazda saklanır; sunucuya ve yedeğe gitmez.',
  demoDisabled:
    'AI yazıya dökme anahtarı önizlemede kapalıdır. Kişisel hesabında Ayarlar bölümünden ekleyebilirsin.',
  provider: 'Sağlayıcı',
  key: 'API anahtarı',
  save: 'Kaydet',
  remove: 'Anahtarı sil',
  saved: 'Anahtar bu cihaza kaydedildi.',
  removed: 'Anahtar silindi.',
  failed: 'Anahtar kaydedilemedi; tarayıcı depolaması kapalı olabilir.',
  active: 'Bu cihazda kayıtlı bir anahtar var.',
  none: 'Kayıtlı anahtar yok.',
};

type Props = {
  demo?: boolean;
};

export default function TranscribeSettings({ demo = false }: Props) {
  const [config, setConfig] = useState(() => (demo ? null : loadTranscribeConfig()));
  const [provider, setProvider] = useState<TranscribeProvider>(config?.provider ?? 'gemini');
  const [key, setKey] = useState('');
  const [message, setMessage] = useState('');

  function save() {
    if (demo) return;
    const ok = saveTranscribeConfig({ provider, key });
    setMessage(ok ? TEXT.saved : TEXT.failed);
    if (ok) {
      setKey('');
      setConfig(loadTranscribeConfig());
    }
  }

  function remove() {
    if (demo) return;
    clearTranscribeConfig();
    setConfig(null);
    setKey('');
    setMessage(TEXT.removed);
  }

  return (
    <section className="card">
      <div className="card-heading">
        <div>
          <h2>{TEXT.title}</h2>
          <p>{TEXT.intro}</p>
        </div>
      </div>
      <label className="field">
        {TEXT.provider}
        <select
          disabled={demo}
          value={provider}
          onChange={(event) => isProvider(event.target.value) && setProvider(event.target.value)}
        >
          <option value="gemini">Google Gemini</option>
          <option value="groq">Groq (Whisper + Llama)</option>
        </select>
      </label>
      <label className="field">
        {TEXT.key}
        <input
          type="password"
          disabled={demo}
          autoComplete="off"
          spellCheck={false}
          value={key}
          onChange={(event) => setKey(event.target.value)}
        />
      </label>
      <p className="helper" role="status" aria-live="polite">
        {demo ? TEXT.demoDisabled : message || (config ? TEXT.active : TEXT.none)}
      </p>
      <button
        type="button"
        className="button secondary"
        disabled={demo || !key.trim()}
        onClick={save}
      >
        <KeyRound size={16} />
        {TEXT.save}
      </button>{' '}
      {!demo && config && (
        <button type="button" className="text-button" onClick={remove}>
          <Trash2 size={16} />
          {TEXT.remove}
        </button>
      )}
    </section>
  );
}
