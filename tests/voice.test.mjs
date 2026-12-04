import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { Window } from 'happy-dom';
import ts from 'typescript';
import { noteSchema } from '../src/lib/notes.ts';
import * as voiceLib from '../src/lib/voice.ts';
import {
  MAX_VOICE_MS,
  VOICE_MIME_CANDIDATES,
  attachMediaToNote,
  buildAudioMedia,
  buildVoiceNote,
  formatDuration,
  mediaUrl,
  pickRecorderMime,
  uploadMedia,
  voiceFileName,
} from '../src/lib/voice.ts';

const require = createRequire(import.meta.url);

function loadComponent(relPath, mocks = {}) {
  const compiled = ts.transpileModule(readFileSync(new URL(relPath, import.meta.url), 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };
  const customRequire = (name) => {
    if (Object.hasOwn(mocks, name)) return mocks[name];
    if (name.endsWith('.css')) return {};
    return require(name);
  };
  new Function('require', 'module', 'exports', compiled.outputText)(
    customRequire,
    mod,
    mod.exports,
  );
  return mod.exports;
}

const audioPlayerMod = loadComponent('../src/components/AudioPlayer.tsx', {
  '../lib/voice': voiceLib,
});
const { default: VoiceCapture } = loadComponent('../src/components/VoiceCapture.tsx', {
  '../lib/voice': voiceLib,
  './AudioPlayer': audioPlayerMod,
});

test('MIME seçimi şartname sırasını izler ve desteklenmiyorsa null döner', () => {
  assert.deepEqual([...VOICE_MIME_CANDIDATES], [
    'audio/webm;codecs=opus',
    'audio/ogg;codecs=opus',
    'audio/mp4',
  ]);
  assert.equal(pickRecorderMime(() => true), 'audio/webm;codecs=opus');
  assert.equal(pickRecorderMime((m) => m !== 'audio/webm;codecs=opus'), 'audio/ogg;codecs=opus');
  assert.equal(pickRecorderMime((m) => m === 'audio/mp4'), 'audio/mp4');
  assert.equal(pickRecorderMime(() => false), null);
  assert.equal(pickRecorderMime(undefined), null);
  assert.equal(pickRecorderMime(() => { throw new Error('x'); }), null);
});

test('süre biçimi ve 15 dk sınırı', () => {
  assert.equal(MAX_VOICE_MS, 900_000);
  assert.equal(formatDuration(0), '00:00');
  assert.equal(formatDuration(65_400), '01:05');
  assert.equal(formatDuration(MAX_VOICE_MS), '15:00');
  assert.equal(formatDuration(-5), '00:00');
  assert.equal(formatDuration(Number.NaN), '00:00');
});

test('sesli not ve medya kaydı şemaya uyar; ekleme idempotenttir', () => {
  const note = buildVoiceNote({ now: Date.UTC(2026, 11, 4, 9, 5) });
  assert.equal(note.inbox, true);
  assert.match(note.title, /^Sesli not \d{2}\.\d{2}\.2026 \d{2}:\d{2}$/);
  assert.equal(noteSchema.safeParse(note).success, true);

  const media = buildAudioMedia({ mime: 'audio/webm;codecs=opus', bytes: 1234 });
  assert.match(media.id, /^[a-z0-9-]{8,64}$/);
  assert.equal(media.kind, 'audio');
  assert.match(media.name, /\.webm$/);
  assert.match(voiceFileName('audio/mp4'), /\.m4a$/);
  assert.match(voiceFileName('audio/ogg;codecs=opus'), /\.ogg$/);

  const attached = attachMediaToNote(note, media);
  assert.equal(attached.media.length, 1);
  assert.equal(attachMediaToNote(attached, media).media.length, 1);
  assert.equal(mediaUrl('abc-12345678'), '/api/media/abc-12345678');
});

test('uploadMedia doğru isteği gönderir; hata kodlarını Türkçe mesaja çevirir', async () => {
  const calls = [];
  const input = {
    id: 'aaaaaaaa-1111',
    noteId: 'note-1',
    kind: 'audio',
    name: 'ses.webm',
    mime: 'audio/webm;codecs=opus',
    blob: new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3])]),
  };
  const respond = (status) => async (url, init) => {
    calls.push({ url, init });
    return new Response(null, { status });
  };

  assert.deepEqual(await uploadMedia(input, respond(200)), { ok: true });
  assert.equal(calls[0].init.method, 'PUT');
  assert.equal(calls[0].init.headers['Content-Type'], 'audio/webm;codecs=opus');
  assert.match(calls[0].url, /^\/api\/media\/aaaaaaaa-1111\?/);
  const params = new URL(calls[0].url, 'http://x').searchParams;
  assert.equal(params.get('note'), 'note-1');
  assert.equal(params.get('kind'), 'audio');
  assert.equal(params.get('name'), 'ses.webm');

  assert.match((await uploadMedia(input, respond(413))).error, /25 MB/);
  assert.match((await uploadMedia(input, respond(503))).error, /etkin değil/);
  assert.match((await uploadMedia(input, respond(500))).error, /yüklenemedi/);
  const offline = await uploadMedia(input, async () => { throw new TypeError('fail'); });
  assert.equal(offline.ok, false);
  assert.match(offline.error, /Bağlantını/);
});

test('VoiceCapture: getUserMedia beklenirken unmount ve çift tıklamada akış sızdırmaz', async () => {
  const win = new Window({ url: 'http://localhost/' });
  const saved = new Map();
  const setGlobal = (key, value) => {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  };

  let pendingResolve;
  let getUserMediaCalls = 0;
  let recorderConstructed = 0;

  class FakeMediaRecorder {
    static isTypeSupported(mime) {
      return mime === 'audio/webm;codecs=opus';
    }
    constructor() {
      recorderConstructed++;
      this.state = 'inactive';
    }
    start() {
      this.state = 'recording';
    }
    stop() {
      this.state = 'inactive';
    }
  }

  const fakeNav = {
    mediaDevices: {
      getUserMedia() {
        getUserMediaCalls++;
        return new Promise((resolve) => {
          pendingResolve = resolve;
        });
      },
    },
  };

  setGlobal('window', win);
  setGlobal('document', win.document);
  setGlobal('HTMLElement', win.HTMLElement);
  setGlobal('Element', win.Element);
  setGlobal('Node', win.Node);
  setGlobal('Event', win.Event);
  setGlobal('CustomEvent', win.CustomEvent);
  setGlobal('MouseEvent', win.MouseEvent);
  setGlobal('requestAnimationFrame', win.requestAnimationFrame.bind(win));
  setGlobal('cancelAnimationFrame', win.cancelAnimationFrame.bind(win));
  setGlobal('navigator', fakeNav);
  setGlobal('MediaRecorder', FakeMediaRecorder);
  setGlobal('IS_REACT_ACT_ENVIRONMENT', true);

  try {
    const host = win.document.createElement('div');
    win.document.body.appendChild(host);
    const root = createRoot(host);
    const props = {
      createNote: async () => ({ ok: false, error: '' }),
      attachAudio: async () => ({ ok: false, error: '' }),
      onDone: () => {},
      onCancel: () => {},
    };

    await act(async () => {
      root.render(createElement(VoiceCapture, props));
    });

    const btn = host.querySelector('button[aria-label="Kaydı başlat"]');
    assert.ok(btn);

    // Çift tıklama: getUserMedia yalnızca bir kez çağrılır ve buton kilitlenir.
    await act(async () => {
      btn.click();
      btn.click();
    });
    assert.equal(getUserMediaCalls, 1);
    assert.equal(btn.disabled, true);

    // İzin çözülmeden unmount olursa, sonradan gelen akışın track'leri hemen durdurulur.
    await act(async () => {
      root.unmount();
    });
    let stopped = 0;
    pendingResolve({
      getTracks: () => [{ stop: () => { stopped++; } }],
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(stopped, 1);
    assert.equal(recorderConstructed, 0);
  } finally {
    for (const [key, desc] of saved.entries()) {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else delete globalThis[key];
    }
    await win.happyDOM.close();
  }
});
