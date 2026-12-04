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

export default function TranscribeSettings() {
  const [config, setConfig] = useState(() => loadTranscribeConfig());
  const [provider, setProvider] = useState<TranscribeProvider>(config?.provider ?? 'gemini');
  const [key, setKey] = useState('');
  const [message, setMessage] = useState('');

  function save() {
    const ok = saveTranscribeConfig({ provider, key });
    setMessage(ok ? TEXT.saved : TEXT.failed);
    if (ok) {
      setKey('');
      setConfig(loadTranscribeConfig());
    }
  }

  function remove() {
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
          autoComplete="off"
          spellCheck={false}
          value={key}
          onChange={(event) => setKey(event.target.value)}
        />
      </label>
      <p className="helper" role="status" aria-live="polite">
        {message || (config ? TEXT.active : TEXT.none)}
      </p>
      <button className="button secondary" disabled={!key.trim()} onClick={save}>
        <KeyRound size={16} />
        {TEXT.save}
      </button>{' '}
      {config && (
        <button className="text-button" onClick={remove}>
          <Trash2 size={16} />
          {TEXT.remove}
        </button>
      )}
    </section>
  );
}
