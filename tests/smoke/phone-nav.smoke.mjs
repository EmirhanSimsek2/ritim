import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountPreview, waitFor, actUntil } from './harness.mjs';

test('/onizleme telefon menüsü: Diğer açık sekmeyi gösterir, + Kıvılcım kaydırınca çekilir', async () => {
  const session = await mountPreview('http://localhost/onizleme', '.nav-item', { width: 375 });
  try {
    const { root, win } = session;
    const more = () => root.querySelector('.mobile-more');
    assert.ok(!more().classList.contains('active'));

    more().click();
    await waitFor(() => root.querySelector('.section-menu'), 'Diğer menüsü açılmadı');
    [...root.querySelectorAll('.section-menu button')].find((b) => b.textContent.includes('Hedeflerim')).click();
    await waitFor(() => more().classList.contains('active'), 'Diğer etkin görünmüyor');
    assert.match(root.querySelector('.topbar .crumb').textContent, /Hedeflerim/);
    assert.equal(root.querySelector('.section-menu'), null, 'menü seçimden sonra kapanmalı');

    // happy-dom has no layout: give the scroller a height.
    const main = root.querySelector('.main');
    Object.defineProperty(main, 'scrollHeight', { value: 3000, configurable: true });
    Object.defineProperty(main, 'clientHeight', { value: 700, configurable: true });
    const fab = () => root.querySelector('.quick-fab-wrap');
    const scrollTo = (top) => {
      main.scrollTop = top;
      main.dispatchEvent(new win.Event('scroll'));
    };
    let top = 100;
    await actUntil(() => scrollTo((top += 50)), () => fab().classList.contains('is-hidden'), 'aşağı kaydırınca gizlenmedi');
    await actUntil(() => scrollTo((top -= 20)), () => !fab().classList.contains('is-hidden'), 'yukarı kaydırınca dönmedi');

    fab().querySelector('.quick-fab-button').click();
    await waitFor(() => root.querySelector('#quick-capture-menu'), 'Kıvılcım menüsü açılmadı');
    scrollTo(top + 300);
    await waitFor(() => root.querySelector('#quick-capture-menu'), 'menü kapandı');
    assert.ok(!fab().classList.contains('is-hidden'), 'menü açıkken gizlenmemeli');
    assert.deepEqual(session.errors, []);
  } finally {
    await session.cleanup();
  }
});
