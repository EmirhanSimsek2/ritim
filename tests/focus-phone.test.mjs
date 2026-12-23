import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { initialState } from '../src/lib/model.ts';
import { METHODS } from '../src/lib/study.ts';
import { mountInDom } from './helpers/happy-dom-root.mjs';
import { loadComponent } from './helpers/load-tsx.mjs';

const noop = () => {};
let phone = true;
const load = (path) =>
  loadComponent(path, import.meta.url, { '../lib/device': { usePhoneViewport: () => phone } }).default;
const FocusView = load('../src/components/FocusView.tsx');
const props = {
  state: initialState(), timer: null, elapsedMs: 0, timerReady: false, timerMode: 'free', timerKind: 'study',
  timerSubject: 'de', saving: false, setTimerMode: noop, setTimerKind: noop, setTimerSubject: noop,
  toggleTimer: noop, finishTimer: noop, startTimer: noop, onManualEntry: noop, onCancel: noop,
};
const html = (extra) => renderToStaticMarkup(createElement(FocusView, { ...props, ...extra }));

test('phone: topic and method are mounted inside a closed details before Start', () => {
  phone = true;
  const markup = html();
  assert.match(markup, /class="focus-layout focus-phone"/);
  const details = markup.match(/<details class="focus-details">.*?<\/details>/)?.[0];
  assert.ok(details, 'details must exist and have no open attribute');
  assert.match(details, /<summary>Ayrıntı ekle/);
  assert.match(details, /name="topic"/);
  assert.match(details, /name="method"/);
  assert.ok(markup.indexOf('</details>') < markup.indexOf('start-button'));
  const activity = html({ timerKind: 'activity' });
  assert.match(activity, /name="topic"/);
  assert.doesNotMatch(activity, /name="method"/);
});

test('desktop: topic and method are mounted inside the same closed details before Start', () => {
  phone = false;
  const markup = html();
  assert.match(markup, /class="focus-layout focus-wide"/);
  assert.doesNotMatch(markup, /focus-phone/);
  const details = markup.match(/<details class="focus-details">.*?<\/details>/)?.[0];
  assert.ok(details, 'details must exist and have no open attribute');
  assert.match(details, /name="topic"/);
  assert.match(details, /name="method"/);
  assert.ok(markup.indexOf('</details>') < markup.indexOf('start-button'));
});

test('typed details survive crossing the phone breakpoint', async () => {
  phone = true;
  let rerender;
  const Host = () => {
    const [elapsedMs, setElapsedMs] = useState(0);
    rerender = () => setElapsedMs((ms) => ms + 1);
    return createElement(FocusView, { ...props, elapsedMs });
  };
  const view = await mountInDom(Host);
  try {
    const field = (name) => view.host.querySelector(`[name="${name}"]`);
    const type = (el, proto, value, event) =>
      view.act(async () => {
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
        el.dispatchEvent(new view.win.Event(event, { bubbles: true }));
      });
    await type(field('topic'), view.win.HTMLInputElement.prototype, 'İntegral', 'input');
    await type(field('method'), view.win.HTMLSelectElement.prototype, METHODS[2], 'change');
    phone = false;
    await view.act(async () => rerender());
    assert.ok(view.host.querySelector('.focus-wide'), 'the layout must have switched');
    assert.equal(field('topic').value, 'İntegral');
    assert.equal(field('method').value, METHODS[2]);
  } finally {
    await view.cleanup();
  }
});

test('project card on phones: rows are 44px without gaps and the check area is 44px', () => {
  const css = readFileSync(new URL('../src/active-projects.css', import.meta.url), 'utf8');
  const phoneCss = css.slice(css.lastIndexOf('@media (max-width: 720px)'));
  assert.match(phoneCss, /\.active-projects-item \{ gap: 0;/);
  assert.match(phoneCss, /\.active-projects-row \{ row-gap: 0;/);
  assert.match(phoneCss, /\.active-projects-name \{[^}]*min-height: 44px/);
  assert.match(phoneCss, /\.active-projects-step \{ min-height: 44px/);
  assert.match(phoneCss, /\.active-projects-check::after \{[^}]*inset: calc\(\(19px - 44px\) \/ 2\)/);
});
