import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allSourceFiles, moduleImports, srcRel } from './helpers/import-graph.mjs';
import { createNoteSaver } from '../src/notes/note-saver.ts';
import { applyNoteTemplate } from '../src/lib/note-templates.ts';
import { createEmptyNote, createMemoryNotesClient } from '../src/lib/notes-api.ts';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const docOf = (text) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

async function setup(options = {}) {
  const client = createMemoryNotesClient(() => []);
  const first = await client.save(createEmptyNote({ id: 'n1' }), 0);
  assert.ok(first.ok);
  const states = [];
  const saved = [];
  const saver = createNoteSaver({
    client,
    base: first.note,
    delayMs: 30,
    retryMs: 30,
    onSaved: (note) => saved.push(note),
    onState: (state) => states.push(state.status),
    ...options,
  });
  return { client, saver, states, saved, base: first.note };
}

test('kaydedici düzenlemeleri debounce ile tek istekte birleştirir', async () => {
  const { client, saver, saved } = await setup();
  let calls = 0;
  const original = client.save.bind(client);
  client.save = (...args) => {
    calls += 1;
    return original(...args);
  };
  saver.edit(docOf('a'), 'a');
  saver.edit(docOf('ab'), 'ab');
  await sleep(10);
  assert.equal(calls, 0, 'debounce süresi dolmadan kaydedilmemeli');
  await sleep(80);
  assert.equal(calls, 1);
  assert.equal(saved.at(-1).text, 'ab');
  assert.equal(saved.at(-1).version, 2);
});

test('flush bekleyen düzenlemeyi anında gönderir', async () => {
  const { saver, saved } = await setup({ delayMs: 10_000 });
  saver.edit(docOf('x'), 'x');
  await saver.flush();
  assert.equal(saved.length, 1);
  assert.equal(saved[0].text, 'x');
});

test('409 çakışmasında yerel taslak korunur ve otomatik kayıt durur', async () => {
  const { client, saver, states, base } = await setup();
  // Başka cihaz sürümü ilerletir.
  const other = await client.save({ ...base, text: 'sunucu', doc: docOf('sunucu') }, base.version);
  assert.ok(other.ok);

  saver.edit(docOf('benim'), 'benim');
  await saver.flush();
  assert.equal(saver.getState().status, 'conflict');
  assert.equal(saver.getState().serverNote.text, 'sunucu');
  assert.equal(saver.getDraft().text, 'benim', 'yerel taslak düşmemeli');
  assert.ok(states.includes('conflict'));

  // Çakışmadayken yeni düzenleme istek göndermez, taslağı günceller.
  saver.edit(docOf('benim 2'), 'benim 2');
  await sleep(80);
  assert.equal(saver.getState().status, 'conflict');
  assert.equal(saver.getDraft().text, 'benim 2');

  saver.resolveConflict();
  assert.equal(saver.getDraft(), null);
  assert.equal(saver.getState().status, 'idle');
});

test('ağ hatasında taslak korunur ve yeniden denenir', async () => {
  const { client, saver, saved } = await setup();
  const original = client.save.bind(client);
  let fail = true;
  client.save = async (...args) =>
    fail ? { ok: false, conflict: false, error: 'Bağlantı yok.' } : original(...args);
  saver.edit(docOf('z'), 'z');
  await saver.flush();
  assert.equal(saver.getState().status, 'error');
  assert.equal(saved.length, 0);
  fail = false;
  await sleep(120);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].text, 'z');
});

test('syncBase üst bileşenin yükselttiği sürümü benimser; bekleyen düzenlemeyi korur', async () => {
  const { saver, base } = await setup();
  assert.equal(saver.syncBase(base), false, 'aynı sürüm → değişiklik yok');
  assert.equal(saver.syncBase({ ...base, version: base.version + 1 }), true);
  saver.edit(docOf('k'), 'k');
  assert.equal(saver.syncBase({ ...base, version: base.version + 2 }), false);
  assert.equal(saver.getDraft().text, 'k');
});

test('silent modunda sökülme flush hatası sonsuz yeniden deneme başlatmaz', async () => {
  const { client, saver, states } = await setup({ delayMs: 25, retryMs: 25 });
  let calls = 0;
  client.save = async () => {
    calls += 1;
    return { ok: false, conflict: false, error: 'Sunucu hatası.' };
  };
  saver.edit(docOf('son taslak'), 'son taslak');
  const statesBeforeUnmount = states.length;
  saver.setSilent(true);
  const result = await saver.flush();
  assert.equal(result.ok, false);
  assert.equal(result.conflict, false);
  assert.equal(calls, 1);
  assert.equal(states.length, statesBeforeUnmount, 'silent modda arayüz durumu güncellenmemeli');
  await sleep(100);
  assert.equal(calls, 1, 'sökülmüş kaydedici arka planda yeniden denememeli');
});

test('uçuşta istek varken silent moduna geçilip hata alınırsa yeniden deneme kurulmaz', async () => {
  const { client, saver } = await setup({ delayMs: 25, retryMs: 25 });
  let calls = 0;
  let release;
  client.save = () => {
    calls += 1;
    return new Promise((resolve) => {
      release = () => resolve({ ok: false, conflict: false, error: 'Bağlantı koptu.' });
    });
  };
  saver.edit(docOf('uçuşta'), 'uçuşta');
  const inflightFlush = saver.flush();
  saver.setSilent(true);
  release();
  const result = await inflightFlush;
  assert.equal(result.ok, false);
  assert.equal(calls, 1);
  await sleep(100);
  assert.equal(calls, 1, 'unmount sonrası tamamlanan hata yeniden zamanlayıcı kurmamalı');
});

test('şablon öncesi flush güncel taslağı kaydeder ve sonradan şablon içeriği ezilmez', async () => {
  const { client, saver } = await setup({ delayMs: 40, retryMs: 40 });
  saver.edit(docOf('ön taslak'), 'ön taslak');
  const flushed = await saver.flush();
  assert.equal(flushed.ok, true);
  assert.equal(flushed.note.text, 'ön taslak');
  assert.equal(flushed.note.version, 2);

  const templated = applyNoteTemplate(flushed.note, 'project-idea');
  const savedTemplate = await client.save(templated, flushed.note.version);
  assert.equal(savedTemplate.ok, true);
  assert.equal(saver.syncBase(savedTemplate.note), true, 'bekleyen taslak olmadığı için editör yenilenebilmeli');

  await sleep(100);
  const listed = await client.list();
  assert.equal(listed.length, 1);
  assert.equal(listed[0].version, 3);
  assert.ok(listed[0].text.includes('ön taslak'));
  assert.ok(listed[0].text.includes('Amaç'));
  assert.equal(listed[0].bom.length, 5);
});

test('discard bekleyen taslağı temizler; sökülme flush çağrısı silinen not için PUT atmaz', async () => {
  const { client, saver } = await setup({ delayMs: 30, retryMs: 30 });
  let calls = 0;
  const original = client.save.bind(client);
  client.save = (...args) => {
    calls += 1;
    return original(...args);
  };

  saver.edit(docOf('silinecek'), 'silinecek');
  saver.discard();
  assert.equal(saver.hasPending(), false);
  assert.equal(saver.getDraft(), null);

  saver.setSilent(true);
  const result = await saver.flush();
  assert.equal(result.ok, false);
  await sleep(100);
  assert.equal(calls, 0, 'silinen not için sunucuya PUT gönderilmemeli');
});

test('pause silme sırasında debounce zamanlayıcısını durdurur; resume başarısızlıkta geri kurar', async () => {
  const { client, saver, saved } = await setup({ delayMs: 30, retryMs: 30 });
  let calls = 0;
  const original = client.save.bind(client);
  client.save = (...args) => {
    calls += 1;
    return original(...args);
  };

  saver.edit(docOf('korunan'), 'korunan');
  saver.pause();
  await sleep(80);
  assert.equal(calls, 0, 'pause süresince debounce ateşlememeli');
  assert.equal(saver.getDraft().text, 'korunan');

  saver.resume();
  await sleep(80);
  assert.equal(calls, 1);
  assert.equal(saved.at(-1).text, 'korunan');
});

test('§9.1 başlık ve gövde düzenlemesi aynı debounce penceresinde tek PUT ile birleşir', async () => {
  const { client, saver, saved } = await setup({ delayMs: 35, retryMs: 35 });
  let calls = 0;
  const original = client.save.bind(client);
  client.save = (...args) => {
    calls += 1;
    return original(...args);
  };

  saver.editTitle('ESP32 Güç Ölçümü');
  saver.edit(docOf('INA219 kalibrasyon notu'), 'INA219 kalibrasyon notu');
  await sleep(10);
  assert.equal(calls, 0, 'debounce dolmadan istek atılmamalı');
  await sleep(90);

  assert.equal(calls, 1, 'başlık ve gövde tek PUT isteğinde birleşmeli (ayrı PUT yarışı yok)');
  assert.equal(saved.length, 1);
  assert.equal(saved[0].title, 'ESP32 Güç Ölçümü');
  assert.equal(saved[0].text, 'INA219 kalibrasyon notu');
  assert.equal(saved[0].version, 2);
});

test('§9.1 editTitle satır sonlarını boşluğa çevirir, 200 karakterle sınırlar ve değişmeyen başlıkta PUT atmaz', async () => {
  const { client, saver, saved } = await setup({ delayMs: 25, retryMs: 25 });
  let calls = 0;
  const original = client.save.bind(client);
  client.save = (...args) => {
    calls += 1;
    return original(...args);
  };

  saver.editTitle('');
  await sleep(60);
  assert.equal(calls, 0, 'başlık değişmediyse istek gönderilmemeli');

  const raw = `Birinci\nİkinci\r\n${'a'.repeat(250)}`;
  saver.editTitle(raw);
  await saver.flush();
  assert.equal(calls, 1);
  assert.equal(saved[0].title.includes('\n'), false);
  assert.equal(saved[0].title.includes('\r'), false);
  assert.ok(saved[0].title.startsWith('Birinci İkinci '));
  assert.equal(saved[0].title.length, 200);
});

test('§9.1 başlık uçuşta iken gövde düzenlenirse sürüm kilidi sıralı ilerler ve 409 oluşmaz', async () => {
  const { client, saver, saved } = await setup({ delayMs: 25, retryMs: 25 });
  const original = client.save.bind(client);
  let releaseFirst;
  let calls = 0;
  client.save = (note, baseVersion, scene) => {
    calls += 1;
    if (calls === 1) {
      return new Promise((resolve) => {
        releaseFirst = () => resolve(original(note, baseVersion, scene));
      });
    }
    return original(note, baseVersion, scene);
  };

  saver.editTitle('İlk başlık');
  const firstFlush = saver.flush();
  // İlk istek henüz sunucudan dönmeden gövde düzenlenir.
  saver.edit(docOf('Uçuşta gövde'), 'Uçuşta gövde');
  releaseFirst();
  const result = await firstFlush;

  assert.equal(result.ok, true);
  assert.equal(calls, 2, 'ikinci değişiklik yeni taban sürümle sıralı yazılmalı');
  assert.equal(saver.getState().status, 'saved');
  assert.equal(saved.at(-1).version, 3);
  assert.equal(saved.at(-1).title, 'İlk başlık');
  assert.equal(saved.at(-1).text, 'Uçuşta gövde');
});

test('§9.1 409 çakışmasında yerel başlık ve gövde taslağı birlikte korunur', async () => {
  const { client, saver, base } = await setup({ delayMs: 25, retryMs: 25 });
  const other = await client.save({ ...base, title: 'Sunucu başlığı' }, base.version);
  assert.ok(other.ok);

  saver.editTitle('Yerel başlık');
  saver.edit(docOf('Yerel gövde'), 'Yerel gövde');
  const result = await saver.flush();

  assert.equal(result.ok, false);
  assert.equal(result.conflict, true);
  assert.equal(result.serverNote.title, 'Sunucu başlığı');
  assert.deepEqual(saver.getDraft(), {
    title: 'Yerel başlık',
    doc: docOf('Yerel gövde'),
    text: 'Yerel gövde',
  });
});

test('§4.4 lowlight common (37 dil) hiçbir modülde yüklenmez; yalnızca desteklenen 6 highlight.js dili içe aktarılır', () => {
  const lowlightCommon = [];
  const languages = new Set();
  for (const file of allSourceFiles()) {
    for (const { specifier, names } of moduleImports(file).packages) {
      if (specifier === 'lowlight' && names.includes('common')) lowlightCommon.push(srcRel(file));
      if (specifier === 'lowlight/lib/common' || specifier === 'lowlight/lib/all') lowlightCommon.push(srcRel(file));
      const lang = specifier.match(/^highlight\.js\/lib\/languages\/([\w-]+)$/)?.[1];
      if (lang) languages.add(lang);
      if (specifier === 'highlight.js' || specifier === 'highlight.js/lib/common') lowlightCommon.push(srcRel(file));
    }
  }
  assert.deepEqual(lowlightCommon, [], 'lowlight common / tüm highlight.js paketi yüklenmemeli');
  assert.deepEqual([...languages].sort(), ['arduino', 'bash', 'c', 'cpp', 'matlab', 'python']);
});

// (faz2-review.test.mjs'ten taşındı) pause() ile duraklatılan kaydedici.
async function setupCounting() {
  const ctx = await setup();
  let calls = 0;
  const original = ctx.client.save.bind(ctx.client);
  ctx.client.save = (...args) => {
    calls += 1;
    return original(...args);
  };
  return { saver: ctx.saver, calls: () => calls };
}

test('pause() kalıcıdır: duraklatılmışken yazılan metin zamanlayıcı kurmaz', async () => {
  const { saver, calls } = await setupCounting();
  saver.pause();
  saver.edit(docOf('eski'), 'eski');
  await sleep(80);
  assert.equal(calls(), 0, 'duraklatılmışken otomatik kayıt olmamalı');
  assert.equal(saver.hasPending(), true, 'taslak korunur');
  saver.resume();
  await sleep(80);
  assert.equal(calls(), 1, 'resume sonrası bekleyen taslak kaydedilir');
});

test('pause() sonrası discard: silinen notta taslak asla gönderilmez', async () => {
  const { saver, calls } = await setupCounting();
  saver.pause();
  saver.edit(docOf('yazıldı'), 'yazıldı');
  saver.discard();
  saver.resume();
  await sleep(80);
  assert.equal(calls(), 0);
});
