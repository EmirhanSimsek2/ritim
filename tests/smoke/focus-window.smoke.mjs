import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountPreview, waitFor } from './harness.mjs';

test('/onizleme?bolum=odak&pencere=mini is a mini player: time and session controls only', async () => {
  const session = await mountPreview(
    'http://localhost/onizleme?bolum=odak&pencere=mini',
    '[data-testid="mini-focus"] .mini-focus-card',
  );
  try {
    const { win, root } = session;
    assert.equal(win.document.title, 'Ritim Odak', 'the desktop helper finds the window by this title');
    for (const selector of ['.sidebar', '.topbar', 'footer', '.demo-banner', '.quick-fab-wrap', '.focus-card']) {
      assert.equal(root.querySelector(selector), null, `mini window must not render ${selector}`);
    }
    assert.match(win.location.search, /pencere=mini/, 'the query must survive so a reload stays compact');
    assert.equal(root.querySelector('.mini-focus-time')?.textContent, '00:00');

    root.querySelector('.mini-focus-start').click();
    await waitFor(
      () => root.querySelector('.mini-focus-card[data-status="running"]') !== null,
      'starting the timer in the mini window did not switch to the running state',
    );
    assert.ok(root.querySelector('.mini-focus-caption')?.textContent, 'running timer shows its subject');
    assert.equal(root.querySelectorAll('.mini-focus-actions button').length, 3, 'pause, finish and cancel');

    root.querySelector('.mini-focus-actions button').click();
    await waitFor(
      () => root.querySelector('.mini-focus-card[data-status="paused"]') !== null,
      'pause did not switch the mini window to the paused state',
    );

    assert.deepEqual(session.fetchCalls, [], 'preview must not make network calls');
    assert.deepEqual(session.errors, [], `console errors:\n${session.errors.join('\n')}`);
  } finally {
    await session.cleanup();
  }
});
