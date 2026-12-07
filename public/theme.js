(function () {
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
    var s = localStorage.getItem('ritim-style');
    if (['glass', 'classic'].indexOf(s) !== -1) uiStyle = s;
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
      if (c && c.enabled) {
        root.dataset.customTheme = '1';
        var stops = Array.isArray(c.stops)
          ? c.stops.filter(function (s) { return s && hexRe.test(s.color); }).slice(0, 3)
          : [];
        var op = typeof c.ambientOpacity === 'number' ? Math.max(0, Math.min(100, Math.round(c.ambientOpacity))) : 50;
        var ang = typeof c.angle === 'number' ? Math.max(0, Math.min(360, Math.round(c.angle))) : 135;
        if (op > 0 && stops.length > 0) {
          var st = Math.round(op * 0.62);
          var bgExpr = 'none';
          if (c.ambientMode === 'linear') {
            var lp = stops.map(function (s, i) {
              var pct = stops.length === 1 ? 50 : Math.round((i / (stops.length - 1)) * 100);
              return 'color-mix(in srgb, ' + s.color + ' ' + st + '%, transparent) ' + pct + '%';
            });
            if (lp.length === 1) lp.push('transparent 100%');
            bgExpr = 'linear-gradient(' + ang + 'deg, ' + lp.join(', ') + ')';
          } else if (c.ambientMode === 'aurora') {
            var ar = stops.map(function (s) {
              return 'radial-gradient(ellipse 68% 44% at ' + Math.round(s.x || 50) + '% ' + Math.round(s.y || 50) + '%, color-mix(in srgb, ' + s.color + ' ' + Math.min(72, st + 8) + '%, transparent) 0%, transparent 70%)';
            });
            ar.push('linear-gradient(' + ang + 'deg, color-mix(in srgb, ' + stops[0].color + ' ' + Math.round(st * 0.35) + '%, transparent), transparent 65%)');
            bgExpr = ar.join(', ');
          } else {
            bgExpr = stops.map(function (s) {
              return 'radial-gradient(circle at ' + Math.round(s.x || 50) + '% ' + Math.round(s.y || 50) + '%, color-mix(in srgb, ' + s.color + ' ' + Math.min(76, st + 10) + '%, transparent) 0%, transparent 56%)';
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
        if (hexRe.test(c.bg || '')) {
          var lBg = lum(c.bg) > 0.36;
          var ink = lBg ? '#18181b' : '#f1f5f9';
          var mut = lBg ? '#52525b' : '#a1a1aa';
          root.style.setProperty('--bg', c.bg);
          root.style.setProperty('--sidebar', 'color-mix(in srgb, ' + c.bg + ' 92%, ' + ink + ')');
          root.style.setProperty('--ink', ink);
          root.style.setProperty('--muted', mut);
          root.style.setProperty('--line', 'color-mix(in srgb, ' + ink + ' 16%, ' + c.bg + ')');
          root.style.setProperty('--progress-track', 'color-mix(in srgb, ' + ink + ' 14%, ' + c.bg + ')');
        }
        if (hexRe.test(c.paper || '')) {
          var lP = lum(c.paper) > 0.36;
          var pInk = lP ? '#18181b' : '#f1f5f9';
          var pMut = lP ? '#52525b' : '#a1a1aa';
          root.style.setProperty('--paper', c.paper);
          root.style.setProperty('--field-bg', 'color-mix(in srgb, ' + c.paper + ' 80%, ' + (lP ? '#ffffff' : '#000000') + ')');
          if (!hexRe.test(c.bg || '')) {
            root.style.setProperty('--ink', pInk);
            root.style.setProperty('--muted', pMut);
            root.style.setProperty('--line', 'color-mix(in srgb, ' + pInk + ' 16%, ' + c.paper + ')');
            root.style.setProperty('--progress-track', 'color-mix(in srgb, ' + pInk + ' 14%, ' + c.paper + ')');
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
})();
