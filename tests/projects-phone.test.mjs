import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { demoInventory, demoProjects } from '../src/lib/demo.ts';
import { createMemoryInventoryClient } from '../src/lib/inventory-api.ts';
import { mountInDom } from './helpers/happy-dom-root.mjs';
import { loadComponent } from './helpers/load-tsx.mjs';

const NOW = 1_700_000_000_000;
const load = (phone) =>
  loadComponent('../src/projects/ProjectsView.tsx', import.meta.url, {
    '../lib/device': { usePhoneViewport: () => phone, useMediaQuery: () => false },
  }).default;
const ProjectsView = load(true);
const baseProps = () => ({
  projects: demoProjects(NOW),
  wipLimit: 2,
  nowMs: NOW,
  inventoryClient: createMemoryInventoryClient(() => demoInventory(NOW)),
  initialInventory: demoInventory(NOW),
  onSaveProjects: async () => true,
});
const html = (Component, props = {}) => renderToStaticMarkup(createElement(Component, { ...baseProps(), ...props }));

/** Mounts the view with real state; `save` decides whether a save succeeds. */
async function mount(props = {}, save = async () => true) {
  const control = {};
  const saved = [];
  function Host() {
    const [state, setState] = useState({ ...baseProps(), ...props });
    control.set = (patch) => setState((prev) => ({ ...prev, ...patch }));
    return createElement(ProjectsView, {
      ...state,
      onSaveProjects: async (next) => {
        if (!(await save(next))) return false;
        saved.push(next);
        control.set({ projects: next });
        return true;
      },
    });
  }
  const view = await mountInDom(Host);
  const { host, win, act } = view;
  const $ = (selector) => host.querySelector(selector);
  return {
    ...view,
    $,
    saved,
    set: (patch) => act(async () => control.set(patch)),
    toggle: () => $('[data-testid="project-new-toggle"]'),
    kindToggle: () => $('[data-testid="project-kind-toggle"]'),
    name: () => $('.projects-new input:not([type="checkbox"])'),
    type: (value) =>
      act(async () => {
        const input = $('.projects-new input:not([type="checkbox"])');
        Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value').set.call(input, value);
        input.dispatchEvent(new win.Event('input', { bubbles: true }));
      }),
    submit: () =>
      act(async () => {
        $('.projects-new').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
        await new Promise((resolve) => setTimeout(resolve, 5));
      }),
  };
}

test('Projects on phones: the create form and kind filters start closed, the view tabs stay', () => {
  const phone = html(ProjectsView);
  assert.match(phone, /class="projects-shell projects-phone"/);
  assert.match(phone, /aria-expanded="false" aria-controls="projects-create-form"[^>]*data-testid="project-new-toggle"/);
  assert.match(phone, /aria-expanded="false" aria-controls="projects-kind-filters"[^>]*data-testid="project-kind-toggle"/);
  assert.doesNotMatch(phone, /class="projects-new"|data-kind-filter=|projects-wip-idea-hint/);
  assert.equal(phone.match(/data-view-tab=/g).length, 3);

  // Wide screens share the bar and the closed start; only the phone hook is missing.
  const desktop = html(load(false));
  assert.match(desktop, /class="projects-shell"/);
  assert.match(desktop, /aria-expanded="false" aria-controls="projects-create-form"[^>]*data-testid="project-new-toggle"/);
  assert.match(desktop, /aria-expanded="false" aria-controls="projects-kind-filters"[^>]*data-testid="project-kind-toggle"/);
  assert.doesNotMatch(desktop, /class="projects-new"|data-kind-filter=|projects-wip-idea-hint|project-create-cancel/);
  assert.equal(desktop.match(/data-view-tab=/g).length, 3);
});

test('Projects on phones: with no projects the form is open and there is nothing to cancel', async () => {
  const empty = html(ProjectsView, { projects: [] });
  assert.match(empty, /id="projects-create-form" class="projects-new"/);
  assert.doesNotMatch(empty, /project-new-toggle|project-kind-toggle|project-create-cancel/);

  const view = await mount({ projects: [] });
  try {
    assert.notEqual(view.win.document.activeElement, view.name(), 'an empty list must not open the keyboard');
    await view.type('İlk proje');
    // A sync that brings in projects must not drop the draft.
    await view.set({ projects: demoProjects(NOW) });
    assert.equal(view.name().value, 'İlk proje');
    await view.set({ projects: [] });
    await view.submit();
    assert.equal(view.saved.at(-1)[0].name, 'İlk proje');
    assert.equal(view.$('.projects-new'), null, 'the form closes after the first project');
    assert.ok(view.toggle());
  } finally {
    await view.cleanup();
  }
});

test('Projects on phones: opening focuses the name, cancel clears it, the button keeps the draft', async () => {
  const view = await mount();
  try {
    await view.click(view.toggle());
    assert.equal(view.toggle().getAttribute('aria-expanded'), 'true');
    assert.equal(view.$('.projects-new').id, view.toggle().getAttribute('aria-controls'));
    assert.equal(view.win.document.activeElement, view.name());
    assert.ok(view.$('[data-testid="projects-wip-idea-hint"]'), 'the WIP hint comes with the form');

    await view.type('Taslak');
    await view.click(view.toggle());
    assert.equal(view.$('.projects-new'), null);
    await view.click(view.toggle());
    assert.equal(view.name().value, 'Taslak');

    await view.click(view.$('[data-testid="project-create-cancel"]'));
    assert.equal(view.$('.projects-new'), null);
    assert.equal(view.win.document.activeElement, view.toggle());
    await view.click(view.toggle());
    assert.equal(view.name().value, '');
  } finally {
    await view.cleanup();
  }
});

test('Projects on phones: a failed save keeps the form and the text, a successful one closes it', async () => {
  let ok = false;
  const view = await mount({}, async () => ok);
  try {
    await view.click(view.toggle());
    await view.type('Işık Sensörü');
    await view.submit();
    assert.equal(view.name().value, 'Işık Sensörü');
    assert.equal(view.saved.length, 0);

    ok = true;
    await view.submit();
    assert.equal(view.saved.at(-1)[0].name, 'Işık Sensörü');
    assert.equal(view.$('.projects-new'), null);
    assert.equal(view.toggle().getAttribute('aria-expanded'), 'false');
    assert.equal(view.$('.projects-workspace').dataset.mobilePane, 'detail');
  } finally {
    await view.cleanup();
  }
});

test('Projects on phones: the kind filter button names the chosen kind and filters the list', async () => {
  const view = await mount();
  const count = () => view.host.querySelectorAll('[data-project-id]').length;
  try {
    const all = count();
    assert.equal(view.kindToggle().textContent, 'Tür');
    await view.click(view.kindToggle());
    assert.equal(view.kindToggle().getAttribute('aria-expanded'), 'true');
    assert.equal(view.$('.projects-kind-tabs').id, view.kindToggle().getAttribute('aria-controls'));

    await view.click(view.$('[data-kind-filter="hardware"]'));
    assert.equal(view.kindToggle().textContent, 'Tür: Donanım');
    assert.equal(view.$('.projects-kind-tabs'), null, 'the list of kinds closes after a choice');
    assert.equal(view.win.document.activeElement, view.kindToggle());
    assert.ok(count() > 0 && count() < all);

    await view.click(view.kindToggle());
    await view.click(view.$('[data-kind-filter="all"]'));
    assert.equal(view.kindToggle().textContent, 'Tür');
    assert.equal(count(), all);
  } finally {
    await view.cleanup();
  }
});

test('Projects on phones: read-only blocks creating but never traps an open form', async () => {
  assert.match(html(ProjectsView, { readOnly: true }), /disabled=""[^>]*data-testid="project-new-toggle"/);
  assert.match(html(ProjectsView, { readOnly: true, projects: [] }), /disabled="" data-testid="project-create-btn"/);

  const view = await mount();
  try {
    await view.click(view.toggle());
    await view.type('Taslak');
    await view.set({ readOnly: true });
    assert.equal(view.name().value, 'Taslak');
    assert.ok(view.name().disabled);
    assert.ok(view.$('[data-testid="project-create-btn"]').disabled);
    assert.ok(!view.toggle().disabled, 'the open form can still be closed');
    await view.click(view.toggle());
    assert.ok(view.toggle().disabled);
  } finally {
    await view.cleanup();
  }
});
