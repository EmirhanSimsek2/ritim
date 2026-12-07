import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import {
  Check,
  Minus,
  Palette,
  Plus,
  RotateCcw,
  Shuffle,
  Sparkles,
} from 'lucide-react';
import {
  applyCustomThemeToRoot,
  buildAmbientBackground,
  DEFAULT_CUSTOM_THEME,
  generateHarmoniousStops,
  MAX_AMBIENT_STOPS,
  normalizeCustomTheme,
  readCustomTheme,
  saveCustomTheme,
  STUDIO_PRESETS,
  STUDIO_SWATCHES,
  type AmbientMode,
  type CustomThemeConfig,
} from '../lib/custom-theme.ts';
import { useLocale, useT } from '../i18n/index.ts';
import '../theme-studio.css';

export default function ThemeStudio() {
  const t = useT();
  const { locale } = useLocale();
  const [config, setConfig] = useState<CustomThemeConfig>(() => readCustomTheme());
  const [selectedIdx, setSelectedIdx] = useState(0);
  const padRef = useRef<HTMLDivElement | null>(null);
  const dialRef = useRef<HTMLDivElement | null>(null);
  const draggingOrbRef = useRef<number | null>(null);
  const draggingDialRef = useRef(false);

  const safeIdx = Math.min(selectedIdx, Math.max(0, config.stops.length - 1));
  const activeStop = config.stops[safeIdx] ?? config.stops[0];

  // Sürükleme sırasında her pointermove'da localStorage'a yazmak ve tüm CSS değişkenlerini yeniden basmak
  // (cam bulanıklığıyla tüm sayfanın stilini yeniden hesaplatır) takılmaya yol açıyordu: hareketler kare
  // başına bire indirilir, depoya yalnızca bırakınca yazılır.
  const configRef = useRef(config);
  configRef.current = config;
  const pendingDragRef = useRef<(() => void) | null>(null);
  const dragFrameRef = useRef<number | null>(null);

  function commit(next: CustomThemeConfig, persist = true) {
    const saved = persist ? saveCustomTheme(next) : normalizeCustomTheme(next);
    configRef.current = saved;
    setConfig(saved);
    applyCustomThemeToRoot(saved);
  }

  function update(patch: Partial<CustomThemeConfig>, persist = true) {
    commit({ ...configRef.current, enabled: true, ...patch }, persist);
  }

  function scheduleDrag(apply: () => void) {
    pendingDragRef.current = apply;
    if (dragFrameRef.current !== null) return;
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (cb: FrameRequestCallback) => setTimeout(() => cb(0), 16) as unknown as number;
    dragFrameRef.current = raf(() => {
      dragFrameRef.current = null;
      const run = pendingDragRef.current;
      pendingDragRef.current = null;
      run?.();
    });
  }

  function endDrag() {
    if (dragFrameRef.current !== null) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(dragFrameRef.current);
      dragFrameRef.current = null;
    }
    const run = pendingDragRef.current;
    pendingDragRef.current = null;
    run?.();
    saveCustomTheme(configRef.current);
  }

  useEffect(
    () => () => {
      if (dragFrameRef.current !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(dragFrameRef.current);
      }
    },
    [],
  );

  useEffect(() => {
    applyCustomThemeToRoot(config);
  }, []);

  function updateStop(index: number, patch: Partial<{ color: string; x: number; y: number }>, persist = true) {
    const nextStops = configRef.current.stops.map((s, i) => (i === index ? { ...s, ...patch } : s));
    update({ stops: nextStops }, persist);
  }

  function addStop() {
    if (config.stops.length >= MAX_AMBIENT_STOPS) return;
    const nextColors = ['#8b5cf6', '#f43f5e', '#06b6d4'];
    const color = nextColors[config.stops.length % nextColors.length];
    const nextStops = [
      ...config.stops,
      {
        id: `s${Date.now().toString(36).slice(-4)}`,
        color,
        x: config.stops.length === 1 ? 76 : 50,
        y: config.stops.length === 1 ? 72 : 82,
      },
    ];
    setSelectedIdx(nextStops.length - 1);
    update({ stops: nextStops });
  }

  function removeStop() {
    if (config.stops.length <= 1) return;
    const nextStops = config.stops.filter((_, i) => i !== safeIdx);
    setSelectedIdx(Math.max(0, safeIdx - 1));
    update({ stops: nextStops });
  }

  function shuffleHarmony() {
    const stops = generateHarmoniousStops(config.stops.length);
    update({ stops });
  }

  function resetAll() {
    const off: CustomThemeConfig = {
      ...DEFAULT_CUSTOM_THEME,
      stops: DEFAULT_CUSTOM_THEME.stops.map((s) => ({ ...s })),
      enabled: false,
    };
    setSelectedIdx(0);
    commit(off);
  }

  function moveOrbToPointer(clientX: number, clientY: number, orbIndex: number) {
    const pad = padRef.current;
    if (!pad) return;
    const rect = pad.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = Math.max(4, Math.min(96, Math.round(((clientX - rect.left) / rect.width) * 100)));
    const y = Math.max(6, Math.min(94, Math.round(((clientY - rect.top) / rect.height) * 100)));
    updateStop(orbIndex, { x, y }, false);
  }

  function handlePadPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if ((event.target as HTMLElement).closest('button')) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    draggingOrbRef.current = safeIdx;
    moveOrbToPointer(event.clientX, event.clientY, safeIdx);
  }

  function handleOrbPointerDown(index: number, event: ReactPointerEvent<HTMLButtonElement>) {
    event.stopPropagation();
    setSelectedIdx(index);
    draggingOrbRef.current = index;
    padRef.current?.setPointerCapture?.(event.pointerId);
  }

  function handlePadPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const orb = draggingOrbRef.current;
    if (orb === null) return;
    const { clientX, clientY } = event;
    scheduleDrag(() => moveOrbToPointer(clientX, clientY, orb));
  }

  function handlePadPointerUp() {
    if (draggingOrbRef.current === null) return;
    draggingOrbRef.current = null;
    endDrag();
  }

  function updateAngleFromPointer(clientX: number, clientY: number) {
    const el = dialRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const rad = Math.atan2(clientY - cy, clientX - cx);
    const deg = (Math.round((rad * 180) / Math.PI) + 450) % 360;
    update({ angle: deg }, false);
  }

  function handleDialPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    event.currentTarget.setPointerCapture?.(event.pointerId);
    draggingDialRef.current = true;
    updateAngleFromPointer(event.clientX, event.clientY);
  }

  function handleDialPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (!draggingDialRef.current) return;
    const { clientX, clientY } = event;
    scheduleDrag(() => updateAngleFromPointer(clientX, clientY));
  }

  function handleDialPointerUp() {
    if (!draggingDialRef.current) return;
    draggingDialRef.current = false;
    endDrag();
  }

  const padPreviewBg = buildAmbientBackground({ ...config, enabled: true });

  return (
    <section className="card theme-studio-card" data-testid="theme-studio">
      <div className="card-heading">
        <div>
          <h2>
            <Sparkles size={17} aria-hidden="true" /> {t('studio.title')}
          </h2>
          <p>{t('studio.subtitle')}</p>
        </div>
        <div className="theme-studio-head-actions">
          <label className="settings-toggle theme-studio-toggle">
            <input
              type="checkbox"
              data-testid="studio-enable-toggle"
              checked={config.enabled}
              onChange={(e) => commit({ ...config, enabled: e.target.checked })}
            />
            <span>{config.enabled ? t('studio.enabled') : t('studio.disabled')}</span>
          </label>
          {config.enabled && (
            <button
              type="button"
              className="button secondary theme-studio-reset"
              data-testid="studio-reset-btn"
              onClick={resetAll}
            >
              <RotateCcw size={14} aria-hidden="true" />
              {t('studio.reset')}
            </button>
          )}
        </div>
      </div>

      {/* Tek tıkla hazır stüdyo temaları */}
      <div className="theme-studio-presets" role="group" aria-label={t('studio.presets')}>
        {STUDIO_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className="theme-studio-preset-btn"
            data-studio-preset={preset.id}
            onClick={() => {
              setSelectedIdx(0);
              commit({
                ...preset.config,
                stops: preset.config.stops.map((s) => ({ ...s })),
              });
            }}
          >
            <span className="theme-studio-preset-dots" aria-hidden="true">
              {preset.config.stops.map((s) => (
                <i key={s.id} style={{ background: s.color }} />
              ))}
            </span>
            <span>{locale === 'en' ? preset.labelEn : preset.labelTr}</span>
          </button>
        ))}
      </div>

      <div className="theme-studio-layout">
        {/* Sol: Zen Browser tarzı etkileşimli 2B çok noktalı ortam ışığı pedi */}
        <div className="theme-studio-zen-col">
          <div
            ref={padRef}
            className="theme-studio-pad"
            data-testid="studio-gradient-pad"
            style={{ '--pad-preview': padPreviewBg } as CSSProperties}
            onPointerDown={handlePadPointerDown}
            onPointerMove={handlePadPointerMove}
            onPointerUp={handlePadPointerUp}
            onPointerCancel={handlePadPointerUp}
          >
            <div className="theme-studio-pad-modes" role="group" aria-label={t('studio.ambientMode')}>
              {(['mesh', 'aurora', 'linear'] as AmbientMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className={config.ambientMode === mode ? 'selected' : ''}
                  aria-pressed={config.ambientMode === mode}
                  onClick={() => update({ ambientMode: mode })}
                >
                  {t(`studio.mode.${mode}`)}
                </button>
              ))}
            </div>

            {config.stops.map((stop, idx) => {
              const selected = idx === safeIdx;
              return (
                <button
                  key={stop.id}
                  type="button"
                  className={`theme-studio-orb ${selected ? 'is-selected' : ''}`}
                  data-studio-orb={idx}
                  aria-label={t('studio.orbAria', { index: idx + 1, color: stop.color })}
                  aria-pressed={selected}
                  style={
                    {
                      left: `${stop.x}%`,
                      top: `${stop.y}%`,
                      '--orb-color': stop.color,
                    } as CSSProperties
                  }
                  onPointerDown={(e) => handleOrbPointerDown(idx, e)}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedIdx(idx);
                  }}
                />
              );
            })}

            <div className="theme-studio-pad-actions">
              <button
                type="button"
                className="icon-button"
                data-testid="studio-add-orb"
                aria-label={t('studio.addOrb')}
                title={t('studio.addOrb')}
                disabled={config.stops.length >= MAX_AMBIENT_STOPS}
                onClick={addStop}
              >
                <Plus size={15} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="icon-button"
                data-testid="studio-remove-orb"
                aria-label={t('studio.removeOrb')}
                title={t('studio.removeOrb')}
                disabled={config.stops.length <= 1}
                onClick={removeStop}
              >
                <Minus size={15} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="icon-button"
                data-testid="studio-harmony-btn"
                aria-label={t('studio.harmony')}
                title={t('studio.harmony')}
                onClick={shuffleHarmony}
              >
                <Shuffle size={15} aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Seçili ışık noktası renk şeridi + özel renk seçici */}
          <div className="theme-studio-swatches" role="group" aria-label={t('studio.orbColor')}>
            {STUDIO_SWATCHES.map((hex) => {
              const active = activeStop?.color.toLowerCase() === hex.toLowerCase();
              return (
                <button
                  key={hex}
                  type="button"
                  className={`theme-studio-swatch ${active ? 'selected' : ''}`}
                  style={{ background: hex }}
                  aria-label={hex}
                  aria-pressed={active}
                  onClick={() => updateStop(safeIdx, { color: hex })}
                >
                  {active && <Check size={12} aria-hidden="true" />}
                </button>
              );
            })}
            <label
              className="theme-studio-swatch theme-studio-swatch-custom"
              title={t('spaces.color.custom')}
              aria-label={t('spaces.color.custom')}
            >
              <Palette size={13} aria-hidden="true" />
              <input
                type="color"
                data-testid="studio-orb-custom-color"
                aria-label={t('spaces.color.custom')}
                value={activeStop?.color ?? '#10b981'}
                onChange={(e) => updateStop(safeIdx, { color: e.target.value })}
              />
            </label>
          </div>

          {/* Ortam ışığı yoğunluğu + Zen tarzı açı kadranı */}
          <div className="theme-studio-zen-bottom">
            <label className="theme-studio-slider-field">
              <div>
                <span>{t('studio.ambientOpacity')}</span>
                <strong>{config.ambientOpacity}%</strong>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={config.ambientOpacity}
                onChange={(e) => update({ ambientOpacity: Number(e.target.value) })}
              />
            </label>
            <div className="theme-studio-dial-wrap">
              <div
                ref={dialRef}
                className="theme-studio-dial"
                role="slider"
                tabIndex={0}
                aria-label={t('studio.angle')}
                aria-valuemin={0}
                aria-valuemax={360}
                aria-valuenow={config.angle}
                style={{ '--dial-angle': `${config.angle}deg` } as CSSProperties}
                onPointerDown={handleDialPointerDown}
                onPointerMove={handleDialPointerMove}
                onPointerUp={handleDialPointerUp}
                onPointerCancel={handleDialPointerUp}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
                    e.preventDefault();
                    update({ angle: (config.angle + 15) % 360 });
                  } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
                    e.preventDefault();
                    update({ angle: (config.angle + 345) % 360 });
                  }
                }}
              >
                <span className="theme-studio-dial-needle" aria-hidden="true" />
              </div>
              <small>{config.angle}°</small>
            </div>
          </div>
        </div>

        {/* Sağ: Çok bölgeli renk + Cam/Köşe/Doku ayarları */}
        <div className="theme-studio-controls-col">
          <div className="theme-studio-zones">
            <div className="theme-studio-zone-row">
              <div>
                <strong>{t('studio.zoneAccent')}</strong>
                <small>{t('studio.zoneAccentHint')}</small>
              </div>
              <div className="theme-studio-zone-inputs">
                <label className="theme-studio-color-chip">
                  <input
                    type="color"
                    aria-label={t('studio.zoneAccent')}
                    value={
                      config.accentFromOrb
                        ? activeStop?.color ?? '#10b981'
                        : config.accent ?? '#3c8c6c'
                    }
                    onChange={(e) => update({ accent: e.target.value, accentFromOrb: false })}
                  />
                  <span>
                    {config.accentFromOrb
                      ? t('studio.fromOrb')
                      : config.accent ?? t('studio.auto')}
                  </span>
                </label>
                {config.accent && !config.accentFromOrb && (
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => update({ accent: null })}
                  >
                    {t('studio.auto')}
                  </button>
                )}
              </div>
            </div>

            <label className="settings-toggle theme-studio-subtoggle">
              <input
                type="checkbox"
                checked={config.accentFromOrb}
                onChange={(e) => update({ accentFromOrb: e.target.checked })}
              />
              <span>{t('studio.accentFromOrb')}</span>
            </label>

            <div className="theme-studio-zone-row">
              <div>
                <strong>{t('studio.zoneBg')}</strong>
                <small>{t('studio.zoneBgHint')}</small>
              </div>
              <div className="theme-studio-zone-inputs">
                <label className="theme-studio-color-chip">
                  <input
                    type="color"
                    aria-label={t('studio.zoneBg')}
                    value={config.bg ?? '#0f0f0f'}
                    onChange={(e) => update({ bg: e.target.value })}
                  />
                  <span>{config.bg ?? t('studio.auto')}</span>
                </label>
                {config.bg && (
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => update({ bg: null })}
                  >
                    {t('studio.auto')}
                  </button>
                )}
              </div>
            </div>

            <div className="theme-studio-zone-row">
              <div>
                <strong>{t('studio.zonePaper')}</strong>
                <small>{t('studio.zonePaperHint')}</small>
              </div>
              <div className="theme-studio-zone-inputs">
                <label className="theme-studio-color-chip">
                  <input
                    type="color"
                    aria-label={t('studio.zonePaper')}
                    value={config.paper ?? '#1a1a1f'}
                    onChange={(e) => update({ paper: e.target.value })}
                  />
                  <span>{config.paper ?? t('studio.auto')}</span>
                </label>
                {config.paper && (
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => update({ paper: null })}
                  >
                    {t('studio.auto')}
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="theme-studio-sliders">
            <label className="theme-studio-slider-field">
              <div>
                <span>{t('studio.glassOpacity')}</span>
                <strong>{config.glassOpacity}%</strong>
              </div>
              <input
                type="range"
                min={25}
                max={95}
                value={config.glassOpacity}
                onChange={(e) => update({ glassOpacity: Number(e.target.value) })}
              />
            </label>

            <label className="theme-studio-slider-field">
              <div>
                <span>{t('studio.glassBlur')}</span>
                <strong>{config.glassBlur} px</strong>
              </div>
              <input
                type="range"
                min={0}
                max={40}
                value={config.glassBlur}
                onChange={(e) => update({ glassBlur: Number(e.target.value) })}
              />
            </label>

            <label className="theme-studio-slider-field">
              <div>
                <span>{t('studio.radius')}</span>
                <strong>{config.radius} px</strong>
              </div>
              <input
                type="range"
                min={8}
                max={32}
                value={config.radius}
                onChange={(e) => update({ radius: Number(e.target.value) })}
              />
            </label>

            <label className="theme-studio-slider-field">
              <div>
                <span>{t('studio.grain')}</span>
                <strong>{config.grain}%</strong>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={config.grain}
                onChange={(e) => update({ grain: Number(e.target.value) })}
              />
            </label>
          </div>
        </div>
      </div>
    </section>
  );
}
