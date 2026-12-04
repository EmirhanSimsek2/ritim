import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// `_headers` ayrıştırıcı: yorum (#) ve boş satırları atar, yol bloklarını {yol: {başlık: değer}} yapar.
function parseHeaders(text) {
  const blocks = {}
  let current = null
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue
    if (!/^\s/.test(raw)) {
      current = raw.trim()
      blocks[current] = {}
      continue
    }
    assert.ok(current, 'başlık satırı bir yol bloğunun altında olmalı')
    const idx = raw.indexOf(':')
    assert.ok(idx > 0, `geçersiz başlık satırı: ${raw}`)
    blocks[current][raw.slice(0, idx).trim().toLowerCase()] = raw.slice(idx + 1).trim()
  }
  return blocks
}

function parseCsp(value) {
  const map = {}
  for (const part of value.split(';')) {
    const tokens = part.trim().split(/\s+/).filter(Boolean)
    if (!tokens.length) continue
    const [name, ...sources] = tokens
    assert.equal(map[name], undefined, `yinelenen yönerge: ${name}`)
    map[name] = sources
  }
  return map
}

const headers = parseHeaders(readFileSync(new URL('../public/_headers', import.meta.url), 'utf8'))
const all = headers['/*']
const csp = parseCsp(all['content-security-policy'])

test('_headers: /* bloğu ve temel güvenlik başlıkları', () => {
  assert.ok(all)
  assert.equal(all['x-content-type-options'], 'nosniff')
  assert.equal(all['x-frame-options'], 'DENY')
  assert.equal(all['referrer-policy'], 'no-referrer')
})

test('Permissions-Policy: mikrofon self, kamera/konum kapalı', () => {
  const pp = all['permissions-policy']
  assert.match(pp, /(^|,\s*)microphone=\(self\)/)
  assert.match(pp, /(^|,\s*)camera=\(\)/)
  assert.match(pp, /(^|,\s*)geolocation=\(\)/)
})

test('CSP: §5.5 hedef yönergeleri birebir', () => {
  const expected = {
    'default-src': ["'self'"],
    'script-src': ["'self'"],
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'", 'data:', 'blob:'],
    'media-src': ["'self'", 'blob:'],
    'font-src': ["'self'", 'data:'],
    'worker-src': ["'self'", 'blob:'],
    'manifest-src': ["'self'"],
    'connect-src': ["'self'", 'https://generativelanguage.googleapis.com', 'https://api.groq.com'],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'frame-ancestors': ["'none'"],
    'form-action': ["'self'"],
  }
  assert.deepEqual(csp, expected)
})

test('CSP: unsafe-eval, joker ve script-src gevşetmesi yok', () => {
  for (const [name, sources] of Object.entries(csp)) {
    assert.ok(!sources.includes("'unsafe-eval'"), `${name}: unsafe-eval yasak`)
    assert.ok(!sources.includes("'wasm-unsafe-eval'"), `${name}: wasm-unsafe-eval eklenmedi`)
    assert.ok(!sources.includes('*'), `${name}: joker (*) yasak`)
    assert.ok(!sources.some((s) => s.includes('*')), `${name}: joker kaynak yasak`)
  }
  assert.ok(!csp['script-src'].includes("'unsafe-inline'"))
  assert.ok(!csp['connect-src'].some((s) => s.startsWith('http:')), 'connect-src yalnızca https')
})
