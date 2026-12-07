import test from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { Window } from 'happy-dom';
import { initialState } from '../src/lib/model.ts';
import { loadComponent } from './helpers/load-tsx.mjs';

// Ö7 (v3 incelemesi): küçük resim klavyeyle açılabilmeli; büyük görünüm Esc ile kapanmalı, odak geri dönmeli.
test('CoursePhotosSection: küçük resim düğmedir, büyük görünüm Esc ile kapanır ve odak küçük resme döner', async () => {
  const win = new Window({ url: 'http://localhost/' });
  const saved = new Map();
  const setGlobal = (key, value) => {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  };
  for (const key of ['HTMLElement', 'HTMLInputElement', 'Element', 'Node', 'Event', 'KeyboardEvent', 'MouseEvent'])
    setGlobal(key, win[key]);
  setGlobal('window', win);
  setGlobal('document', win.document);
  setGlobal('requestAnimationFrame', win.requestAnimationFrame.bind(win));
  setGlobal('cancelAnimationFrame', win.cancelAnimationFrame.bind(win));
  setGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const photo = {
    id: 'aaaaaaaa-0000-4000-8000-000000000001', courseId: 'de', termId: 'fall-2026', week: 3,
    takenDate: '2026-12-01', takenAt: 1, mime: 'image/jpeg', bytes: 8, caption: 'Laplace', createdAt: 1,
  };
  setGlobal('fetch', async (url) => {
    assert.match(String(url), /^\/api\/course-photos/);
    return new Response(JSON.stringify({ photos: [photo] }), { headers: { 'Content-Type': 'application/json' } });
  });

  const { createRoot } = await import('react-dom/client');
  const { default: CoursePhotosSection } = loadComponent('../src/components/CoursePhotosSection.tsx', import.meta.url);
  const host = win.document.createElement('div');
  win.document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await act(async () => {
      root.render(createElement(CoursePhotosSection, { state: initialState() }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    const thumb = host.querySelector('button.course-photo-thumb-button');
    assert.ok(thumb, 'küçük resim odaklanabilir bir düğme');
    assert.match(thumb.getAttribute('aria-label'), /Laplace/);

    thumb.focus();
    await act(async () => {
      thumb.click();
    });
    const dialog = host.querySelector('[role="dialog"]');
    assert.ok(dialog);
    assert.equal(dialog.getAttribute('aria-labelledby'), 'course-photo-lightbox-title');
    assert.ok(dialog.contains(win.document.activeElement), 'odak pencereye taşınır');

    await act(async () => {
      win.document.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    assert.equal(host.querySelector('[role="dialog"]'), null, 'Esc kapatır');
    assert.equal(win.document.activeElement, host.querySelector('button.course-photo-thumb-button'), 'odak küçük resme döner');
  } finally {
    await act(async () => root.unmount());
    for (const [key, desc] of saved) {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else delete globalThis[key];
    }
    await win.happyDOM.close();
  }
});
