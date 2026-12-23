import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { nextScrollHide } from '../src/lib/mobile-viewport.ts';
import { initialState, blankDay } from '../src/lib/model.ts';
import { loadComponent } from './helpers/load-tsx.mjs';

const { NAV_DEFS, SECONDARY_TABS } = loadComponent('../src/tracker/nav.ts', import.meta.url);
const { TrackerSidebar, TrackerTopbar } = loadComponent('../src/tracker/TrackerNav.tsx', import.meta.url);
const { default: TrackerModal } = loadComponent('../src/tracker/TrackerModal.tsx', import.meta.url);

const css = (name) => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8');
const navItems = NAV_DEFS.map((n) => ({ id: n.id, label: n.label, icon: n.icon, group: n.group }));
const noop = () => {};

const sidebar = (tab) =>
  renderToStaticMarkup(
    createElement(TrackerSidebar, { demo: false, navItems, tab, timerActive: false, onNavigate: noop, onOpenMore: noop }),
  );
const buttons = (html) => html.match(/<button[\s\S]*?<\/button>/g);
const moreButton = (html) => buttons(html).find((b) => b.includes('mobile-more'));

test('phone bar: My day, Plan, Focus, Notes in this order; goals moves behind "More"', () => {
  const bar = navItems.filter((n) => !SECONDARY_TABS.includes(n.id)).map((n) => n.id);
  assert.deepEqual(bar, ['today', 'planner', 'focus', 'notes']);
  const html = sidebar('today');
  assert.ok(!html.includes('planner-nav'));
  assert.match(buttons(html).find((b) => b.includes('aria-label="Hedeflerim"')), /secondary-nav/);
  assert.doesNotMatch(css('workspace.css'), /planner-nav|[^b]order:/);
});

test('phone bar: short visible names, full accessible names', () => {
  const html = sidebar('today');
  for (const [full, short] of [['Gün planı', 'Plan'], ['Odaklan', 'Odak'], ['Notlar &amp; Fikirler', 'Notlar']]) {
    const button = buttons(html).find((b) => b.includes(`aria-label="${full}"`));
    assert.ok(button.includes(`<span class="nav-full">${full}</span><span class="nav-short">${short}</span>`), full);
    assert.ok(button.includes(`title="${full}"`));
  }
});

test('"More" is active only while a tab behind it is open', () => {
  for (const id of SECONDARY_TABS) {
    const more = moreButton(sidebar(id));
    assert.match(more, /mobile-more active/, id);
    assert.match(more, /aria-current="true"/);
  }
  for (const id of ['today', 'planner', 'focus', 'notes']) {
    const more = moreButton(sidebar(id));
    assert.doesNotMatch(more, /mobile-more active|aria-current/, id);
    assert.match(more, /aria-haspopup="dialog"/);
  }
});

test('"More" menu marks the open tab and separates settings', () => {
  const state = initialState();
  const html = renderToStaticMarkup(
    createElement(TrackerModal, {
      modal: { type: 'navigation' }, state, day: blankDay(), date: '2026-12-23', error: '', saving: false, readOnly: false,
      navItems, tab: 'goals', handlers: {}, onNavigate: noop, onClose: noop, onClearError: noop,
    }),
  );
  const menu = html.slice(html.indexOf('section-menu'));
  assert.equal(menu.match(/aria-current="page"/g).length, 1);
  const open = buttons(menu).find((b) => b.includes('aria-current="page"'));
  assert.ok(open.includes('Hedeflerim'));
  assert.match(open, /lucide-check/, 'the mark must not be colour alone');
  assert.ok(menu.indexOf('section-menu-divider') > menu.indexOf('Projeler'));
  assert.ok(menu.indexOf('section-menu-divider') < menu.indexOf('Hesap ve ayarlar'));
  assert.ok(menu.indexOf('Hedeflerim') < menu.indexOf('section-menu-label'), 'goals belongs to the first group');
});

const topbar = (props) =>
  renderToStaticMarkup(
    createElement(TrackerTopbar, {
      demo: false, tabLabel: 'Hedeflerim', showNotifications: true, notifOpen: false, notifCount: 0, notifUrgent: false,
      saving: false, isOffline: false, syncError: '', syncLabel: 'Kayıtlar güncel',
      onToggleNotifications: noop, onOpenSettings: noop, onRefresh: noop, ...props,
    }),
  );

test('top bar: the tab name survives when the prefix is hidden; sync text collapses only when all is saved', () => {
  const html = topbar();
  const visible = html.replace(/<span class="topbar-prefix">[^<]*<\/span>/g, '');
  assert.ok(!visible.includes('Kişisel takip'));
  assert.match(visible, /<span class="crumb">Hedeflerim<\/span>/);
  assert.match(html, /sync-ok/);
  assert.ok(html.includes('Kayıtları yenile'), 'refresh stays: records do not reload by themselves');
  for (const props of [{ saving: true }, { isOffline: true }, { syncError: 'x' }]) assert.doesNotMatch(topbar(props), /sync-ok/);
});

test('+ Spark button: 48 px icon on phones, hidden state never blocks taps or keyboard focus', () => {
  const quick = css('quick-capture.css');
  const phone = quick.slice(quick.indexOf('@media (max-width: 720px)'));
  assert.match(phone, /\.quick-fab-button \{\s*width: 48px;\s*height: 48px;/);
  assert.match(phone, /\.quick-fab-wrap\.is-hidden:not\(:has\(:focus-visible\)\) \{[^}]*pointer-events: none/);
});

test('nextScrollHide: down hides; up, top and end show; jitter and overscroll do not flicker', () => {
  const run = (tops, max = 2000) => {
    let state = { anchor: 0, hidden: false };
    return tops.map((top) => (state = nextScrollHide(state, top, max)).hidden);
  };
  assert.deepEqual(run([20, 200, 400]), [false, true, true]);
  assert.deepEqual(run([400, 300]), [true, false]);
  assert.deepEqual(run([400, 40]), [true, false], 'near the top');
  assert.deepEqual(run([400, 1990]), [true, false], 'end of the page');
  assert.deepEqual(run([400, 397, 401, 396]), [true, true, true, true], 'jitter');
  assert.deepEqual(run([400, 397, 394, 391]), [true, true, true, false], 'slow scrolling adds up');
  assert.deepEqual(run([-60, 0]), [false, false], 'overscroll at the top');
  assert.deepEqual(run([400, 2000, 2060, 2000]), [true, false, false, false], 'overscroll at the end');
  assert.deepEqual(run([0, 0], 0), [false, false], 'page that does not scroll');
});
