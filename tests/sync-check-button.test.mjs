import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadComponent } from './helpers/load-tsx.mjs';
import { mountInDom } from './helpers/happy-dom-root.mjs';

const load = () => loadComponent('../src/components/SyncCheckButton.tsx', import.meta.url).default;
const flushed = (result) => ({ sent: 0, remaining: 0, stoppedBy: null, ...result });

/** Presses the button once with a fake server and queue; returns the shown answer and the calls in order. */
async function press({ loaded = true, flush = async () => flushed() } = {}) {
  const calls = [];
  const view = await mountInDom(load(), {
    reload: async (...args) => { calls.push(['reload', ...args]); return loaded; },
    engine: { flush: async (opts) => { calls.push(['flush', opts]); return flush(); } },
  });
  try {
    await view.click(view.host.querySelector('button'));
    await view.act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    assert.equal(view.host.querySelector('button').disabled, false, 'the button can be pressed again');
    return { text: view.host.querySelector('[data-testid="sync-check-result"]').textContent, calls };
  } finally {
    await view.cleanup();
  }
}

test('sync check: loads the records, then sends the queue at once, and says all is up to date', async () => {
  const { text, calls } = await press();
  assert.deepEqual(calls, [['reload', true, false, true], ['flush', { force: true }]]);
  assert.match(text, /her şey güncel/);
});

test('sync check: tells how many waiting changes were sent and how many still wait', async () => {
  assert.match((await press({ flush: async () => flushed({ sent: 2 }) })).text, /2 değişiklik gönderildi/);
  const waiting = await press({ flush: async () => flushed({ sent: 1, remaining: 3, stoppedBy: 'retry' }) });
  assert.match(waiting.text, /3 değişiklik henüz gönderilemedi/);
});

test('sync check: never claims success when the server or the queue fails', async () => {
  const offline = await press({ loaded: false });
  assert.match(offline.text, /tamamlanamadı/);
  assert.equal(offline.calls.length, 1, 'the queue is left alone without a connection');
  assert.match((await press({ flush: async () => flushed({ stoppedBy: 'retry' }) })).text, /tamamlanamadı/);
  assert.match((await press({ flush: async () => { throw new Error('db'); } })).text, /tamamlanamadı/);
});

test('sync check: the icon turns and a second press is blocked while it runs', async () => {
  let finish;
  const view = await mountInDom(load(), { reload: () => new Promise((resolve) => { finish = resolve; }) });
  try {
    const button = view.host.querySelector('button');
    assert.equal(view.host.querySelector('.spin'), null);
    await view.click(button);
    assert.ok(view.host.querySelector('.spin'));
    assert.equal(button.disabled, true);
    assert.match(button.textContent, /Kontrol ediliyor/);
    await view.act(async () => finish(true));
    assert.equal(view.host.querySelector('.spin'), null);
    assert.equal(button.disabled, false);
  } finally {
    await view.cleanup();
  }
});
