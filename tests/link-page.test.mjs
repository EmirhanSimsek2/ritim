import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import worker from '../worker/index.ts';
import { allowedLinkTarget, linkPageRequest, LINK_PAGE_MAX_BYTES, stripPage } from '../worker/link-page.ts';
import { decodeHtml, extractPageText, fetchLinkPage, hasUsefulText } from '../src/lib/link-page.ts';
import { recognizeFromLink } from '../src/lib/inventory-ai.ts';

const OWN = 'https://ritim.example.workers.dev';
const post = (url, origin = OWN) =>
  new Request(`${OWN}/api/link-page`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ url }),
  });
const html = (body, headers = {}) =>
  new Response(body, { status: 200, headers: { 'content-type': 'text/html; charset=UTF-8', ...headers } });

// direnc.net ürün sayfasının sadeleştirilmiş biçimi: dev menü, h1, <br> ile ayrılmış paket içeriği, JSON-LD, betikler.
const KIT_PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Arduino Mega Seti | Mağaza</title>
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization","name":"Mağaza"},
{"@type":"Product","name":"Arduino Mega Süper Başlangıç Seti","description":"Arduino Mega Süper Başlangıç Seti Paket İçeriği Arduino Mega 2560 R3 Breadboard"}]}</script>
<style>.x{color:red}</style></head><body>
<header><a>Sepetim</a></header>
<div class="mega-menu"><a>Raspberry Pi</a><a>Lehim Havyası</a><a>Osiloskop</a></div>
<nav><a>Kampanyalar</a></nav>
<main><h1>Arduino Mega Süper Başlangıç Seti</h1><div class="price">1.299,00 TL</div>
<button>Sepete ekle</button>
<div data-qa="product-detail-content"><p>Arduino Mega Süper Başlangıç Seti Paket İçeriği</p>
<p>Arduino Mega 2560 R3<br>Breadboard<br>5 Adet Sarı,Kırmızı ve Yeşil 5mm led<br>10 Adet 220R,1K ve 10K Direnç<br>74HC595N&nbsp;<br>ULN2003 Step Motor Kontrolcüsü</p>
<table><tr><td>Barkod</td><td>DSTK0835</td></tr></table></div>
<script>window.track('x')</script></main>
<footer>Tüm hakları saklıdır</footer>
<form><input name="email"></form></body></html>`;

function withDom(fn) {
  const win = new Window({ url: 'http://localhost/' });
  const prev = globalThis.DOMParser;
  globalThis.DOMParser = win.DOMParser;
  const restore = () => {
    globalThis.DOMParser = prev;
    win.close();
  };
  let result;
  try {
    result = fn();
  } catch (error) {
    restore();
    throw error;
  }
  // Async akışta DOMParser söz bitene kadar kalır.
  if (result && typeof result.then === 'function') return result.finally(restore);
  restore();
  return result;
}

test('allowedLinkTarget: yalnızca herkese açık http(s) alan adları; IP, port, localhost, iç alan ve kendi adresimiz yasak', () => {
  const own = 'ritim.example.workers.dev';
  assert.equal(allowedLinkTarget('https://www.direnc.net/arduino-mega-super-baslangic-seti', own), 'https://www.direnc.net/arduino-mega-super-baslangic-seti');
  assert.equal(allowedLinkTarget('http://shop.example.com/a?b=1', own), 'http://shop.example.com/a?b=1');
  for (const bad of [
    'ftp://example.com/x', 'file:///etc/passwd', 'javascript:alert(1)', 'https://127.0.0.1/', 'http://169.254.169.254/latest',
    'http://[::1]/', 'http://0x7f000001/', 'http://localhost/', 'http://router.local/', 'http://db.internal/',
    'https://example.com:8443/', 'https://user:pw@example.com/', 'https://intranet/', `https://${own}/api/state`, 'nonsense',
  ]) assert.equal(allowedLinkTarget(bad, own), null, bad);
});

test('linkPageRequest: HTML ham bayt olarak, indirilecek dosya gibi döner (nosniff + sandbox); karakter kümesi ve son adres başlıkta', async () => {
  const calls = [];
  const response = await linkPageRequest(post('https://www.direnc.net/kit'), async (url, init) => {
    calls.push({ url, init });
    return html(KIT_PAGE, { 'content-type': 'text/html; charset=windows-1254' });
  });
  assert.ok(response instanceof Response);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'text/plain');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.match(response.headers.get('content-security-policy'), /sandbox/);
  assert.equal(response.headers.get('x-link-charset'), 'windows-1254');
  assert.equal(response.headers.get('x-link-url'), 'https://www.direnc.net/kit');
  assert.equal(await response.text(), KIT_PAGE);
  assert.equal(calls[0].init.redirect, 'manual');
  assert.match(calls[0].init.headers['User-Agent'], /PID-Envanter/);
});

test('linkPageRequest: yönlendirme her adımda denetlenir; iç adrese yönlendirme, HTML olmayan yanıt ve site hatası reddedilir', async () => {
  const hops = [];
  const ok = await linkPageRequest(post('https://kisa.example.com/x'), async (url) => {
    hops.push(url);
    return hops.length === 1 ? new Response(null, { status: 301, headers: { location: '/urun/1' } }) : html('<h1>Ürün</h1>');
  });
  assert.equal(ok.status, 200);
  assert.deepEqual(hops, ['https://kisa.example.com/x', 'https://kisa.example.com/urun/1']);

  const blocked = await linkPageRequest(post('https://kisa.example.com/x'), async () =>
    new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data' } }),
  );
  assert.deepEqual([blocked.status, blocked.code], [502, 'redirect_blocked']);

  let loops = 0;
  const loop = await linkPageRequest(post('https://a.example.com/'), async () => {
    loops++;
    return new Response(null, { status: 302, headers: { location: `/n${loops}` } });
  });
  assert.equal(loop.code, 'redirect_blocked');
  assert.equal(loops, 5, 'en çok 4 yönlendirme izlenir');

  const pdf = await linkPageRequest(post('https://a.example.com/f.pdf'), async () =>
    new Response('%PDF', { headers: { 'content-type': 'application/pdf' } }),
  );
  assert.deepEqual([pdf.status, pdf.code], [415, 'not_html']);

  const denied = await linkPageRequest(post('https://a.example.com/'), async () => new Response('no', { status: 403 }));
  assert.deepEqual([denied.status, denied.code, denied.error], [502, 'upstream_status', 'Site sayfayı vermedi (HTTP 403).']);

  const down = await linkPageRequest(post('https://a.example.com/'), async () => { throw new TypeError('dns'); });
  assert.equal(down.code, 'fetch_failed');
  const slow = await linkPageRequest(post('https://a.example.com/'), async () => { throw new DOMException('t', 'TimeoutError'); });
  assert.deepEqual([slow.status, slow.code], [504, 'timeout']);

  let fetched = false;
  const internal = await linkPageRequest(post('http://localhost:8787/'), async () => { fetched = true; return html(''); });
  assert.deepEqual([internal.status, internal.code, fetched], [400, 'invalid_url', false]);
  const get = await linkPageRequest(new Request(`${OWN}/api/link-page?url=https://a.example.com`));
  assert.equal(get.status, 405);
});

test('stripPage: HTMLRewriter olmayan ortamda (Node) yanıt olduğu gibi geçer', async () => {
  const original = html('<h1>Ürün</h1><script>x()</script>');
  assert.equal(stripPage(original), original);
});

test('linkPageRequest: büyük sayfanın yalnızca ilk 3 MB\'ı okunur', async () => {
  const big = new Uint8Array(LINK_PAGE_MAX_BYTES + 500_000).fill(65);
  const response = await linkPageRequest(post('https://a.example.com/'), async () => html(big));
  assert.equal((await response.arrayBuffer()).byteLength, LINK_PAGE_MAX_BYTES);
});

test('Worker: /api/link-page oturum ister ve başka kökenden gelen isteği reddeder', async () => {
  const env = { DB: null, ASSETS: { fetch: () => new Response('') }, LOGIN_KEY_HASH: '' };
  const anon = await worker.fetch(post('https://www.direnc.net/kit'), env);
  assert.equal(anon.status, 401);
  const foreign = await worker.fetch(post('https://www.direnc.net/kit', 'https://evil.example'), env);
  assert.equal(foreign.status, 403);
});

test('extractPageText: menü/alt bilgi/betik atılır, metin ürün adından (h1) başlar, paket içeriği satır satır kalır', () => {
  const text = withDom(() => extractPageText(KIT_PAGE, 'https://www.direnc.net/kit'));
  assert.match(text, /^Sayfa: Arduino Mega Süper Başlangıç Seti\nAdres: https:\/\/www\.direnc\.net\/kit\n---\nArduino Mega Süper Başlangıç Seti\n/);
  for (const line of ['Arduino Mega 2560 R3', 'Breadboard', '5 Adet Sarı,Kırmızı ve Yeşil 5mm led', '10 Adet 220R,1K ve 10K Direnç', '74HC595N', 'ULN2003 Step Motor Kontrolcüsü'])
    assert.match(text, new RegExp(`\\n${line}\\n`), line);
  assert.match(text, /Barkod DSTK0835/);
  for (const noise of ['Raspberry Pi', 'Sepetim', 'Kampanyalar', 'Sepete ekle', 'track', 'color:red', 'Tüm hakları'])
    assert.ok(!text.includes(noise), noise);
  assert.ok(!text.includes('Açıklama:'), 'açıklama sayfa metninde zaten var, tekrarlanmaz');
  assert.equal(hasUsefulText(text), true);
});

test('extractPageText: içerik betikle yükleniyorsa JSON-LD açıklaması kullanılır; boş sayfa işe yaramaz sayılır', () => {
  const spa = `<html><head><script type="application/ld+json">[{"@type":["Product"],"name":"ESP32 Kit","description":"Kit içeriği: ESP32 DevKit, 10 adet LED, 1 adet DHT22 sensör ve jumper kablolar"}]</script></head><body><div id="root"></div></body></html>`;
  const text = withDom(() => extractPageText(spa));
  assert.match(text, /^Sayfa: ESP32 Kit\nAçıklama: Kit içeriği: ESP32 DevKit/);
  assert.equal(hasUsefulText(text), true);
  const empty = withDom(() => extractPageText('<html><head><title>Bekleyin</title></head><body><div id="root"></div></body></html>'));
  assert.equal(hasUsefulText(empty), false);
});

test('decodeHtml: başlıktaki, yoksa <meta> içindeki karakter kümesiyle çözer (Türkçe eski kodlama)', () => {
  const latin5 = new Uint8Array([...Buffer.from('<meta charset="iso-8859-9"><p>D'), 0xfd, 0x72, 0x65, 0x6e, 0xe7]);
  assert.equal(decodeHtml(latin5.buffer).slice(-6), 'Dırenç');
  assert.equal(decodeHtml(new TextEncoder().encode('<p>Kondansatör</p>').buffer, 'utf-8'), '<p>Kondansatör</p>');
  assert.equal(decodeHtml(new TextEncoder().encode('Sensör').buffer, 'bilinmeyen-kume'), 'Sensör');
});

test('fetchLinkPage: aynı kökene POST eder, hata gövdesindeki Türkçe mesajı ve kodu aktarır', async () => {
  const calls = [];
  const ok = await fetchLinkPage('https://a.example.com/x', async (url, init) => {
    calls.push({ url, init });
    return new Response(new TextEncoder().encode('<h1>Ürün</h1>'), { headers: { 'x-link-charset': 'utf-8', 'x-link-url': 'https://a.example.com/y' } });
  });
  assert.deepEqual(ok, { ok: true, html: '<h1>Ürün</h1>', url: 'https://a.example.com/y' });
  assert.equal(calls[0].url, '/api/link-page');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(JSON.parse(calls[0].init.body).url, 'https://a.example.com/x');

  const failed = await fetchLinkPage('https://a.example.com/x', async () =>
    Response.json({ code: 'upstream_status', error: 'Site sayfayı vermedi (HTTP 403).' }, { status: 502 }),
  );
  assert.deepEqual(failed, { ok: false, code: 'upstream_status', error: 'Site sayfayı vermedi (HTTP 403).' });
  const offline = await fetchLinkPage('x', async () => { throw new TypeError('offline'); });
  assert.equal(offline.code, 'network');
});

const groqReply = (content) => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
const geminiReply = (text, extra = {}) =>
  new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, ...extra }] }), { status: 200 });

test('recognizeFromLink: sayfa metni AI\'ya gider (Groq da çalışır), kit istemi ve adres istemde', async () => {
  const sent = [];
  const rows = await withDom(() =>
    recognizeFromLink(
      'www.direnc.net/kit',
      { provider: 'groq', key: 'gsk_x' },
      async (url, init) => {
        sent.push({ url, body: JSON.parse(init.body) });
        return groqReply('{"items":[{"name":"74HC595N","category":"Entegre","quantity":1},{"name":"LED","spec":"5 mm sarı","category":"LED","quantity":5}]}');
      },
      async (url) => ({ ok: true, html: KIT_PAGE, url }),
    ),
  );
  assert.deepEqual(rows.map((r) => [r.name, r.category, r.quantity]), [['74HC595N', 'Entegre', 1], ['LED', 'LED', 5]]);
  assert.equal(sent.length, 1);
  const prompt = sent[0].body.messages[0].content;
  assert.match(prompt, /şu ürün sayfasından alındı: https:\/\/www\.direnc\.net\/kit/);
  assert.match(prompt, /paket içeriğindeki parçaları ayrı ayrı/);
  assert.match(prompt, /10 Adet 220R,1K ve 10K Direnç/);
  assert.ok(!prompt.includes('Raspberry Pi'));
});

test('recognizeFromLink: sayfa alınamazsa Gemini kendi aracıyla dener; o da olmazsa sitenin nedeni gösterilir; Groq\'ta doğrudan hata', async () => {
  const pageDenied = async () => ({ ok: false, code: 'upstream_status', error: 'Site sayfayı vermedi (HTTP 403).' });
  const gemini = { provider: 'gemini', key: 'k' };
  const bodies = [];
  const rows = await recognizeFromLink('https://a.example.com/x', gemini, async (url, init) => {
    bodies.push(JSON.parse(init.body));
    return geminiReply('{"items":[{"name":"Breadboard","quantity":1}]}');
  }, pageDenied);
  assert.equal(rows[0].name, 'Breadboard');
  assert.deepEqual(bodies[0].tools, [{ url_context: {} }]);

  await assert.rejects(
    recognizeFromLink('https://a.example.com/x', gemini, async () =>
      geminiReply('{"items":[]}', { url_context_metadata: { url_metadata: [{ url_retrieval_status: 'URL_RETRIEVAL_STATUS_ERROR' }] } }),
    pageDenied),
    { message: 'Site sayfayı vermedi (HTTP 403). Ekran görüntüsü veya PDF dene.' },
  );
  let called = false;
  await assert.rejects(
    recognizeFromLink('https://a.example.com/x', { provider: 'groq', key: 'g' }, async () => { called = true; return groqReply('{}'); }, pageDenied),
    { message: 'Site sayfayı vermedi (HTTP 403). Ekran görüntüsü dene.' },
  );
  assert.equal(called, false);
  await assert.rejects(recognizeFromLink('ftp://x', gemini, async () => geminiReply('{}'), pageDenied), { code: 'unsupported' });
});

test('allowedLinkTarget ve linkPageRequest: ek SSRF alan adları, boş/sahte Content-Type ve okuma zaman aşımı reddedilir', async () => {
  const own = 'ritim.example.workers.dev.';
  for (const bad of [
    'https://127.0.0.1.nip.io/',
    'https://10.0.0.1.sslip.io/',
    'https://localtest.me/',
    'https://sub.lvh.me/',
    'https://printer.home.arpa/',
    'https://host.localdomain/',
    'https://metadata.goog/',
    'https://a..b.com/',
    'https://ritim.example.workers.dev./',
  ]) {
    assert.equal(allowedLinkTarget(bad, own), null, bad);
  }

  // Content-Type başlığı yoksa veya parametre içinde text/html gizlenmişse 415 not_html dönmeli.
  const noType = await linkPageRequest(post('https://a.example.com/no-ct'), async () => new Response('<h1>x</h1>'));
  assert.deepEqual([noType.status, noType.code], [415, 'not_html']);

  const spoofed = await linkPageRequest(post('https://a.example.com/spoof'), async () =>
    new Response('binary', { headers: { 'content-type': 'application/octet-stream; x=text/html' } }),
  );
  assert.deepEqual([spoofed.status, spoofed.code], [415, 'not_html']);

  // Gövde okuma sırasında zaman aşımı 504 timeout dönmeli.
  const bodyTimeout = await linkPageRequest(post('https://a.example.com/slow-body'), async () =>
    new Response(
      new ReadableStream({
        pull() {
          throw new DOMException('timed out', 'TimeoutError');
        },
      }),
      { status: 200, headers: { 'content-type': 'text/html' } },
    ),
  );
  assert.deepEqual([bodyTimeout.status, bodyTimeout.code], [504, 'timeout']);
});
