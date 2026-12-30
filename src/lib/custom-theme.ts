export const CUSTOM_THEME_KEY = 'ritim-custom-theme';
export const CUSTOM_THEME_EVENT = 'ritim-custom-theme-change';
export const MAX_AMBIENT_STOPS = 3;

export type AmbientStop = {
  id: string;
  color: string; // #rrggbb
  x: number; // 0..100
  y: number; // 0..100
  /** Bu ışığın kendi yoğunluğu: genel ortam yoğunluğunun yüzdesi (0..100, yoksa 100). */
  strength?: number;
};

export type AmbientMode = 'mesh' | 'aurora' | 'linear';

export type CustomThemeConfig = {
  enabled: boolean;
  stops: AmbientStop[];
  ambientMode: AmbientMode;
  ambientOpacity: number; // 0..100
  angle: number; // 0..360
  accent: string | null;
  accentFromOrb: boolean;
  bg: string | null;
  paper: string | null;
  glassOpacity: number; // 25..95
  glassBlur: number; // 0..40
  radius: number; // 8..32
  grain: number; // 0..100
};

export type StudioPreset = {
  id: string;
  labelTr: string;
  labelEn: string;
  config: CustomThemeConfig;
};

export const STUDIO_SWATCHES = [
  '#f5efe6',
  '#f472b6',
  '#a855f7',
  '#ef4444',
  '#f97316',
  '#eab308',
  '#22c55e',
  '#10b981',
  '#06b6d4',
  '#3b82f6',
  '#6366f1',
  '#8b5cf6',
  '#ec4899',
  '#14b8a6',
  '#94a3b8',
  '#e2e8f0',
] as const;

export const DEFAULT_CUSTOM_THEME: CustomThemeConfig = {
  enabled: false,
  stops: [
    { id: 's1', color: '#10b981', x: 24, y: 26 },
    { id: 's2', color: '#3b82f6', x: 76, y: 72 },
  ],
  ambientMode: 'mesh',
  ambientOpacity: 50,
  angle: 135,
  accent: null,
  accentFromOrb: false,
  bg: null,
  paper: null,
  glassOpacity: 54,
  glassBlur: 22,
  radius: 24,
  grain: 18,
};

export const STUDIO_PRESETS: readonly StudioPreset[] = [
  {
    id: 'zen-aurora',
    labelTr: 'Zen Aurora',
    labelEn: 'Zen Aurora',
    config: {
      enabled: true,
      stops: [
        { id: 's1', color: '#10b981', x: 20, y: 22 },
        { id: 's2', color: '#06b6d4', x: 78, y: 32 },
        { id: 's3', color: '#6366f1', x: 52, y: 84 },
      ],
      ambientMode: 'mesh',
      ambientOpacity: 58,
      angle: 135,
      accent: '#34d399',
      accentFromOrb: false,
      bg: '#0b1014',
      paper: '#131b22',
      glassOpacity: 54,
      glassBlur: 24,
      radius: 24,
      grain: 22,
    },
  },
  {
    id: 'midnight-rose',
    labelTr: 'Gece Gülü',
    labelEn: 'Midnight Rose',
    config: {
      enabled: true,
      stops: [
        { id: 's1', color: '#f43f5e', x: 22, y: 28 },
        { id: 's2', color: '#8b5cf6', x: 78, y: 68 },
        { id: 's3', color: '#3b82f6', x: 42, y: 86 },
      ],
      ambientMode: 'mesh',
      ambientOpacity: 54,
      angle: 140,
      accent: '#fb7185',
      accentFromOrb: false,
      bg: '#0d0a12',
      paper: '#171220',
      glassOpacity: 56,
      glassBlur: 24,
      radius: 24,
      grain: 20,
    },
  },
  {
    id: 'sunset-ember',
    labelTr: 'Gün Batımı',
    labelEn: 'Sunset Ember',
    config: {
      enabled: true,
      stops: [
        { id: 's1', color: '#f97316', x: 25, y: 24 },
        { id: 's2', color: '#f59e0b', x: 74, y: 34 },
        { id: 's3', color: '#e11d48', x: 64, y: 80 },
      ],
      ambientMode: 'aurora',
      ambientOpacity: 52,
      angle: 128,
      accent: '#fb923c',
      accentFromOrb: false,
      bg: '#120d0c',
      paper: '#1d1514',
      glassOpacity: 56,
      glassBlur: 22,
      radius: 22,
      grain: 24,
    },
  },
  {
    id: 'cyber-ocean',
    labelTr: 'Derin Okyanus',
    labelEn: 'Deep Ocean',
    config: {
      enabled: true,
      stops: [
        { id: 's1', color: '#3b82f6', x: 18, y: 26 },
        { id: 's2', color: '#22d3ee', x: 80, y: 74 },
      ],
      ambientMode: 'mesh',
      ambientOpacity: 60,
      angle: 150,
      accent: '#60a5fa',
      accentFromOrb: false,
      bg: '#08101c',
      paper: '#101d30',
      glassOpacity: 54,
      glassBlur: 26,
      radius: 24,
      grain: 15,
    },
  },
  {
    id: 'matcha-mist',
    labelTr: 'Matcha Sisi',
    labelEn: 'Matcha Mist',
    config: {
      enabled: true,
      stops: [
        { id: 's1', color: '#3c8c6c', x: 24, y: 24 },
        { id: 's2', color: '#34d399', x: 76, y: 70 },
        { id: 's3', color: '#ceab45', x: 72, y: 20 },
      ],
      ambientMode: 'aurora',
      ambientOpacity: 44,
      angle: 120,
      accent: '#6ee7b7',
      accentFromOrb: false,
      bg: '#0e1411',
      paper: '#161f1b',
      glassOpacity: 58,
      glassBlur: 20,
      radius: 20,
      grain: 18,
    },
  },
  {
    id: 'obsidian-pure',
    labelTr: 'Saf Obsidyen',
    labelEn: 'Pure Obsidian',
    config: {
      enabled: true,
      stops: [{ id: 's1', color: '#94a3b8', x: 50, y: 18 }],
      ambientMode: 'mesh',
      ambientOpacity: 18,
      angle: 180,
      accent: '#f1f5f9',
      accentFromOrb: false,
      bg: '#09090b',
      paper: '#151518',
      glassOpacity: 64,
      glassBlur: 24,
      radius: 18,
      grain: 12,
    },
  },
];

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

export function isValidHex(value: unknown): value is string {
  return typeof value === 'string' && HEX_RE.test(value);
}

function clamp(n: number, min: number, max: number, fallback: number): number {
  return typeof n === 'number' && Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
}

export function normalizeCustomTheme(raw: unknown): CustomThemeConfig {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_CUSTOM_THEME, stops: DEFAULT_CUSTOM_THEME.stops.map((s) => ({ ...s })) };
  const o = raw as Record<string, unknown>;
  const rawStops = Array.isArray(o.stops) ? o.stops : [];
  const stops: AmbientStop[] = [];
  for (let i = 0; i < rawStops.length && stops.length < MAX_AMBIENT_STOPS; i++) {
    const s = rawStops[i] as Record<string, unknown> | null;
    if (!s || typeof s !== 'object' || !isValidHex(s.color)) continue;
    stops.push({
      id: typeof s.id === 'string' && s.id.trim() ? s.id.trim().slice(0, 16) : `s${i + 1}`,
      color: s.color.toLowerCase(),
      x: clamp(Number(s.x), 0, 100, 50),
      y: clamp(Number(s.y), 0, 100, 50),
      strength: s.strength === undefined || s.strength === null ? 100 : clamp(Number(s.strength), 0, 100, 100),
    });
  }
  const safeStops = stops.length > 0 ? stops : DEFAULT_CUSTOM_THEME.stops.map((s) => ({ ...s }));
  const ambientMode: AmbientMode =
    o.ambientMode === 'aurora' || o.ambientMode === 'linear' || o.ambientMode === 'mesh'
      ? o.ambientMode
      : 'mesh';
  return {
    enabled: Boolean(o.enabled),
    stops: safeStops,
    ambientMode,
    ambientOpacity: clamp(Number(o.ambientOpacity), 0, 100, DEFAULT_CUSTOM_THEME.ambientOpacity),
    angle: clamp(Number(o.angle), 0, 360, DEFAULT_CUSTOM_THEME.angle),
    accent: isValidHex(o.accent) ? o.accent.toLowerCase() : null,
    accentFromOrb: Boolean(o.accentFromOrb),
    bg: isValidHex(o.bg) ? o.bg.toLowerCase() : null,
    paper: isValidHex(o.paper) ? o.paper.toLowerCase() : null,
    glassOpacity: clamp(Number(o.glassOpacity), 25, 95, DEFAULT_CUSTOM_THEME.glassOpacity),
    glassBlur: clamp(Number(o.glassBlur), 0, 40, DEFAULT_CUSTOM_THEME.glassBlur),
    radius: clamp(Number(o.radius), 8, 32, DEFAULT_CUSTOM_THEME.radius),
    grain: clamp(Number(o.grain), 0, 100, DEFAULT_CUSTOM_THEME.grain),
  };
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(hexA: string, hexB: string): number {
  const la = relativeLuminance(hexA);
  const lb = relativeLuminance(hexB);
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

/** Seçilen herhangi bir renk üzerinde WCAG AA (>= 4.58) okunurluğu matematiksel olarak garanti eden metin rengini döner. */
export function pickContrastInk(bgHex: string): '#000000' | '#ffffff' {
  const darkContrast = contrastRatio(bgHex, '#000000');
  const lightContrast = contrastRatio(bgHex, '#ffffff');
  return darkContrast >= lightContrast ? '#000000' : '#ffffff';
}

const TEXT_DARK = { ink: '#18181b', muted: '#52525b' };
const TEXT_LIGHT = { ink: '#f1f5f9', muted: '#a1a1aa' };
const AA = 4.5;

function mixHex(a: string, b: string, t: number): string {
  // CSS color-mix(in srgb, a (1-t), b t) ile aynı: gama kodlu kanalların doğrusal karışımı.
  const ca = hexToRgb(a);
  const cb = hexToRgb(b);
  return `#${ca
    .map((v, i) => Math.round(v * (1 - t) + cb[i] * t).toString(16).padStart(2, '0'))
    .join('')}`;
}

/**
 * Özel arka plan/kart renkleri için okunur metin renkleri.
 * Mürekkep eşik değeriyle değil gerçek kontrastla seçilir; kart rengi seçilen mürekkeple AA'yı
 * sağlamıyorsa (ör. koyu zemin + krem kart) kart arka plana doğru gereken en az oranda karıştırılır;
 * soluk metin AA altında kalırsa mürekkebe döner. `public/theme.js` aynı hesabı yapar.
 */
export function deriveReadableText(
  bg: string | null,
  paper: string | null,
): { ink: string; muted: string; paper: string | null } | null {
  const primary = bg ?? paper;
  if (!primary) return null;
  const side =
    contrastRatio(primary, TEXT_DARK.ink) >= contrastRatio(primary, TEXT_LIGHT.ink) ? TEXT_DARK : TEXT_LIGHT;
  const ink = contrastRatio(primary, side.ink) >= AA ? side.ink : pickContrastInk(primary);
  let surface = paper;
  if (bg && paper && contrastRatio(paper, ink) < AA) {
    for (let step = 1; step <= 10; step++) {
      surface = mixHex(paper, bg, step / 10);
      if (contrastRatio(surface, ink) >= AA) break;
    }
  }
  const surfaces = surface ? [primary, surface] : [primary];
  const muted = surfaces.every((c) => contrastRatio(c, side.muted) >= AA) ? side.muted : ink;
  return { ink, muted, paper: surface };
}

export function hslToHex(h: number, s: number, l: number): string {
  const hn = ((h % 360) + 360) % 360;
  const sn = Math.max(0, Math.min(100, s)) / 100;
  const ln = Math.max(0, Math.min(100, l)) / 100;
  const c = (1 - Math.abs(2 * ln - 1)) * sn;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = ln - c / 2;
  let r = 0, g = 0, b = 0;
  if (hn < 60) [r, g, b] = [c, x, 0];
  else if (hn < 120) [r, g, b] = [x, c, 0];
  else if (hn < 180) [r, g, b] = [0, c, x];
  else if (hn < 240) [r, g, b] = [0, x, c];
  else if (hn < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const toHex = (v: number) => Math.round((v + m) * 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/** Zen benzeri 3-nokta uyumlu renk üreticisi (analog veya üçlü armoni). */
export function generateHarmoniousStops(count: number, seedHue?: number): AmbientStop[] {
  const n = Math.max(1, Math.min(MAX_AMBIENT_STOPS, count));
  const base = seedHue !== undefined ? seedHue : Math.floor(Math.random() * 360);
  const spread = n === 3 ? 52 : 68;
  const coords: [number, number][] = [
    [20 + Math.floor(Math.random() * 20), 18 + Math.floor(Math.random() * 22)],
    [62 + Math.floor(Math.random() * 24), 58 + Math.floor(Math.random() * 24)],
    [34 + Math.floor(Math.random() * 36), 72 + Math.floor(Math.random() * 18)],
  ];
  const out: AmbientStop[] = [];
  for (let i = 0; i < n; i++) {
    out.push({
      id: `s${i + 1}`,
      color: hslToHex(base + i * spread, 72, 56),
      x: coords[i][0],
      y: coords[i][1],
    });
  }
  return out;
}

export function buildAmbientBackground(config: CustomThemeConfig): string {
  if (!config.enabled || config.ambientOpacity <= 0 || config.stops.length === 0) return 'none';
  const strength = Math.round(config.ambientOpacity * 0.62); // 0..62% alpha (cam okunurluğunu korur)
  // Her ışığın kendi yoğunluğu son alfa değerini ölçekler; 100'de eski çıktıyla birebir aynıdır.
  // `public/theme.js` aynı hesabı yapar.
  const scaled = (alpha: number, s: AmbientStop) => Math.round((alpha * stopStrength(s)) / 100);
  if (config.ambientMode === 'linear') {
    const parts = config.stops.map((s, idx) => {
      const pct = config.stops.length === 1 ? 50 : Math.round((idx / (config.stops.length - 1)) * 100);
      return `color-mix(in srgb, ${s.color} ${scaled(strength, s)}%, transparent) ${pct}%`;
    });
    if (parts.length === 1) {
      parts.push('transparent 100%');
    }
    return `linear-gradient(${config.angle}deg, ${parts.join(', ')})`;
  }
  if (config.ambientMode === 'aurora') {
    const rads = config.stops.map(
      (s) =>
        `radial-gradient(ellipse 68% 44% at ${s.x}% ${s.y}%, color-mix(in srgb, ${s.color} ${scaled(Math.min(72, strength + 8), s)}%, transparent) 0%, transparent 70%)`,
    );
    const sweep = `linear-gradient(${config.angle}deg, color-mix(in srgb, ${config.stops[0].color} ${scaled(Math.round(strength * 0.35), config.stops[0])}%, transparent), transparent 65%)`;
    return [...rads, sweep].join(', ');
  }
  // 'mesh' (Zen Browser çok noktalı ortam ışığı)
  return config.stops
    .map(
      (s) =>
        `radial-gradient(circle at ${s.x}% ${s.y}%, color-mix(in srgb, ${s.color} ${scaled(Math.min(76, strength + 10), s)}%, transparent) 0%, transparent 56%)`,
    )
    .join(', ');
}

export function stopStrength(stop: AmbientStop): number {
  const n = stop.strength;
  return typeof n === 'number' && Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n))) : 100;
}

/** Gradyan açısı yalnızca Doğrusal (yön) ve Aurora (ilk ışığın süpürmesi) modlarında çıktıya girer; Mesh'te kadran ışıkları döndürür. */
export function modeUsesAngle(mode: AmbientMode): boolean {
  return mode !== 'mesh';
}

/**
 * Mesh kadranı: ışık noktalarını ped merkezi etrafında saat yönünde `deltaDeg` kadar döndürür
 * (ekran koordinatı, y aşağı). Sonuç, sürüklemedeki gibi pedin görünür alanına sıkıştırılır;
 * çağıran sürükleme başındaki konumlardan döndürdüğü için aynı açıya dönünce konumlar aynen geri gelir.
 */
export function rotateStops(stops: AmbientStop[], deltaDeg: number): AmbientStop[] {
  const rad = (deltaDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return stops.map((s) => {
    const dx = s.x - 50;
    const dy = s.y - 50;
    return {
      ...s,
      x: Math.max(4, Math.min(96, Math.round(50 + dx * cos - dy * sin))),
      y: Math.max(6, Math.min(94, Math.round(50 + dx * sin + dy * cos))),
    };
  });
}

// --- Kullanıcı şablonları: Tema Stüdyosu ayarlarını adla kaydetme (localStorage; appearance-sync.ts hesapla eşitler) ---
export const CUSTOM_THEME_TEMPLATES_KEY = 'ritim-custom-theme-templates';
export const MAX_USER_TEMPLATES = 12;
export const MAX_TEMPLATE_NAME = 40;

export type UserThemeTemplate = {
  id: string;
  name: string;
  config: CustomThemeConfig;
};

export function normalizeTemplateName(raw: unknown): string {
  return typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, MAX_TEMPLATE_NAME) : '';
}

export function normalizeUserTemplates(raw: unknown): UserThemeTemplate[] {
  if (!Array.isArray(raw)) return [];
  const out: UserThemeTemplate[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (out.length >= MAX_USER_TEMPLATES) break;
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const name = normalizeTemplateName(o.name);
    const id = typeof o.id === 'string' && o.id.trim() ? o.id.trim().slice(0, 24) : '';
    if (!name || !id || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, name, config: { ...normalizeCustomTheme(o.config), enabled: true } });
  }
  return out;
}

/** Adds the templates of `extra` that `list` does not have (by id), up to the limit. */
export function mergeUserTemplates(list: UserThemeTemplate[], extra: UserThemeTemplate[]): UserThemeTemplate[] {
  const ids = new Set(list.map((tpl) => tpl.id));
  return [...list, ...extra.filter((tpl) => !ids.has(tpl.id))].slice(0, MAX_USER_TEMPLATES);
}

export function readUserTemplates(): UserThemeTemplate[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(CUSTOM_THEME_TEMPLATES_KEY);
    return raw ? normalizeUserTemplates(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

function writeUserTemplates(list: UserThemeTemplate[]): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    localStorage.setItem(CUSTOM_THEME_TEMPLATES_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

export type SaveTemplateResult =
  | { ok: true; templates: UserThemeTemplate[]; replaced: boolean }
  | { ok: false; reason: 'empty_name' | 'limit' | 'storage' };

/** Aynı adda (büyük/küçük harf duyarsız) şablon varsa üzerine yazar; yoksa başa ekler. */
export function addUserTemplate(
  list: UserThemeTemplate[],
  rawName: string,
  config: CustomThemeConfig,
  makeId: () => string = () => `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
): SaveTemplateResult {
  const name = normalizeTemplateName(rawName);
  if (!name) return { ok: false, reason: 'empty_name' };
  const snapshot = { ...normalizeCustomTheme(config), enabled: true };
  const idx = list.findIndex((t) => t.name.toLocaleLowerCase('tr') === name.toLocaleLowerCase('tr'));
  if (idx >= 0) {
    const next = list.map((t, i) => (i === idx ? { ...t, name, config: snapshot } : t));
    return { ok: true, templates: next, replaced: true };
  }
  if (list.length >= MAX_USER_TEMPLATES) return { ok: false, reason: 'limit' };
  return { ok: true, templates: [{ id: makeId(), name, config: snapshot }, ...list], replaced: false };
}

export function saveUserTemplate(rawName: string, config: CustomThemeConfig): SaveTemplateResult {
  const result = addUserTemplate(readUserTemplates(), rawName, config);
  if (!result.ok) return result;
  return writeUserTemplates(result.templates) ? result : { ok: false, reason: 'storage' };
}

export function deleteUserTemplate(id: string): UserThemeTemplate[] {
  const next = readUserTemplates().filter((t) => t.id !== id);
  writeUserTemplates(next);
  return next;
}

export const CUSTOM_CSS_VAR_KEYS = [
  '--custom-ambient-bg',
  '--custom-glass-opacity',
  '--custom-glass-strong-opacity',
  '--custom-glass-blur',
  '--custom-radius',
  '--custom-grain-opacity',
  '--green',
  '--accent-ink',
  '--accent-hover',
  '--accent-line',
  '--light',
  '--ring',
  '--bg',
  '--sidebar',
  '--paper',
  '--field-bg',
  '--line',
  '--ink',
  '--muted',
  '--progress-track',
] as const;

export function computeCustomThemeVars(config: CustomThemeConfig): Record<string, string> {
  if (!config.enabled) return {};
  const vars: Record<string, string> = {};
  vars['--custom-ambient-bg'] = buildAmbientBackground(config);
  vars['--custom-glass-opacity'] = `${config.glassOpacity}%`;
  vars['--custom-glass-strong-opacity'] = `${Math.min(96, config.glassOpacity + 24)}%`;
  vars['--custom-glass-blur'] = `${config.glassBlur}px`;
  vars['--custom-radius'] = `${config.radius}px`;
  vars['--custom-grain-opacity'] = ((config.grain / 100) * 0.08).toFixed(3);

  const effectiveAccent = config.accentFromOrb ? config.stops[0]?.color ?? null : config.accent;
  if (effectiveAccent && isValidHex(effectiveAccent)) {
    const accentInk = pickContrastInk(effectiveAccent);
    vars['--green'] = effectiveAccent;
    vars['--accent-ink'] = accentInk;
    vars['--accent-hover'] = `color-mix(in srgb, ${effectiveAccent} 84%, ${accentInk})`;
    vars['--accent-line'] = `color-mix(in srgb, ${effectiveAccent} 48%, var(--line))`;
    vars['--light'] = `color-mix(in srgb, ${effectiveAccent} 18%, var(--paper))`;
    vars['--ring'] = effectiveAccent;
  }

  const bg = config.bg && isValidHex(config.bg) ? config.bg : null;
  const rawPaper = config.paper && isValidHex(config.paper) ? config.paper : null;
  const text = deriveReadableText(bg, rawPaper);

  if (bg && text) {
    const { ink, muted } = text;
    vars['--bg'] = bg;
    vars['--sidebar'] = `color-mix(in srgb, ${bg} 92%, ${ink})`;
    vars['--ink'] = ink;
    vars['--muted'] = muted;
    vars['--line'] = `color-mix(in srgb, ${ink} 16%, ${bg})`;
    vars['--progress-track'] = `color-mix(in srgb, ${ink} 14%, ${bg})`;
  }

  if (rawPaper && text?.paper) {
    const { ink, muted, paper } = text;
    const isLightPaper = relativeLuminance(paper) > 0.36;
    vars['--paper'] = paper;
    vars['--field-bg'] = `color-mix(in srgb, ${paper} 80%, ${isLightPaper ? '#ffffff' : '#000000'})`;
    if (!bg) {
      vars['--ink'] = ink;
      vars['--muted'] = muted;
      vars['--line'] = `color-mix(in srgb, ${ink} 16%, ${paper})`;
      vars['--progress-track'] = `color-mix(in srgb, ${ink} 14%, ${paper})`;
    }
  }

  return vars;
}

export function readCustomTheme(storage?: Pick<Storage, 'getItem'>): CustomThemeConfig {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    if (!store) return normalizeCustomTheme(null);
    const raw = store.getItem(CUSTOM_THEME_KEY);
    if (!raw) return normalizeCustomTheme(null);
    return normalizeCustomTheme(JSON.parse(raw));
  } catch {
    return normalizeCustomTheme(null);
  }
}

export function hasCustomSurfaceOverride(config: CustomThemeConfig): boolean {
  return config.enabled && (Boolean(config.bg) || Boolean(config.paper));
}

export function clearCustomSurfaces(config: CustomThemeConfig): CustomThemeConfig {
  return { ...config, bg: null, paper: null };
}

export function saveCustomTheme(
  config: CustomThemeConfig,
  storage?: Pick<Storage, 'setItem' | 'removeItem'>,
): CustomThemeConfig {
  const normalized = normalizeCustomTheme(config);
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    if (store) {
      if (!normalized.enabled) store.removeItem(CUSTOM_THEME_KEY);
      else store.setItem(CUSTOM_THEME_KEY, JSON.stringify(normalized));
    }
  } catch {
    // depolama kapalıysa bellek içi uygulama sürer
  }
  if (!storage && typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new Event(CUSTOM_THEME_EVENT));
  }
  return normalized;
}

export function applyCustomThemeToRoot(
  config: CustomThemeConfig,
  root: HTMLElement = document.documentElement,
): void {
  if (!root || !root.style) return;
  const vars = config.enabled ? computeCustomThemeVars(config) : {};
  // Yalnızca değişen değişkenler yazılır: sürüklemede her karede tüm kökü sil-yaz yapmak bütün sayfanın
  // stilini iki kez geçersiz kılıyordu.
  for (const key of CUSTOM_CSS_VAR_KEYS) {
    const next = vars[key];
    if (next === undefined) {
      if (root.style.getPropertyValue(key)) root.style.removeProperty(key);
    } else if (root.style.getPropertyValue(key) !== next) {
      root.style.setProperty(key, next);
    }
  }
  if (!config.enabled) {
    delete root.dataset.customTheme;
    return;
  }
  root.dataset.customTheme = '1';
  if (typeof document !== 'undefined') {
    // Özel zemin varsa zorunlu stil hesabı (getComputedStyle) gerekmez.
    const bg = vars['--bg'] ?? getComputedStyle(root).getPropertyValue('--bg').trim();
    if (bg) {
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg);
    }
  }
}
