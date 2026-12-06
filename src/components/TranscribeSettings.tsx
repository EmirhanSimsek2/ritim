import { useMemo, useState } from 'react';
import { useLocalizeText, useT } from '../i18n/index.ts';
import { KeyRound, PlugZap, Trash2 } from 'lucide-react';
import {
  clearTranscribeConfig,
  isProvider,
  loadTranscribeConfig,
  saveTranscribeConfig,
  testTranscribeKey,
  type TranscribeConfig,
  type TranscribeProvider,
} from '../lib/transcribe';

// Metinler i18n anahtarlarından (transcribeSet.*) seçili dilde üretilir.
function useText() {
  const t = useT();
  return useMemo(
    () => ({
      title: t('transcribeSet.title'),
      intro: t('transcribeSet.intro'),
      demoDisabled: t('transcribeSet.demoDisabled'),
      provider: t('transcribeSet.provider'),
      key: t('transcribeSet.key'),
      save: t('transcribeSet.save'),
      remove: t('transcribeSet.remove'),
      saved: t('transcribeSet.saved'),
      removed: t('transcribeSet.removed'),
      failed: t('transcribeSet.failed'),
      active: t('transcribeSet.active'),
      none: t('transcribeSet.none'),
      test: t('transcribeSet.test'),
      testing: t('transcribeSet.testing'),
      savedTesting: t('transcribeSet.savedTesting'),
    }),
    [t],
  );
}

type Props = {
  demo?: boolean;
};

export default function TranscribeSettings({ demo = false }: Props) {
  const TEXT = useText();
  const [config, setConfig] = useState(() => (demo ? null : loadTranscribeConfig()));
  const [provider, setProvider] = useState<TranscribeProvider>(config?.provider ?? 'gemini');
  const [key, setKey] = useState('');
  const [message, setMessage] = useState('');
  const [testing, setTesting] = useState(false);
  const t = useT();
  const lt = useLocalizeText();

  // "Kaydedildi" tek başına anahtarın çalıştığını söylemez; kaydedince ve istenince sağlayıcıya sorulur.
  async function runTest(target: TranscribeConfig | null) {
    if (demo || !target || testing) return;
    setTesting(true);
    const result = await testTranscribeKey(target);
    setTesting(false);
    setMessage(
      result.ok
        ? t('transcribeSet.testOk', { provider: target.provider === 'gemini' ? 'Gemini' : 'Groq', model: result.model })
        : lt(result.error),
    );
  }

  function save() {
    if (demo) return;
    const ok = saveTranscribeConfig({ provider, key });
    setMessage(ok ? TEXT.savedTesting : TEXT.failed);
    if (ok) {
      setKey('');
      const saved = loadTranscribeConfig();
      setConfig(saved);
      void runTest(saved);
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
        {demo ? TEXT.demoDisabled : testing ? TEXT.testing : message || (config ? TEXT.active : TEXT.none)}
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
        <button
          type="button"
          className="text-button"
          data-testid="transcribe-test"
          disabled={testing}
          onClick={() => void runTest(config)}
        >
          <PlugZap size={16} />
          {testing ? TEXT.testing : TEXT.test}
        </button>
      )}{' '}
      {!demo && config && (
        <button type="button" className="text-button" onClick={remove}>
          <Trash2 size={16} />
          {TEXT.remove}
        </button>
      )}
    </section>
  );
}
