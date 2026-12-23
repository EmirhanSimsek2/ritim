import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { demoState } from '../src/lib/demo.ts';
import { mountInDom } from './helpers/happy-dom-root.mjs';
import { loadComponent } from './helpers/load-tsx.mjs';

const noop = () => {};
const load = (phone) =>
  loadComponent('../src/components/SettingsView.tsx', import.meta.url, {
    '../lib/device': { usePhoneViewport: () => phone },
  }).default;

const engine = (failures = [], conflicts = []) => ({
  failures: async () => failures,
  noteConflicts: async () => conflicts,
  retryFailed: noop, discardFailed: noop, resolveConflict: noop, flush: noop,
  subscribe: () => noop,
});
const props = {
  state: demoState(), revision: 1, demo: false, saving: false, syncError: '', syncLabel: 'Kaydedildi',
  exportData: noop, logout: noop, onEditActivities: noop, reload: async () => true,
  onToggleShowHabits: noop, onToggleShowLowStock: noop, onToggleShowNotifications: noop,
  onPushAppearance: noop, hasAppearanceBackup: true, onRestoreAppearance: noop,
  sync: engine(), backup: { lastAt: null, stale: true },
};

/** Mounts Settings with a fake server; `calls` lists every request. */
async function mountSettings(phone, extra = {}) {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const view = await mountInDom(load(phone), { ...props, ...extra });
  const cleanup = view.cleanup;
  const settle = () => view.act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  await settle();
  return {
    ...view,
    calls,
    settle,
    group: (id) => view.host.querySelector(`[data-settings-group="${id}"]`),
    toggle: (id) => view.host.querySelector(`[data-settings-group="${id}"] .settings-group-toggle`),
    body: (id) => view.host.querySelector(`[data-settings-group="${id}"] > .settings-group-body`),
    async open(id) {
      await view.click(this.toggle(id));
      await settle();
    },
    async cleanup() {
      await cleanup();
      globalThis.fetch = originalFetch;
    },
  };
}

/** Every control in the page by its visible or accessible name, without the group buttons. */
const controls = (host) =>
  [...host.querySelectorAll('button, a, input, select, textarea')]
    .filter((el) => !el.classList.contains('settings-group-toggle'))
    .map((el) => {
      const name = el.getAttribute('aria-label') || el.closest('label')?.textContent || el.textContent || el.getAttribute('type');
      return `${el.tagName} ${name.trim()}`;
    })
    .sort();
const GROUPS = ['appearance', 'studio', 'notifications', 'connections', 'data'];

test('wide screens: sync card first, then the same four groups with only Appearance open', async () => {
  const html = renderToStaticMarkup(
    createElement(loadComponent('../src/components/SettingsView.tsx', import.meta.url).default, props),
  );
  assert.match(html, /^<div class="settings-grid settings-wide"><section class="card">/);
  assert.doesNotMatch(html, /settings-phone/);
  const view = await mountSettings(false);
  try {
    const { host } = view;
    const first = host.querySelector('.settings-wide').firstElementChild;
    assert.ok(first.querySelector('.settings-sync'), 'the sync card is first');
    assert.equal(first.closest('.settings-group'), null);
    const open = Object.fromEntries(GROUPS.map((id) => [id, view.toggle(id).getAttribute('aria-expanded')]));
    assert.deepEqual(open, { appearance: 'true', studio: 'false', notifications: 'false', connections: 'false', data: 'false' });
    assert.equal(view.body('appearance').hidden, false);
    assert.equal(host.querySelector('[data-testid="theme-studio"]'), null, 'Theme Studio stays closed');
    for (const id of ['notifications', 'connections', 'data']) assert.equal(view.body(id).childElementCount, 0);
    assert.deepEqual(view.calls, [], 'closed groups do not fetch');
  } finally {
    await view.cleanup();
  }
});

test('a link can ask for one group; the request is used once and phones ignore it', async () => {
  const target = await import('../src/lib/settings-target.ts');
  const mountWith = async (phone) => {
    const View = loadComponent('../src/components/SettingsView.tsx', import.meta.url, {
      '../lib/device': { usePhoneViewport: () => phone },
      '../lib/settings-target': target,
    }).default;
    const view = await mountInDom(View, { ...props, demo: true, sync: undefined });
    const open = [...view.host.querySelectorAll('.settings-group-toggle[aria-expanded="true"]')].map(
      (b) => b.closest('[data-settings-group]').dataset.settingsGroup,
    );
    await view.cleanup();
    return open;
  };
  target.requestSettingsGroup('connections');
  assert.deepEqual(await mountWith(false), ['connections']);
  assert.equal(target.peekSettingsGroup(), null);
  assert.deepEqual(await mountWith(false), ['appearance']);
  target.requestSettingsGroup('connections');
  assert.deepEqual(await mountWith(true), []);
});

test('phones start with the sync card and four closed, empty groups', async () => {
  const html = renderToStaticMarkup(createElement(load(true), props));
  assert.equal(html.match(/<section/g).length, 1, 'only the sync card is mounted');
  const view = await mountSettings(true);
  try {
    const { host } = view;
    const toggles = [...host.querySelectorAll('.settings-group-toggle')];
    assert.deepEqual(toggles.map((b) => b.querySelector('strong').textContent), ['Görünüm', 'Bildirimler', 'Bağlantılar', 'Veri ve hesap']);
    for (const button of toggles) {
      assert.equal(button.getAttribute('aria-expanded'), 'false');
      assert.ok(button.querySelector('small').textContent.length > 10, 'one line says what is inside');
      const body = host.querySelector(`[id="${button.getAttribute('aria-controls')}"]`);
      assert.equal(body.hidden, true);
      assert.equal(body.childElementCount, 0);
    }
    assert.deepEqual(view.calls, [], 'closed groups do not fetch');
    await view.open('appearance');
    assert.deepEqual(view.calls, []);
    assert.equal(view.toggle('appearance').getAttribute('aria-expanded'), 'true');
    assert.equal(view.toggle('studio').getAttribute('aria-expanded'), 'false', 'Theme Studio stays collapsed inside');
    assert.equal(host.querySelector('[data-testid="theme-studio"]'), null);
    await view.open('notifications');
    assert.deepEqual(view.calls, ['/api/push/config']);
  } finally {
    await view.cleanup();
  }
});

test('every card and control is on the phone exactly once, like on the desktop', async () => {
  for (const demo of [false, true]) {
    const extra = demo ? { demo, sync: undefined, backup: undefined, onPushAppearance: undefined } : {};
    const desktop = await mountSettings(false, extra);
    let expected;
    try {
      for (const id of GROUPS.filter((g) => g !== 'appearance')) await desktop.open(id);
      expected = { cards: desktop.host.querySelectorAll('section.card').length, controls: controls(desktop.host) };
      assert.equal(expected.cards, demo ? 12 : 13);
    } finally {
      await desktop.cleanup();
    }
    const phone = await mountSettings(true, extra);
    try {
      for (const id of GROUPS) await phone.open(id);
      assert.equal(phone.host.querySelectorAll('section.card').length, expected.cards);
      assert.deepEqual(controls(phone.host), expected.controls);
    } finally {
      await phone.cleanup();
    }
  }
});

test('sync errors, failed records and offline state are visible while every group is closed', async () => {
  const failure = { seq: 1, kind: 'note-put', label: 'Kayıp not', error: 'Not kaydedilemedi.', discardable: false };
  const conflict = { seq: 2, kind: 'note-put', localTitle: 'Yerel', serverTitle: 'Sunucu', error: '' };
  const view = await mountSettings(true, { syncError: 'Bağlantı kurulamadı.', syncLabel: 'Eşitlenemedi', sync: engine([failure], [conflict]) });
  try {
    const card = view.host.querySelector('.settings-phone').firstElementChild;
    assert.equal(card.closest('.settings-group'), null);
    assert.match(card.querySelector('.settings-sync.sync-failed').textContent, /Eşitlenemedi/);
    assert.match(card.textContent, /Bağlantı kurulamadı\./);
    assert.match(card.querySelector('[data-testid="sync-failures"]').textContent, /Kayıp not/);
    assert.ok(card.querySelector('[data-testid="sync-note-conflicts"]'));
  } finally {
    await view.cleanup();
  }
  const offline = renderToStaticMarkup(createElement(load(true), { ...props, readOnly: true, syncLabel: 'Çevrimdışı' }));
  assert.match(offline, /settings-sync[^>]*>(?:(?!<\/p>)[\s\S])*Çevrimdışı/);
});

test('typed text survives closing a group, and closing does not fetch again', async () => {
  const view = await mountSettings(true);
  try {
    await view.open('connections');
    const requests = view.calls.length;
    assert.ok(requests > 0);
    const input = () => view.body('connections').querySelector('input[type="password"]');
    const before = input();
    await view.act(async () => {
      Object.getOwnPropertyDescriptor(view.win.HTMLInputElement.prototype, 'value').set.call(before, 'yarım anahtar');
      before.dispatchEvent(new view.win.Event('input', { bubbles: true }));
    });
    await view.open('connections');
    assert.equal(view.body('connections').hidden, true);
    await view.open('connections');
    assert.equal(view.body('connections').hidden, false);
    assert.equal(input(), before, 'the card was not remounted');
    assert.equal(input().value, 'yarım anahtar');
    assert.equal(view.calls.length, requests);
  } finally {
    await view.cleanup();
  }
});

test('a viewport change while Settings is open does not remount the cards', async () => {
  let phone = true;
  const View = loadComponent('../src/components/SettingsView.tsx', import.meta.url, {
    '../lib/device': { usePhoneViewport: () => phone },
  }).default;
  let rerender;
  const { useState } = await import('react');
  const view = await mountInDom(function Host() {
    const [label, setLabel] = useState('A');
    rerender = setLabel;
    return createElement(View, { ...props, demo: true, sync: undefined, syncLabel: label });
  });
  try {
    const card = view.host.querySelector('section.card');
    phone = false;
    await view.act(async () => rerender('B'));
    assert.match(card.textContent, /B/);
    assert.equal(view.host.querySelector('section.card'), card);
    assert.ok(view.host.querySelector('.settings-phone'));
  } finally {
    await view.cleanup();
  }
});
