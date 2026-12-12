import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountPreview, waitFor } from './harness.mjs';

test('/onizleme?bolum=odak&pencere=mini shows only the Focus card and starts a timer', async () => {
  const session = await mountPreview(
    'http://localhost/onizleme?bolum=odak&pencere=mini',
    '[data-testid="mini-focus"] .focus-card',
  );
  try {
    const { win, root } = session;
    assert.equal(win.document.title, 'Ritim Odak', 'the desktop helper finds the window by this title');
    assert.equal(root.querySelector('.sidebar'), null, 'mini window must not render the sidebar');
    assert.equal(root.querySelector('.topbar'), null, 'mini window must not render the top bar');
    assert.equal(root.querySelector('footer'), null, 'mini window must not render the footer');
    assert.equal(root.querySelector('.demo-banner'), null, 'mini window must not render the preview banner');
    assert.match(win.location.search, /pencere=mini/, 'the query must survive so a reload stays compact');

    root.querySelector('.start-button').click();
    await waitFor(
      () => root.querySelector('.focus-card .timer-controls') !== null,
      'starting the timer in the mini window did not show the running controls',
    );

    assert.deepEqual(session.fetchCalls, [], 'preview must not make network calls');
    assert.deepEqual(session.errors, [], `console errors:\n${session.errors.join('\n')}`);
  } finally {
    await session.cleanup();
  }
});
