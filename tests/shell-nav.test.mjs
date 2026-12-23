// Shell: address <-> open page, names that fit in the top menu, "Okul", palette actions, unsaved-changes question.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement, useCallback, useRef, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { blankDay, initialState } from '../src/lib/model.ts';
import { loadComponent } from './helpers/load-tsx.mjs';
import { mountInDom } from './helpers/happy-dom-root.mjs';

const load = (path) => loadComponent(`../src/${path}`, import.meta.url);
const { placeFromSearch, placeOf, targetOf, urlForPlace } = load('tracker/tab-url.ts');
const { useTabHistory } = load('tracker/useTabHistory.ts');
const { fitNav } = load('tracker/useNavFit.ts');
const { readSchoolPlace, writeSchoolPlace } = load('tracker/school-place.ts');
const { NAV_DEFS } = load('tracker/nav.ts');
const { SchoolHub, SyncPill, TrackerSidebar } = load('tracker/TrackerNav.tsx');
const { default: TrackerModal } = load('tracker/TrackerModal.tsx');
const { useDiscardGuard } = load('tracker/useDiscardGuard.ts');
const { useModalFocusTrap } = load('tracker/useModalFocusTrap.ts');
const { default: CommandPalette } = load('components/CommandPalette.tsx');
const { default: QuickCapture } = load('components/QuickCapture.tsx');

const noop = () => {};
const navItems = NAV_DEFS.map((n) => ({ id: n.id, label: n.label, icon: n.icon, group: n.group }));
const buttons = (html) => html.match(/<button[\s\S]*?<\/button>/g) ?? [];
const css = (name) => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8');

test('?bolum=: every tab and the syllabus has an address that opens it again', () => {
  for (const place of [...NAV_DEFS.map((n) => n.id), 'syllabus']) {
    const url = urlForPlace(place, '/onizleme', '?duzenle=1');
    assert.match(url, /^\/onizleme\?duzenle=1/, 'path and other parameters stay');
    assert.equal(placeFromSearch(url.slice(url.indexOf('?'))), place);
  }
  assert.equal(urlForPlace('today', '/', '?bolum=notlar'), '/');
  assert.deepEqual(targetOf('syllabus'), { tab: 'grades', gradesSection: 'syllabus' });
  assert.deepEqual(targetOf('grades'), { tab: 'grades', gradesSection: 'grades' });
  assert.equal(placeOf('courses', 'syllabus'), 'courses');
});

test('?bolum=: values used by notifications and old links keep their tab; unknown ones open My day', () => {
  const old = {
    'gun-plani': 'planner', aliskanliklar: 'habits', dersler: 'courses', 'not-durumu': 'grades', akademik: 'academic',
    hedefler: 'goals', notlar: 'notes', envanter: 'inventory', projeler: 'projects', odak: 'focus',
  };
  for (const [param, place] of Object.entries(old)) assert.equal(placeFromSearch(`?bolum=${param}`), place);
  for (const search of ['', '?bolum=', '?bolum=yok', '?bolum=constructor']) assert.equal(placeFromSearch(search), 'today');
});

test('address: navigation adds one entry, Back opens the page, a blocked Back keeps page and address', async () => {
  const opened = [];
  let leave = true;
  let setPlace;
  function Host() {
    const [place, set] = useState('today');
    setPlace = set;
    useTabHistory({ place, enabled: true, mayLeave: () => leave, onOpen: (next) => { opened.push(next); set(next); } });
    return null;
  }
  const saved = ['location', 'history'].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  const pushed = [];
  const place = { pathname: '/onizleme', search: '' };
  const goTo = (url) => { place.search = url.includes('?') ? url.slice(url.indexOf('?')) : ''; };
  Object.defineProperty(globalThis, 'location', { value: place, configurable: true });
  Object.defineProperty(globalThis, 'history', {
    value: { pushState: (_s, _t, url) => { pushed.push(url); goTo(url); } }, configurable: true,
  });
  const dom = await mountInDom(Host);
  try {
    const back = (url) => dom.act(async () => { goTo(url); dom.win.dispatchEvent(new dom.win.Event('popstate')); });
    assert.deepEqual(pushed, [], 'opening the app adds nothing');
    await dom.act(async () => setPlace('notes'));
    await dom.act(async () => setPlace('notes'));
    assert.deepEqual(pushed, ['/onizleme?bolum=notlar']);
    await back('/onizleme');
    assert.deepEqual(opened, ['today']);
    assert.equal(pushed.length, 1, 'Back must not add an entry');
    await dom.act(async () => setPlace('goals'));
    leave = false;
    await back('/onizleme');
    assert.deepEqual(opened, ['today']);
    assert.equal(place.search, '?bolum=hedefler', 'the address of the kept page is restored');
  } finally {
    await dom.cleanup();
    for (const [key, desc] of saved) {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else delete globalThis[key];
    }
  }
});

test('top menu fit: icons and names, names only, then as many names as fit; the open page is never hidden', () => {
  const ids = ['today', 'planner', 'focus', 'review', 'school', 'goals', 'notes', 'inventory', 'projects', 'settings'];
  const widths = new Map(ids.map((id) => [id, 80]));
  const fit = (available, active = 'today') => fitNav({ widths, available, moreWidth: 79, gap: 2, active });
  const all = 10 * 80 + 9 * 2;
  assert.deepEqual(fit(all + 270), { icons: true, hidden: [] });
  assert.deepEqual(fit(all + 269), { icons: false, hidden: [] });
  assert.deepEqual(fit(all), { icons: false, hidden: [] });
  for (let available = 80; available < all; available += 7) {
    const { hidden } = fit(available, 'settings');
    const shown = ids.filter((id) => !hidden.includes(id));
    assert.ok(hidden.length > 0);
    assert.ok(shown.length * 82 + 79 <= Math.max(available, 79), `overflow at ${available}`);
    if (shown.length) assert.ok(shown.includes('settings'), `open page hidden at ${available}`);
  }
  assert.deepEqual(ids.filter((id) => !fit(420).hidden.includes(id)), ['today', 'planner', 'focus', 'notes']);
});

test('top menu: one "Okul" item for the three school tabs, no group label, no Refresh', () => {
  const render = (tab) =>
    renderToStaticMarkup(
      createElement(
        TrackerSidebar,
        { demo: false, navItems, tab, timerActive: false, onNavigate: noop, onOpenMore: noop },
        createElement(SyncPill, {
          showNotifications: true, notifOpen: false, notifCount: 0, notifUrgent: false, saving: false, isOffline: false,
          syncError: '', syncLabel: 'Kayıtlar güncel', onToggleNotifications: noop, onOpenSettings: noop, onOpenSearch: noop,
        }),
      ),
    );
  const school = (html) => buttons(html).filter((b) => b.includes('data-nav="school"'));
  for (const tab of ['courses', 'grades', 'academic']) {
    const [item, ...rest] = school(render(tab));
    assert.equal(rest.length, 0);
    assert.match(item, /aria-current="page"/);
    assert.match(item, />Okul</);
  }
  const html = render('today');
  assert.doesNotMatch(school(html)[0], /aria-current/);
  assert.equal(buttons(html).filter((b) => b.includes('school-part')).length, 3);
  assert.doesNotMatch(html, /ATÖLYE|Kayıtları yenile/);
  assert.match(html, /aria-label="Sekme, işlem veya not ara"/);
  assert.match(css('glass.css'), /\.sidebar \.school-part \{ display: none; \}/);
});

test('school hub: four pages, exactly one is current', () => {
  for (const [place, label] of [['courses', 'Dersler'], ['grades', 'Not durumu'], ['syllabus', 'İzlence'], ['academic', 'Akademik']]) {
    const html = renderToStaticMarkup(createElement(SchoolHub, { place, navItems, onOpen: noop }));
    assert.equal(buttons(html).length, 4);
    const current = buttons(html).filter((b) => b.includes('aria-current="page"'));
    assert.equal(current.length, 1);
    assert.ok(current[0].includes(label));
  }
});

test('school hub on phones: three pages, the syllabus counts as grades', () => {
  const html = renderToStaticMarkup(createElement(SchoolHub, { place: 'syllabus', navItems, phone: true, onOpen: noop }));
  assert.equal(buttons(html).length, 3);
  assert.doesNotMatch(html, /İzlence/);
  const current = buttons(html).filter((b) => b.includes('aria-current="page"'));
  assert.equal(current.length, 1);
  assert.ok(current[0].includes('Not durumu'));
});

test('last school page: remembered, unknown values and blocked storage fall back to Courses', () => {
  const data = new Map();
  const storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
  assert.equal(readSchoolPlace(storage), 'courses');
  writeSchoolPlace('syllabus', storage);
  assert.equal(readSchoolPlace(storage), 'syllabus');
  data.set([...data.keys()][0], 'yok');
  assert.equal(readSchoolPlace(storage), 'courses');
  const blocked = { getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); } };
  assert.equal(readSchoolPlace(blocked), 'courses');
  assert.doesNotThrow(() => writeSchoolPlace('grades', blocked));
});

test('names list: the top menu passes only the tabs without a visible name', () => {
  const html = renderToStaticMarkup(
    createElement(TrackerModal, {
      modal: { type: 'navigation', tabs: ['notes', 'grades', 'settings'] }, state: initialState(), day: blankDay(),
      date: '2026-12-23', error: '', saving: false, readOnly: false, navItems, tab: 'today', handlers: {},
      onNavigate: noop, onClose: noop, onClearError: noop,
    }),
  );
  const list = buttons(html.slice(html.indexOf('section-menu')));
  assert.equal(list.length, 3);
  for (const label of ['Notlar &amp; Fikirler', 'Not durumu', 'Hesap ve ayarlar']) assert.ok(list.some((b) => b.includes(label)));
});

async function mountForm(modal) {
  const log = [];
  function Host() {
    const [open, setOpen] = useState(modal);
    const busy = useRef(false);
    const close = useCallback(() => { log.push('closed'); setOpen(null); }, []);
    const guard = useDiscardGuard(open, close, busy);
    useModalFocusTrap(open, guard.escape, busy);
    if (!open) return null;
    return createElement(TrackerModal, {
      modal: open, state: initialState(), day: blankDay(), date: '2026-12-22', error: '', saving: false, readOnly: false,
      navItems, handlers: {}, onNavigate: noop, onClose: guard.requestClose, onClearError: noop, guard,
    });
  }
  const dom = await mountInDom(Host);
  const $ = (selector) => dom.host.querySelector(selector);
  const type = (selector, value) =>
    dom.act(async () => {
      const el = $(selector);
      const proto = el.tagName === 'TEXTAREA' ? dom.win.HTMLTextAreaElement : dom.win.HTMLInputElement;
      Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(el, value);
      el.dispatchEvent(new dom.win.Event('input', { bubbles: true }));
    });
  const backdrop = () =>
    dom.act(async () => { $('.modal-backdrop').dispatchEvent(new dom.win.MouseEvent('mousedown', { bubbles: true })); });
  return { ...dom, log, $, type, backdrop, escape: () => dom.key(dom.win.document, 'Escape') };
}

test('unchanged forms close at once with Escape, backdrop and X', async () => {
  for (const type of ['entry', 'day', 'reading', 'goals', 'exam', 'activities', 'navigation']) {
    for (const way of ['escape', 'backdrop', 'x']) {
      const form = await mountForm({ type });
      try {
        if (way === 'x') await form.click(form.$('.modal header .icon-button'));
        else await form[way]();
        assert.deepEqual(form.log, ['closed'], `${type} / ${way}`);
      } finally {
        await form.cleanup();
      }
    }
  }
});

test('a changed form asks first; back to editing keeps the text, "close without saving" closes', async () => {
  const fields = {
    entry: 'input[name="topic"]', day: 'textarea[name="notes"]', reading: 'input[name="book"]', goals: 'input[name="pages"]',
    exam: 'input[name="label"]', activities: 'textarea[name="activities"]',
  };
  for (const [type, field] of Object.entries(fields)) {
    const form = await mountForm({ type });
    try {
      const before = form.$(field).value;
      await form.type(field, '42');
      await form.backdrop();
      const question = () => form.$('[role="alertdialog"]');
      assert.ok(question(), `${type}: backdrop must ask`);
      assert.equal(form.win.document.activeElement, question().querySelector('.primary'), 'the safe answer has the focus');
      await form.escape();
      assert.equal(question(), null, 'Escape answers "back to editing"');
      assert.equal(form.$(field).value, '42');
      await form.type(field, before);
      await form.type(field, '43');
      await form.click(form.$('.modal header .icon-button'));
      assert.deepEqual(form.log, [], `${type}: X must ask`);
      await form.click(question().querySelector('.secondary'));
      assert.deepEqual(form.log, ['closed']);
    } finally {
      await form.cleanup();
    }
  }
});

test('a form changed back to its first values closes without a question', async () => {
  const form = await mountForm({ type: 'entry' });
  try {
    await form.type('input[name="topic"]', 'Fourier');
    await form.type('input[name="topic"]', '');
    await form.escape();
    assert.deepEqual(form.log, ['closed']);
  } finally {
    await form.cleanup();
  }
});

const paletteProps = {
  open: true, navItems, notes: [], onClose: noop, onNavigate: noop, onQuickCapture: noop, onSelectNote: noop,
};

test('palette: add record and start focus; offline the record action is listed but does not run', async () => {
  const ran = [];
  const props = { ...paletteProps, onAddEntry: () => ran.push('entry'), onStartFocus: () => ran.push('focus') };
  const html = renderToStaticMarkup(createElement(CommandPalette, props));
  assert.doesNotMatch(html, /Yakında/);
  for (const label of ['Kayıt ekle', 'Odağı başlat']) assert.ok(html.includes(label));
  assert.doesNotMatch(renderToStaticMarkup(createElement(CommandPalette, paletteProps)), /Kayıt ekle|Odağı başlat/);
  const dom = await mountInDom(CommandPalette, { ...props, addEntryDisabled: true, initialQuery: 'Kayıt ekle' });
  try {
    const row = dom.host.querySelector('[data-command-id="action-entry-add"]');
    assert.ok(row.disabled);
    assert.match(row.textContent, /Çevrimdışı/);
    await dom.key(dom.host.querySelector('input'), 'Enter');
    assert.deepEqual(ran, []);
  } finally {
    await dom.cleanup();
  }
});

test('palette: arrow keys scroll the selected row into view, hovering does not', async () => {
  const dom = await mountInDom(CommandPalette, paletteProps);
  try {
    const scrolled = [];
    dom.win.HTMLElement.prototype.scrollIntoView = function (options) {
      scrolled.push([this.className.includes('active'), options.block]);
    };
    await dom.key(dom.host.querySelector('input'), 'ArrowDown');
    assert.deepEqual(scrolled, [[true, 'nearest']]);
    const last = [...dom.host.querySelectorAll('.command-item')].at(-1);
    await dom.act(async () => { last.dispatchEvent(new dom.win.MouseEvent('mouseover', { bubbles: true })); });
    assert.ok(last.className.includes('active'));
    assert.equal(scrolled.length, 1);
  } finally {
    await dom.cleanup();
  }
});

test('Spark menu: opening it focuses the first item', async () => {
  const dom = await mountInDom(QuickCapture, {
    mode: null, onOpenMode: noop, onClose: noop, onSaveTextNote: noop, onAttachAudio: noop,
  });
  try {
    await dom.click(dom.host.querySelector('.quick-fab-button'));
    assert.equal(dom.win.document.activeElement?.getAttribute('data-quick-mode'), 'note');
  } finally {
    await dom.cleanup();
  }
});

test('Spark: a voice recording asks before it is closed, a text draft does not', async () => {
  const closed = [];
  const props = { onOpenMode: noop, onClose: () => closed.push('closed'), onSaveTextNote: noop, onAttachAudio: noop };
  const dom = await mountInDom(QuickCapture, { ...props, mode: 'voice' });
  try {
    const close = () => dom.click(dom.host.querySelector('.quick-dialog-header .icon-button'));
    dom.host.querySelector('.voice-capture').setAttribute('data-phase', 'review');
    await close();
    assert.deepEqual(closed, []);
    const question = () => dom.host.querySelector('[role="alertdialog"]');
    assert.match(question().textContent, /Ses kaydın/);
    await dom.key(dom.win.document, 'Escape');
    assert.equal(question(), null);
    dom.host.querySelector('.voice-capture').setAttribute('data-phase', 'idle');
    await close();
    assert.deepEqual(closed, ['closed']);
  } finally {
    await dom.cleanup();
  }
});

test('top menu CSS: error text is shortened, never hidden; only the "all saved" text hides on narrow screens', () => {
  const glass = css('glass.css');
  const narrow = glass.slice(glass.indexOf('(max-width: 1100px)'), glass.indexOf('@media (max-width: 720px)'));
  const hiding = narrow.split('\n').filter((line) => line.includes('.sync-label'));
  assert.equal(hiding.length, 1);
  assert.match(hiding[0], /\.sync-ok \.sync-label \{[^}]*clip-path/);
  assert.match(css('workspace.css'), /\.sync-label \{[^}]*max-width: 180px;[^}]*text-overflow: ellipsis/);
});
