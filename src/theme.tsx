import { useEffect, useState } from 'react';
import { Sun, Moon, Monitor, Palette } from 'lucide-react';
import { useT } from './i18n/index.ts';
import type { MessageKey } from './i18n/index.ts';
import {
  applyCustomThemeToRoot,
  clearCustomSurfaces,
  CUSTOM_THEME_EVENT,
  hasCustomSurfaceOverride,
  readCustomTheme,
  saveCustomTheme,
} from './lib/custom-theme.ts';

// Palet sırası scripts/gen-desktop-palette.mjs, public/theme.js ve desktop-devices.ts ile aynı kalır.
const PALETTES: { id: string; key: MessageKey }[] = [
  { id: 'forest', key: 'theme.palette.forest' },
  { id: 'ocean', key: 'theme.palette.ocean' },
  { id: 'lavender', key: 'theme.palette.lavender' },
  { id: 'amber', key: 'theme.palette.amber' },
  { id: 'vscode', key: 'theme.palette.vscode' },
  { id: 'youtube', key: 'theme.palette.youtube' },
  { id: 'night', key: 'theme.palette.night' },
];
const MODES = ['system', 'light', 'dark'];
// v3.1: Klasik stil kaldırıldı; arayüz her zaman Cam. `data-style="glass"` öneki CSS özgüllüğü için korunur
// (glass.css, custom-theme.css); eski `ritim-style` kaydı yok sayılır ve temizlenir.
export const UI_STYLE = 'glass';
function preference(key: string, allowed: string[], fallback: string) {
  try {
    const value = localStorage.getItem(key);
    return value && allowed.includes(value) ? value : fallback;
  } catch {
    return fallback;
  }
}
const readPalette = () =>
  preference(
    'ritim-palette',
    PALETTES.map((p) => p.id),
    'youtube',
  );
export default function ThemeControl() {
  const t = useT();
  const [theme, setTheme] = useState(() =>
    preference('ritim-theme', MODES, 'dark'),
  );
  const [palette, setPalette] = useState(readPalette);
  const [surfaceOverride, setSurfaceOverride] = useState(() =>
    hasCustomSurfaceOverride(readCustomTheme()),
  );

  function releaseStudioSurfaces() {
    const custom = readCustomTheme();
    if (!hasCustomSurfaceOverride(custom)) return;
    const next = saveCustomTheme(clearCustomSurfaces(custom));
    applyCustomThemeToRoot(next);
    setSurfaceOverride(false);
  }

  function handlePaletteChange(nextPalette: string) {
    // Switching palette while Theme Studio locks bg/paper would silently hide the change;
    // release only custom surface colors while keeping ambient glow & glass settings.
    releaseStudioSurfaces();
    setPalette(nextPalette);
  }

  function handleModeChange(nextMode: string) {
    releaseStudioSurfaces();
    setTheme(nextMode);
  }

  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme:dark)');
    const apply = () => {
      const root = document.documentElement;
      root.dataset.theme =
        theme === 'system' ? (media.matches ? 'dark' : 'light') : theme;
      root.dataset.palette = palette;
      root.dataset.style = UI_STYLE;
      const custom = readCustomTheme();
      applyCustomThemeToRoot(custom, root);
      setSurfaceOverride(hasCustomSurfaceOverride(custom));
      const color = getComputedStyle(root).getPropertyValue('--bg').trim();
      if (color)
        document
          .querySelector('meta[name="theme-color"]')
          ?.setAttribute('content', color);
    };
    apply();
    try {
      localStorage.setItem('ritim-theme', theme);
      localStorage.setItem('ritim-palette', palette);
      localStorage.removeItem('ritim-style');
    } catch {}
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [theme, palette]);
  useEffect(() => {
    const syncCustom = () => {
      const custom = readCustomTheme();
      setSurfaceOverride(hasCustomSurfaceOverride(custom));
    };
    const sync = (e: StorageEvent) => {
      if (e.key === 'ritim-theme' || e.key === null)
        setTheme(preference('ritim-theme', MODES, 'dark'));
      if (e.key === 'ritim-palette' || e.key === null) setPalette(readPalette());
      if (e.key === 'ritim-custom-theme' || e.key === null) {
        const custom = readCustomTheme();
        applyCustomThemeToRoot(custom);
        setSurfaceOverride(hasCustomSurfaceOverride(custom));
      }
    };
    window.addEventListener('storage', sync);
    window.addEventListener(CUSTOM_THEME_EVENT, syncCustom);
    return () => {
      window.removeEventListener('storage', sync);
      window.removeEventListener(CUSTOM_THEME_EVENT, syncCustom);
    };
  }, []);
  return (
    <div className="appearance-wrap">
      <div
        className="appearance-controls"
        role="group"
        aria-label={t('theme.group')}
      >
        <label className="theme-control palette-control">
          <span className="sr-only">{t('theme.palette')}</span>
          <Palette size={15} />
          <select
            aria-label={t('theme.palette')}
            value={palette}
            onChange={(e) => handlePaletteChange(e.target.value)}
          >
            {PALETTES.map((p) => (
              <option value={p.id} key={p.id}>
                {t(p.key)}
              </option>
            ))}
          </select>
        </label>
        <label className="theme-control">
          <span className="sr-only">{t('theme.mode')}</span>
          {theme === 'dark' ? (
            <Moon size={15} />
          ) : theme === 'light' ? (
            <Sun size={15} />
          ) : (
            <Monitor size={15} />
          )}
          <select
            aria-label={t('theme.mode')}
            value={theme}
            onChange={(e) => handleModeChange(e.target.value)}
          >
            <option value="system">{t('theme.mode.system')}</option>
            <option value="light">{t('theme.mode.light')}</option>
            <option value="dark">{t('theme.mode.dark')}</option>
          </select>
        </label>
      </div>
      {surfaceOverride && (
        <p className="theme-studio-override" data-testid="theme-studio-override">
          <span>{t('theme.studioOverride')}</span>{' '}
          <button type="button" className="text-button" onClick={releaseStudioSurfaces}>
            {t('theme.studioRelease')}
          </button>
        </p>
      )}
    </div>
  );
}
