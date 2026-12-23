// Projects and Inventory on tablets and desktop: preselection, steps first, details closed, shared list bar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { demoInventory, demoProjects, demoProjectSpaces } from '../src/lib/demo.ts';
import { createMemoryInventoryClient } from '../src/lib/inventory-api.ts';
import { createProject, sortProjects } from '../src/lib/projects.ts';
import { detailsSummary, firstActiveId } from '../src/projects/detail-view.ts';
import { mountInDom } from './helpers/happy-dom-root.mjs';
import { loadComponent } from './helpers/load-tsx.mjs';

const NOW = 1_700_000_000_000;
const SINGLE = '(min-width: 761px) and (max-width: 960px)';
const WIDE = '(min-width: 961px)';
const css = (name) => readFileSync(new URL(`../src/${name}.css`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const load = (query, phone = false) =>
  loadComponent('../src/projects/ProjectsView.tsx', import.meta.url, {
    '../lib/device': { usePhoneViewport: () => phone, useMediaQuery: (media) => media === query },
  }).default;
const baseProps = () => ({
  projects: demoProjects(NOW),
  wipLimit: 2,
  nowMs: NOW,
  projectSpaces: demoProjectSpaces(),
  onOpenNotes: () => {},
  inventoryClient: createMemoryInventoryClient(() => demoInventory(NOW)),
  initialInventory: demoInventory(NOW),
  onSaveProjects: async () => true,
});
const firstActive = () => firstActiveId(sortProjects(demoProjects(NOW)));

async function mount(View, props = {}) {
  const control = {};
  function Host() {
    const [state, setState] = useState({ ...baseProps(), ...props });
    control.set = (patch) => setState((prev) => ({ ...prev, ...patch }));
    return createElement(View, {
      ...state,
      onSaveProjects: async (next) => {
        control.set({ projects: next });
        return true;
      },
    });
  }
  const view = await mountInDom(Host);
  return {
    ...view,
    $: (selector) => view.host.querySelector(selector),
    selected: () => view.host.querySelector('.project-card.active')?.dataset.projectId ?? null,
    set: (patch) => view.act(async () => control.set(patch)),
  };
}

test('helpers: the first active project in list order, a one-line preview of filled details', () => {
  const idea = createProject('Fikir', NOW, 'a', { status: 'idea' });
  const active = createProject('Aktif', NOW, 'b', { status: 'active' });
  const second = createProject('Aktif 2', NOW, 'c', { status: 'active' });
  assert.equal(firstActiveId([idea, active, second]), 'b');
  assert.equal(firstActiveId([idea]), null);
  assert.equal(firstActiveId([]), null);
  assert.equal(detailsSummary(['Okul', '', undefined, false, '  iki\n satır ']), 'Okul · iki satır');
  assert.equal(detailsSummary([undefined, '']), '');
});

test('from 961px the first active project is shown without taking focus; a sync or a deletion never swaps it', async () => {
  const view = await mount(load(WIDE));
  try {
    const id = firstActive();
    assert.ok(id);
    assert.equal(view.selected(), id);
    assert.ok(view.$('[data-testid="project-steps-section"]'));
    assert.equal(view.win.document.activeElement, view.win.document.body);
    assert.equal(view.$('.projects-workspace').dataset.mobilePane, 'list', 'a narrower window still starts with the list');

    // Another active project becomes the first one after a sync.
    const other = demoProjects(NOW).find((p) => p.status === 'active' && p.id !== id);
    await view.set({ projects: demoProjects(NOW).map((p) => (p.id === other.id ? { ...p, updatedAt: NOW + 9e6 } : p)) });
    assert.equal(view.selected(), id);

    globalThis.confirm = () => true;
    await view.click(view.$('.projects-detail-foot .danger'));
    await view.act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
    assert.equal(view.$(`[data-project-id="${id}"]`), null, 'the project is deleted');
    assert.equal(view.selected(), null, 'closing the project does not open another one');
    assert.ok(view.$('.projects-detail-empty'));
  } finally {
    delete globalThis.confirm;
    await view.cleanup();
  }
});

test('no preselection below 961px, on phones, without an active project or with a requested project', async () => {
  const cases = [
    [load(SINGLE), {}, null],
    [load(WIDE, true), {}, null],
    [load(WIDE), { projects: demoProjects(NOW).filter((p) => p.status !== 'active') }, null],
    [load(WIDE), { initialSelectedId: 'demo-project-calc' }, 'demo-project-calc'],
  ];
  for (const [View, props, expected] of cases) {
    const view = await mount(View, props);
    try {
      assert.equal(view.selected(), expected);
    } finally {
      await view.cleanup();
    }
  }
});

test('one column (761-960px): opening a project goes to the top, back returns to the list position', async () => {
  const view = await mount(load(SINGLE));
  try {
    const calls = [];
    Object.defineProperty(view.win, 'scrollY', { value: 430, configurable: true });
    view.win.scrollTo = (options) => calls.push(options.top);
    await view.click(view.$('[data-project-id="demo-project-calc"]'));
    assert.equal(view.$('.projects-workspace').dataset.mobilePane, 'detail');
    await view.click(view.$('.projects-back'));
    assert.equal(view.$('.projects-workspace').dataset.mobilePane, 'list');
    assert.deepEqual(calls, [0, 430]);
  } finally {
    await view.cleanup();
  }
});

test('wide detail: title, steps, closed "Ayrıntılar" with every field mounted; phones keep the fields above the steps', () => {
  const render = (View) =>
    renderToStaticMarkup(createElement(View, { ...baseProps(), initialSelectedId: 'demo-project-sera' }));
  const fields = ['project-kind-select', 'project-due-input', 'project-location-input', 'project-park-note-input', 'project-space-row'];

  const wide = render(load(WIDE));
  const at = (html, text) => {
    const index = html.indexOf(text);
    assert.ok(index >= 0, `${text} is missing`);
    return index;
  };
  assert.ok(at(wide, 'projects-title-input') < at(wide, 'project-steps-section'));
  assert.ok(at(wide, 'project-steps-section') < at(wide, 'project-more-details'));
  assert.match(wide, /<details class="projects-more" data-testid="project-more-details"><summary[^>]*>.*?<span>Ayrıntılar<\/span>/);
  for (const id of fields) assert.ok(at(wide, 'project-more-details') < at(wide, id), id);
  assert.ok(at(wide, 'projects-note') < at(wide, 'project-bom-details'));

  const phone = render(load(WIDE, true));
  assert.doesNotMatch(phone, /project-more-details|title-grow/);
  for (const id of fields) assert.ok(at(phone, id) < at(phone, 'project-steps-section'), id);
});

test('drafts in the closed details and in the step field survive closing the section and a sync', async () => {
  const view = await mount(load(WIDE), { initialSelectedId: 'demo-project-sera' });
  try {
    const type = (selector, value) =>
      view.act(async () => {
        const field = view.$(selector);
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, value);
        field.dispatchEvent(new view.win.Event('input', { bubbles: true }));
      });
    const details = view.$('[data-testid="project-more-details"]');
    assert.equal(details.open, false);
    details.open = true;
    await type('.projects-note', 'Yarım not');
    await type('.projects-step-input', 'Yarım adım');
    details.open = false;
    await view.set({ projects: demoProjects(NOW).map((p) => ({ ...p, updatedAt: p.updatedAt + 1 })) });
    assert.equal(view.$('.projects-note').value, 'Yarım not');
    assert.equal(view.$('.projects-step-input').value, 'Yarım adım');
    assert.equal(view.$('[data-testid="project-more-details"]'), details, 'the section is not mounted again');
  } finally {
    await view.cleanup();
  }
});

test('wide list bar: "+ Yeni proje" opens the form with focus, the kind button offers every kind and filters', async () => {
  const view = await mount(load(WIDE));
  try {
    assert.equal(view.$('.projects-new'), null);
    await view.click(view.$('[data-testid="project-new-toggle"]'));
    assert.equal(view.win.document.activeElement, view.$('.projects-new input'));
    await view.click(view.$('[data-testid="project-create-cancel"]'));
    assert.equal(view.$('.projects-new'), null);

    assert.equal(view.$('[data-kind-filter]'), null);
    await view.click(view.$('[data-testid="project-kind-toggle"]'));
    const kinds = [...view.host.querySelectorAll('[data-kind-filter]')].map((el) => el.dataset.kindFilter);
    assert.deepEqual(kinds, ['all', 'school', 'hardware', 'software', 'other']);
    const all = view.host.querySelectorAll('[data-project-id]').length;
    await view.click(view.$('[data-kind-filter="hardware"]'));
    const left = view.host.querySelectorAll('[data-project-id]');
    assert.ok(left.length > 0 && left.length < all);
    assert.ok([...left].every((el) => el.dataset.kind === 'hardware'));
    assert.equal(view.$('[data-kind-filter]'), null, 'the kinds close after a choice');
  } finally {
    await view.cleanup();
  }
});

test('CSS: project panes scroll from 961px on screen only; Inventory has two columns from 1100px', () => {
  const projects = css('projects');
  const start = projects.indexOf('@media screen and (min-width: 961px)');
  const panes = projects.slice(start, projects.indexOf('\n}\n', start));
  assert.match(panes, /\.projects-list-pane \{[^}]*position: sticky;[^}]*max-height: var\(--pane-height\)/);
  assert.match(panes, /\.projects-list-scroll \{[^}]*overflow-y: auto/);
  assert.match(panes, /\.projects-detail \{[^}]*position: sticky;[^}]*max-height: var\(--pane-height\);\s*overflow-y: auto/);
  for (const selector of panes.match(/^ {2}\.[^{]+(?=\{)/gm)) assert.match(selector, /^ {2}\.projects-shell:not\(\.projects-phone\)/);
  assert.match(css('inventory'), /@media \(min-width: 1100px\) \{\s*\.inventory-groups \{\s*display: block;\s*columns: 2;/);
  for (const name of ['projects', 'inventory', 'notes', 'wrapping-title']) assert.doesNotMatch(css(name), /#[0-9a-f]{3,8}\b|rgba?\(/i, name);
});
