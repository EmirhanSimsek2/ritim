import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actUntil, mountPreview, waitFor } from './harness.mjs';

test('/onizleme 1280 px: "Okul" reopens the last school page, address follows, search opens the palette', async () => {
  const session = await mountPreview('http://localhost/onizleme?duzenle=0', '.nav-item', { width: 1280 });
  try {
    const { root, win } = session;
    const $ = (selector) => root.querySelector(selector);
    const school = () => $('.sidebar [data-nav="school"]');
    const hub = () => [...root.querySelectorAll('[data-testid="school-hub-nav"] button')];
    const current = () => hub().filter((b) => b.getAttribute('aria-current') === 'page').map((b) => b.textContent.trim());

    school().click();
    await waitFor(() => hub().length === 4, 'school hub row missing');
    assert.deepEqual(current(), ['Dersler & takvim']);
    hub().find((b) => b.textContent.includes('İzlence')).click();
    await waitFor(() => current().join() === 'İzlence', 'syllabus did not open');
    await waitFor(() => win.location.search === '?duzenle=0&bolum=izlence', 'address not updated');
    assert.equal(school().getAttribute('aria-current'), 'page');

    $('.nav-item[aria-label="Günüm"]').click();
    await waitFor(() => win.location.search === '?duzenle=0', 'My day has no parameter');
    school().click();
    await waitFor(() => current().join() === 'İzlence', '"Okul" must reopen the last page');

    $('.sidebar .sync button[aria-keyshortcuts]').click();
    await waitFor(() => $('[data-testid="command-palette"]'), 'search button did not open the palette');
    $('[data-command-id="action-focus-start"]').click();
    await waitFor(() => $('.focus-card'), 'Focus did not open');
    assert.equal(win.location.search, '?duzenle=0&bolum=odak');

    $('.sidebar .sync button[aria-keyshortcuts]').click();
    await waitFor(() => $('[data-command-id="action-entry-add"]'), 'palette did not reopen');
    $('[data-command-id="action-entry-add"]').click();
    await waitFor(() => $('#tracker-modal input[name="topic"]'), 'entry form did not open');
    const topic = $('#tracker-modal input[name="topic"]');
    const escape = () => win.document.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    // Typing goes on until the dialog's effects run.
    const typeThenEscape = () => {
      topic.value += 'Fourier ';
      escape();
    };
    await actUntil(typeThenEscape, () => $('.discard-question'), 'a changed form must ask first');
    $('.discard-question .secondary').click();
    await waitFor(() => $('#tracker-modal') === null, 'form did not close');

    $('.sidebar .sync button[aria-keyshortcuts]').click();
    await waitFor(() => $('[data-command-id="action-entry-add"]'), 'palette did not reopen');
    $('[data-command-id="action-entry-add"]').click();
    await waitFor(() => $('#tracker-modal'), 'entry form did not open');
    await actUntil(escape, () => $('#tracker-modal') === null, 'an unchanged form closes at once');
    assert.equal($('footer').textContent.trim().startsWith('Ritim v'), true);
    assert.deepEqual(session.fetchCalls, []);
    assert.deepEqual(session.errors, []);
  } finally {
    await session.cleanup();
  }
});
