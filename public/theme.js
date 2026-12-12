(function () {
  // v3.1: arayüz stili her zaman Cam (Klasik kaldırıldı; eski ritim-style kaydı yok sayılır).
  var theme = 'dark',
    palette = 'youtube',
    uiStyle = 'glass',
    locale = 'tr';
  try {
    var t = localStorage.getItem('ritim-theme'),
      p = localStorage.getItem('ritim-palette');
    if (['system', 'light', 'dark'].indexOf(t) !== -1) theme = t;
    if (
      ['forest', 'ocean', 'lavender', 'amber', 'vscode', 'youtube', 'night'].indexOf(
        p,
      ) !== -1
    )
      palette = p;
    var l = localStorage.getItem('ritim-locale');
    if (['tr', 'en'].indexOf(l) !== -1) locale = l;
  } catch (e) {}
  var root = document.documentElement;
  root.dataset.theme =
    theme === 'system'
      ? matchMedia('(prefers-color-scheme:dark)').matches
        ? 'dark'
        : 'light'
      : theme;
  root.dataset.palette = palette;
  root.dataset.style = uiStyle;
  root.lang = locale;
  try {
    var rawCustom = localStorage.getItem('ritim-custom-theme');
    if (rawCustom && root.style && typeof root.style.setProperty === 'function') {
      var c = JSON.parse(rawCustom);
      var hexRe = /^#[0-9a-fA-F]{6}$/;
      // 0 geçerli bir konumdur (sol/üst kenar); `x || 50` onu ortaya taşıyordu. TS normalizeCustomTheme ile aynı sınırlar.
      var pos = function (v) { var n = Number(v); return isFinite(n) ? Math.round(Math.max(0, Math.min(100, n))) : 50; };
      if (c && c.enabled) {
        root.dataset.customTheme = '1';
        var stops = Array.isArray(c.stops)
          ? c.stops.filter(function (s) { return s && hexRe.test(s.color); }).slice(0, 3)
          : [];
        var op = typeof c.ambientOpacity === 'number' ? Math.max(0, Math.min(100, Math.round(c.ambientOpacity))) : 50;
        var ang = typeof c.angle === 'number' ? Math.max(0, Math.min(360, Math.round(c.angle))) : 135;
        if (op > 0 && stops.length > 0) {
          var st = Math.round(op * 0.62);
          // Işık başına yoğunluk (0..100, yoksa 100) son alfayı ölçekler; custom-theme.ts buildAmbientBackground ile aynı.
          var k = function (s) { if (s.strength === undefined || s.strength === null) return 100; var n = Number(s.strength); return isFinite(n) ? Math.round(Math.max(0, Math.min(100, n))) : 100; };
          var sc = function (a, s) { return Math.round((a * k(s)) / 100); };
          var bgExpr = 'none';
          if (c.ambientMode === 'linear') {
            var lp = stops.map(function (s, i) {
              var pct = stops.length === 1 ? 50 : Math.round((i / (stops.length - 1)) * 100);
              return 'color-mix(in srgb, ' + s.color + ' ' + sc(st, s) + '%, transparent) ' + pct + '%';
            });
            if (lp.length === 1) lp.push('transparent 100%');
            bgExpr = 'linear-gradient(' + ang + 'deg, ' + lp.join(', ') + ')';
          } else if (c.ambientMode === 'aurora') {
            var ar = stops.map(function (s) {
              return 'radial-gradient(ellipse 68% 44% at ' + pos(s.x) + '% ' + pos(s.y) + '%, color-mix(in srgb, ' + s.color + ' ' + sc(Math.min(72, st + 8), s) + '%, transparent) 0%, transparent 70%)';
            });
            ar.push('linear-gradient(' + ang + 'deg, color-mix(in srgb, ' + stops[0].color + ' ' + sc(Math.round(st * 0.35), stops[0]) + '%, transparent), transparent 65%)');
            bgExpr = ar.join(', ');
          } else {
            bgExpr = stops.map(function (s) {
              return 'radial-gradient(circle at ' + pos(s.x) + '% ' + pos(s.y) + '%, color-mix(in srgb, ' + s.color + ' ' + sc(Math.min(76, st + 10), s) + '%, transparent) 0%, transparent 56%)';
            }).join(', ');
          }
          root.style.setProperty('--custom-ambient-bg', bgExpr);
        }
        var gOp = typeof c.glassOpacity === 'number' ? Math.max(25, Math.min(95, Math.round(c.glassOpacity))) : 54;
        var gBl = typeof c.glassBlur === 'number' ? Math.max(0, Math.min(40, Math.round(c.glassBlur))) : 22;
        var rad = typeof c.radius === 'number' ? Math.max(8, Math.min(32, Math.round(c.radius))) : 24;
        var grn = typeof c.grain === 'number' ? Math.max(0, Math.min(100, Math.round(c.grain))) : 18;
        root.style.setProperty('--custom-glass-opacity', gOp + '%');
        root.style.setProperty('--custom-glass-strong-opacity', Math.min(96, gOp + 24) + '%');
        root.style.setProperty('--custom-glass-blur', gBl + 'px');
        root.style.setProperty('--custom-radius', rad + 'px');
        root.style.setProperty('--custom-grain-opacity', ((grn / 100) * 0.08).toFixed(3));
        var lum = function (hex) {
          var ch = [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)].map(function (v) {
            var f = v / 255;
            return f <= 0.03928 ? f / 12.92 : Math.pow((f + 0.055) / 1.055, 2.4);
          });
          return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
        };
        var cr = function (a, b) {
          var la = lum(a), lb = lum(b);
          return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
        };
        var mix = function (a, b, t) {
          var out = '#';
          for (var i = 1; i < 7; i += 2) {
            var v = Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t);
            out += (v < 16 ? '0' : '') + v.toString(16);
          }
          return out;
        };
        // src/lib/custom-theme.ts deriveReadableText ile aynı: kontrasta göre mürekkep, gerekirse kartı zemine karıştır.
        var readable = function (bg, paper) {
          var prim = bg || paper;
          if (!prim) return null;
          var dark = cr(prim, '#18181b') >= cr(prim, '#f1f5f9');
          var sInk = dark ? '#18181b' : '#f1f5f9';
          var sMut = dark ? '#52525b' : '#a1a1aa';
          var ink = cr(prim, sInk) >= 4.5 ? sInk : cr(prim, '#000000') >= cr(prim, '#ffffff') ? '#000000' : '#ffffff';
          var surf = paper;
          if (bg && paper && cr(paper, ink) < 4.5) {
            for (var k = 1; k <= 10; k++) {
              surf = mix(paper, bg, k / 10);
              if (cr(surf, ink) >= 4.5) break;
            }
          }
          var mut = cr(prim, sMut) >= 4.5 && (!surf || cr(surf, sMut) >= 4.5) ? sMut : ink;
          return { ink: ink, muted: mut, paper: surf };
        };
        var cBg = hexRe.test(c.bg || '') ? c.bg : null;
        var cPaper = hexRe.test(c.paper || '') ? c.paper : null;
        var txt = readable(cBg, cPaper);
        var effAccent = c.accentFromOrb && stops[0] ? stops[0].color : c.accent;
        if (hexRe.test(effAccent || '')) {
          var aInk = lum(effAccent) > 0.1791 ? '#000000' : '#ffffff';
          root.style.setProperty('--green', effAccent);
          root.style.setProperty('--accent-ink', aInk);
          root.style.setProperty('--accent-hover', 'color-mix(in srgb, ' + effAccent + ' 84%, ' + aInk + ')');
          root.style.setProperty('--accent-line', 'color-mix(in srgb, ' + effAccent + ' 48%, var(--line))');
          root.style.setProperty('--light', 'color-mix(in srgb, ' + effAccent + ' 18%, var(--paper))');
          root.style.setProperty('--ring', effAccent);
        }
        if (cBg && txt) {
          var ink = txt.ink;
          var mut = txt.muted;
          root.style.setProperty('--bg', c.bg);
          root.style.setProperty('--sidebar', 'color-mix(in srgb, ' + c.bg + ' 92%, ' + ink + ')');
          root.style.setProperty('--ink', ink);
          root.style.setProperty('--muted', mut);
          root.style.setProperty('--line', 'color-mix(in srgb, ' + ink + ' 16%, ' + c.bg + ')');
          root.style.setProperty('--progress-track', 'color-mix(in srgb, ' + ink + ' 14%, ' + c.bg + ')');
        }
        if (cPaper && txt && txt.paper) {
          var pp = txt.paper;
          var lP = lum(pp) > 0.36;
          root.style.setProperty('--paper', pp);
          root.style.setProperty('--field-bg', 'color-mix(in srgb, ' + pp + ' 80%, ' + (lP ? '#ffffff' : '#000000') + ')');
          if (!cBg) {
            root.style.setProperty('--ink', txt.ink);
            root.style.setProperty('--muted', txt.muted);
            root.style.setProperty('--line', 'color-mix(in srgb, ' + txt.ink + ' 16%, ' + pp + ')');
            root.style.setProperty('--progress-track', 'color-mix(in srgb, ' + txt.ink + ' 14%, ' + pp + ')');
          }
        }
      }
    }
  } catch (e) {}
  function syncChrome() {
    var color = getComputedStyle(root).getPropertyValue('--bg').trim(),
      meta = document.querySelector('meta[name="theme-color"]');
    if (color && meta) meta.setAttribute('content', color);
  }
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', syncChrome, { once: true });
  else syncChrome();
  // Kıvılcım focus window: the desktop helper finds this Edge window by its title, so set it before the first
  // paint instead of after the state has loaded (same value as MINI_FOCUS_TITLE in src/lib/focus-window.ts).
  try {
    var query = new URLSearchParams(location.search);
    if (
      location.pathname.replace(/\/+$/, '') === '/odak' ||
      (query.get('bolum') === 'odak' && query.get('pencere') === 'mini')
    )
      document.title = 'Ritim Odak';
  } catch (e) {}
})();
