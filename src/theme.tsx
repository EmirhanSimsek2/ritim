import { useEffect, useState } from 'react';
import { Sun, Moon, Monitor, Palette, Sparkles } from 'lucide-react';
import { useT } from './i18n/index.ts';
import type { MessageKey } from './i18n/index.ts';
import { applyCustomThemeToRoot, readCustomTheme } from './lib/custom-theme.ts';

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
// Arayüz stili cihaz başına saklanır: "glass" yeni cam katmanlı düzen, "classic" önceki tasarım.
export const UI_STYLES = ['glass', 'classic'];
export const DEFAULT_UI_STYLE = 'glass';
function preference(key: string, allowed: string[], fallback: string) {
  try {
    const value = localStorage.getItem(key);
    return value && allowed.includes(value) ? value : fallback;
  } catch {
    return fallback;
  }
}
const readStyle = () => preference('ritim-style', UI_STYLES, DEFAULT_UI_STYLE);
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
  const [uiStyle, setUiStyle] = useState(readStyle);
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme:dark)');
    const apply = () => {
      const root = document.documentElement;
      root.dataset.theme =
        theme === 'system' ? (media.matches ? 'dark' : 'light') : theme;
      root.dataset.palette = palette;
      root.dataset.style = uiStyle;
      applyCustomThemeToRoot(readCustomTheme(), root);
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
      localStorage.setItem('ritim-style', uiStyle);
    } catch {}
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [theme, palette, uiStyle]);
  useEffect(() => {
    const sync = (e: StorageEvent) => {
      if (e.key === 'ritim-theme' || e.key === null)
        setTheme(preference('ritim-theme', MODES, 'dark'));
      if (e.key === 'ritim-palette' || e.key === null) setPalette(readPalette());
      if (e.key === 'ritim-style' || e.key === null) setUiStyle(readStyle());
      if (e.key === 'ritim-custom-theme' || e.key === null) {
        applyCustomThemeToRoot(readCustomTheme());
      }
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);
  return (
    <div
      className="appearance-controls"
      role="group"
      aria-label={t('theme.group')}
    >
      <label className="theme-control style-control">
        <span className="sr-only">{t('theme.style')}</span>
        <Sparkles size={15} />
        <select
          aria-label={t('theme.style')}
          value={uiStyle}
          onChange={(e) => setUiStyle(e.target.value)}
        >
          <option value="glass">{t('theme.style.glass')}</option>
          <option value="classic">{t('theme.style.classic')}</option>
        </select>
      </label>
      <label className="theme-control palette-control">
        <span className="sr-only">{t('theme.palette')}</span>
        <Palette size={15} />
        <select
          aria-label={t('theme.palette')}
          value={palette}
          onChange={(e) => setPalette(e.target.value)}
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
          onChange={(e) => setTheme(e.target.value)}
        >
          <option value="system">{t('theme.mode.system')}</option>
          <option value="light">{t('theme.mode.light')}</option>
          <option value="dark">{t('theme.mode.dark')}</option>
        </select>
      </label>
    </div>
  );
}
