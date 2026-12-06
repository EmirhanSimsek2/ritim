import { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Laptop, Link2, Trash2 } from 'lucide-react';
import { INTL_LOCALES, useLocale, useT, LocalText } from '../i18n/index.ts';
import {
  buildPairingCode,
  createDevicesClient,
  readAppearance,
  type DesktopDevice,
  type DevicesClient,
} from '../lib/desktop-devices';
import '../desktop-devices.css';

// Metinler i18n anahtarlarından (desktopSet.*) seçili dilde üretilir.
function useText() {
  const t = useT();
  return useMemo(
    () => ({
      title: t('desktopSet.title'),
      intro: t('desktopSet.intro'),
      demoDisabled: t('desktopSet.demoDisabled'),
      offline: t('desktopSet.offline'),
      nameLabel: t('desktopSet.nameLabel'),
      defaultName: t('desktopSet.defaultName'),
      create: t('desktopSet.create'),
      creating: t('desktopSet.creating'),
      codeLabel: t('desktopSet.codeLabel'),
      codeHelp: t('desktopSet.codeHelp'),
      copy: t('desktopSet.copy'),
      copied: t('desktopSet.copied'),
      copyFailed: t('desktopSet.copyFailed'),
      done: t('desktopSet.done'),
      devices: t('desktopSet.devices'),
      none: t('desktopSet.none'),
      neverUsed: t('desktopSet.neverUsed'),
      lastUsed: (time: string) => t('desktopSet.lastUsed', { time }),
      remove: t('desktopSet.remove'),
      removeConfirm: (name: string) => t('desktopSet.removeConfirm', { name }),
      removeYes: t('desktopSet.removeYes'),
      removeNo: t('desktopSet.removeNo'),
      listError: t('desktopSet.listError'),
      createError: t('desktopSet.createError'),
      removeError: t('desktopSet.removeError'),
    }),
    [t],
  );
}

type Props = {
  demo?: boolean;
  readOnly?: boolean;
  /** Testler için; verilmezse /api/devices kullanılır. */
  client?: DevicesClient;
  origin?: string;
};

export default function DesktopQuickNoteSettings({ demo = false, readOnly = false, client, origin }: Props) {
  const TEXT = useText();
  const { locale } = useLocale();
  const api = useMemo(
    () =>
      client ??
      createDevicesClient({ list: TEXT.listError, create: TEXT.createError, remove: TEXT.removeError }),
    [client, TEXT],
  );
  const disabled = demo || readOnly;
  const [devices, setDevices] = useState<DesktopDevice[]>([]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [code, setCode] = useState('');
  const [copyState, setCopyState] = useState<'' | 'copied' | 'failed'>('');
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const codeRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (disabled) return;
    let alive = true;
    api
      .list()
      .then((list) => alive && setDevices(list))
      .catch((err: unknown) => alive && setError(err instanceof Error ? err.message : TEXT.listError));
    return () => {
      alive = false;
    };
  }, [api, disabled, TEXT.listError]);

  useEffect(() => {
    if (code) codeRef.current?.select();
  }, [code]);

  const formatTime = (ms: number) =>
    new Date(ms).toLocaleString(INTL_LOCALES[locale], {
      timeZone: 'Europe/Istanbul',
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });

  async function create() {
    if (disabled || busy) return;
    setBusy(true);
    setError('');
    setCopyState('');
    try {
      const { device, token } = await api.create(name.trim() || TEXT.defaultName);
      const { palette, theme } = readAppearance();
      setCode(
        buildPairingCode({ origin: origin ?? globalThis.location.origin, token, palette, theme }),
      );
      setDevices((list) => [...list, device]);
      setName('');
    } catch (err) {
      setError(err instanceof Error ? err.message : TEXT.createError);
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopyState('copied');
    } catch {
      codeRef.current?.select();
      setCopyState('failed');
    }
  }

  async function remove(id: string) {
    if (disabled || busy) return;
    setBusy(true);
    setError('');
    try {
      await api.remove(id);
      setDevices((list) => list.filter((d) => d.id !== id));
      setConfirmId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : TEXT.removeError);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card desktop-devices" data-testid="desktop-quick-note-settings">
      <div className="card-heading">
        <div>
          <h2>{TEXT.title}</h2>
          <p>{TEXT.intro}</p>
        </div>
        <Laptop size={20} />
      </div>
      {demo ? (
        <p className="helper">{TEXT.demoDisabled}</p>
      ) : (
        <>
          {readOnly && <p className="helper">{TEXT.offline}</p>}
          {code ? (
            <div className="desktop-code" role="group" aria-label={TEXT.codeLabel}>
              <label className="field">
                {TEXT.codeLabel}
                <input
                  ref={codeRef}
                  readOnly
                  value={code}
                  spellCheck={false}
                  autoComplete="off"
                  onFocus={(event) => event.currentTarget.select()}
                />
              </label>
              <p className="helper">{TEXT.codeHelp}</p>
              <div className="desktop-actions">
                <button type="button" className="button primary" onClick={copy}>
                  <Copy size={16} />
                  {TEXT.copy}
                </button>
                <button type="button" className="button secondary" onClick={() => setCode('')}>
                  {TEXT.done}
                </button>
              </div>
              <p className="helper" role="status" aria-live="polite">
                {copyState === 'copied' ? TEXT.copied : copyState === 'failed' ? TEXT.copyFailed : ''}
              </p>
            </div>
          ) : (
            <form
              className="desktop-create"
              onSubmit={(event) => {
                event.preventDefault();
                void create();
              }}
            >
              <label className="field">
                {TEXT.nameLabel}
                <input
                  value={name}
                  maxLength={60}
                  placeholder={TEXT.defaultName}
                  disabled={disabled}
                  onChange={(event) => setName(event.target.value)}
                />
              </label>
              <button type="submit" className="button secondary" disabled={disabled || busy}>
                <Link2 size={16} />
                {busy ? TEXT.creating : TEXT.create}
              </button>
            </form>
          )}
          {error && (
            <p className="helper desktop-error" role="alert">
              <LocalText text={error} />
            </p>
          )}
          <h3>{TEXT.devices}</h3>
          {devices.length === 0 ? (
            <p className="helper">{TEXT.none}</p>
          ) : (
            <ul className="desktop-device-list">
              {devices.map((device) => (
                <li key={device.id}>
                  <div>
                    <strong>{device.name}</strong>
                    <small>
                      {device.lastUsedAt ? TEXT.lastUsed(formatTime(device.lastUsedAt)) : TEXT.neverUsed}
                    </small>
                  </div>
                  {confirmId === device.id ? (
                    <div className="desktop-confirm" role="group">
                      <span>{TEXT.removeConfirm(device.name)}</span>
                      <button
                        type="button"
                        className="text-button desktop-danger"
                        disabled={disabled || busy}
                        onClick={() => void remove(device.id)}
                      >
                        {TEXT.removeYes}
                      </button>
                      <button type="button" className="text-button" onClick={() => setConfirmId(null)}>
                        {TEXT.removeNo}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="text-button"
                      disabled={disabled || busy}
                      onClick={() => setConfirmId(device.id)}
                    >
                      <Trash2 size={16} />
                      {TEXT.remove}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
