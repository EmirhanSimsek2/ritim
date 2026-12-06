import test from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { Window } from 'happy-dom';
import { demoInventory } from '../src/lib/demo.ts';
import { loadComponent } from './helpers/load-tsx.mjs';

const { default: InventoryBulkAdd } = loadComponent('../src/inventory/InventoryBulkAdd.tsx', import.meta.url);

// Hata: satır anahtarı addan türüyordu; her harfte satır yeniden kurulup odak kayboluyordu (her harf için yeniden tıklama).
test('InventoryBulkAdd: önizlemede ad ve değer harf harf yazılırken alan aynı kalır ve odak kaybolmaz', async () => {
  const win = new Window({ url: 'http://localhost/' });
  const saved = new Map();
  const setGlobal = (key, value) => {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  };
  for (const key of ['HTMLElement', 'HTMLInputElement', 'Element', 'Node', 'Event', 'KeyboardEvent', 'MouseEvent'])
    setGlobal(key, win[key]);
  setGlobal('window', win);
  setGlobal('document', win.document);
  setGlobal('requestAnimationFrame', win.requestAnimationFrame.bind(win));
  setGlobal('cancelAnimationFrame', win.cancelAnimationFrame.bind(win));
  setGlobal('IS_REACT_ACT_ENVIRONMENT', true);

  // react-dom, window varken yüklenmeli; yoksa yazma (input) olaylarını hiç dinlemez.
  const { createRoot } = await import('react-dom/client');
  const valueSetter = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value').set;
  const type = async (input, text) => {
    for (const char of text) {
      await act(async () => {
        valueSetter.call(input, input.value + char);
        input.dispatchEvent(new win.Event('input', { bubbles: true }));
      });
    }
  };

  const host = win.document.createElement('div');
  win.document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await act(async () => {
      root.render(
        createElement(InventoryBulkAdd, {
          items: demoInventory(1_700_000_000_000),
          categories: ['Direnç', 'LED', 'Diğer'],
          busy: false,
          error: '',
          aiConfig: null,
          initialText: 'Breadboard\n3 adet sarı LED',
          onSubmit: () => {},
          onClose: () => {},
        }),
      );
    });
    const fields = () => host.querySelectorAll('[data-bulk-row="0"] .inventory-bulk-fields input');
    const [name, spec] = fields();
    name.focus();
    assert.equal(win.document.activeElement, name);
    await type(name, ' 830');
    assert.match(host.querySelector('[data-bulk-row="0"] input[type=checkbox]').getAttribute('aria-label'), /Breadboard 830/, 'durum güncellendi');
    assert.equal(fields()[0], name, 'ad alanı yeniden kurulmadı');
    assert.equal(name.value, 'Breadboard 830');
    assert.equal(win.document.activeElement, name, 'odak ad alanında kaldı');

    spec.focus();
    await type(spec, 'delik');
    assert.equal(fields()[1], spec);
    assert.equal(spec.value, 'delik');
    assert.equal(win.document.activeElement, spec, 'odak değer alanında kaldı');
    assert.equal(host.querySelectorAll('[data-bulk-row]').length, 2);
  } finally {
    await act(async () => root.unmount());
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
    win.close();
  }
});
