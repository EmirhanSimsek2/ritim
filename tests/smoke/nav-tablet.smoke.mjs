import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountPreview, waitFor } from './harness.mjs';

// happy-dom has no layout: every menu item is 90 px wide, the window 768 px.
function fakeLayout(win) {
  const define = (name, read) =>
    Object.defineProperty(win.HTMLElement.prototype, name, { configurable: true, get() { return read(this); } });
  define('clientWidth', (el) => (el.classList.contains('sidebar') ? 768 : 0));
  define('offsetWidth', (el) => (el.classList.contains('nav-item') ? 90 : el.classList.contains('sync') ? 160 : 0));
}

test('/onizleme 768 px: names that do not fit are behind "Diğer"; Back returns to the page before', async () => {
  const session = await mountPreview('http://localhost/onizleme', '.nav-hidden', { width: 768, beforeMount: fakeLayout });
  try {
    const { root, win } = session;
    const item = (id) => root.querySelector(`.sidebar [data-nav="${id}"]`);
    const more = () => root.querySelector('.mobile-more');
    const shown = () => [...root.querySelectorAll('.sidebar [data-nav]:not(.nav-hidden)')].map((el) => el.dataset.nav);
    assert.deepEqual(shown(), ['today', 'planner', 'focus', 'school', 'notes']);
    assert.ok(more().classList.contains('nav-more-on'));
    assert.equal(root.querySelector('.topbar'), null, 'the buttons share the menu row');
    assert.ok(root.querySelector('.sidebar > .sync'));

    more().click();
    await waitFor(() => root.querySelector('.section-menu'), 'names list did not open');
    const names = [...root.querySelectorAll('.section-menu button')].map((el) => el.textContent.trim());
    assert.deepEqual(names, ['Haftalık bakış', 'Hedeflerim', 'Envanter', 'Projeler', 'Hesap ve ayarlar']);
    [...root.querySelectorAll('.section-menu button')].find((b) => b.textContent.includes('Hedeflerim')).click();
    await waitFor(() => item('goals').getAttribute('aria-current') === 'page', 'goals did not open');
    await waitFor(() => !item('goals').classList.contains('nav-hidden'), 'the open page must keep its name');
    assert.equal(win.location.search, '?bolum=hedefler');

    win.history.replaceState(null, '', '/onizleme');
    win.dispatchEvent(new win.Event('popstate'));
    await waitFor(() => item('today').getAttribute('aria-current') === 'page', 'Back did not open My day');
    assert.equal(win.location.search, '');
    assert.deepEqual(session.fetchCalls, []);
    assert.deepEqual(session.errors, []);
  } finally {
    await session.cleanup();
  }
});
