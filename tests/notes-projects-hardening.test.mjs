// Gerileme testleri: ProjectsView çift tıklama/satın alma/silme yarışları ve NotesView boş not/medya silme koruması.
import test from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { Window } from 'happy-dom';
import 'fake-indexeddb/auto';
import { deleteLocalDb, resetLocalDbForTests } from '../src/lib/local-db.ts';
import { listOutbox } from '../src/lib/outbox.ts';
import { createPart, createProject } from '../src/lib/projects.ts';
import { loadComponent } from './helpers/load-tsx.mjs';

const { default: ProjectsView } = loadComponent('../src/projects/ProjectsView.tsx', import.meta.url);

async function waitFor(check, message, timeoutMs = 3000) {
  for (let polls = Math.ceil(timeoutMs / 10); polls > 0; polls--) {
    if (await check()) return;
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
  }
  if (!(await check())) assert.fail(message);
}

function makeEnv() {
  const win = new Window({ url: 'http://localhost/', width: 1280, height: 900 });
  const saved = new Map();
  const setGlobal = (key, value) => {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  };
  for (const key of ['HTMLElement', 'HTMLInputElement', 'Element', 'Node', 'Event', 'KeyboardEvent', 'MouseEvent', 'PointerEvent'])
    setGlobal(key, win[key]);
  setGlobal('window', win);
  setGlobal('document', win.document);
  setGlobal('navigator', win.navigator);
  setGlobal('confirm', () => true);
  setGlobal('requestAnimationFrame', win.requestAnimationFrame.bind(win));
  setGlobal('cancelAnimationFrame', win.cancelAnimationFrame.bind(win));
  setGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const cleanup = () => {
    for (const [key, desc] of saved.entries()) {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else delete globalThis[key];
    }
    win.close();
  };
  return { win, cleanup };
}

test('ProjectsView: hızlı çift tıklamada aktarım iki kez çalışmaz ve silme başarısızsa seçim korunur', async () => {
  const { win, cleanup } = makeEnv();
  try {
    const { createRoot } = await import('react-dom/client');
    const host = win.document.createElement('div');
    win.document.body.appendChild(host);
    const root = createRoot(host);

    let invSaveCalls = 0;
    let releaseSave;
    const invItem = {
      id: 'inv-1',
      name: 'LED',
      category: 'LED',
      spec: '5mm',
      quantity: 10,
      createdAt: 1000,
      updatedAt: 1000,
      version: 1,
    };
    const project = {
      ...createProject('Deney', 1000, 'proj-1'),
      parts: [createPart('LED', 2, 'pt-1', 'inv-1')],
    };

    const client = {
      async list() { return [invItem]; },
      async save(next) {
        invSaveCalls += 1;
        await new Promise((resolve) => { releaseSave = resolve; });
        return { ok: true, item: { ...next, version: next.version + 1 } };
      },
      async remove() { return { ok: true }; },
    };

    let allowProjectSave = true;
    let projectSaveCalls = 0;
    await act(async () => {
      root.render(
        createElement(ProjectsView, {
          projects: [project],
          projectSpaces: [],
          inventoryClient: client,
          initialInventory: [invItem],
          initialSelectedId: 'proj-1',
          onSaveProjects: async () => {
            projectSaveCalls += 1;
            return allowProjectSave;
          },
        }),
      );
    });

    const transferBtn = host.querySelector('[data-transfer="pt-1"]');
    assert.ok(transferBtn, 'Aktar düğmesi bulunmalı');

    // Aynı tick içinde iki kez tıkla (React re-render öncesi): ikinci tıklama çalışma kilidine takılmalı.
    await act(async () => {
      transferBtn.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
      transferBtn.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    });
    await waitFor(() => invSaveCalls >= 1 && typeof releaseSave === 'function', 'envanter aktarımı başlamadı');
    assert.equal(invSaveCalls, 1, 'çift tıklamada envanter yalnızca 1 kez düşülmeli');
    await act(async () => {
      releaseSave();
    });
    await waitFor(() => projectSaveCalls === 1, 'proje aktarımı tamamlanmadı');

    // Proje silme başarısız olursa (onSaveProjects -> false) seçili proje kapanmamalı.
    allowProjectSave = false;
    const delBtn = [...host.querySelectorAll('button')].find((b) => /Projeyi sil|Delete project/i.test(b.textContent ?? '') || /sil|delete/i.test(b.getAttribute('aria-label') ?? ''));
    assert.ok(delBtn, 'Projeyi sil düğmesi bulunmalı');
    await act(async () => {
      delBtn.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    });
    await waitFor(() => projectSaveCalls === 2, 'proje silme denemesi tamamlanmadı');
    assert.ok(host.textContent.includes('Deney'), 'silme başarısızsa seçili proje ayrıntısı açık kalmalı');
    await act(async () => root.unmount());
  } finally {
    cleanup();
  }
});

test('ProjectsView: aynı envanter parçasına bağlı iki parça için "Hepsini aldım" toplam eksiği doğru ekler', async () => {
  const { win, cleanup } = makeEnv();
  try {
    const { createRoot } = await import('react-dom/client');
    const host = win.document.createElement('div');
    win.document.body.appendChild(host);
    const root = createRoot(host);

    // Envanterde 2 adet LED var; projede iki ayrı satırda 3 + 4 = 7 LED lazım → net ekleme 5 olmalı (toplam 7).
    let currentInv = {
      id: 'inv-led',
      name: 'LED',
      category: 'LED',
      spec: '5mm',
      quantity: 2,
      createdAt: 1000,
      updatedAt: 1000,
      version: 1,
    };
    const savedQtys = [];
    const client = {
      async list() { return [currentInv]; },
      async save(next) {
        currentInv = { ...next, version: currentInv.version + 1 };
        savedQtys.push(currentInv.quantity);
        return { ok: true, item: currentInv };
      },
      async remove() { return { ok: true }; },
    };
    const project = {
      ...createProject('LED Kartı', 1000, 'proj-led'),
      parts: [
        createPart('LED', 3, 'pt-a', 'inv-led'),
        createPart('LED', 4, 'pt-b', 'inv-led'),
      ],
    };

    let finalProjects = null;
    await act(async () => {
      root.render(
        createElement(ProjectsView, {
          projects: [project],
          projectSpaces: [],
          inventoryClient: client,
          initialInventory: [currentInv],
          initialSelectedId: 'proj-led',
          onSaveProjects: async (next) => {
            finalProjects = next;
            return true;
          },
        }),
      );
    });

    const buyAllBtn = host.querySelector('[data-testid="project-buy-all"]');
    assert.ok(buyAllBtn, 'Hepsini aldım düğmesi bulunmalı');
    await act(async () => {
      buyAllBtn.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    });
    await waitFor(() => finalProjects !== null, 'proje kaydedilmiş olmalı');

    assert.ok(finalProjects, 'proje kaydedilmiş olmalı');
    const savedParts = finalProjects[0].parts;
    assert.equal(savedParts[0].allocated, 3, 'ilk satırın tamamı (3) aktarılmış olmalı');
    assert.equal(savedParts[1].allocated, 4, 'ikinci satırın tamamı (4) aktarılmış olmalı');
    assert.equal(currentInv.quantity, 0, '7 LED eklendikten sonra 7 aktarım sonucu stok 0 olmalı');
    await act(async () => root.unmount());
  } finally {
    cleanup();
  }
});

test('NotesView: geçici hatada başarısız medya silmesi outbox kuyruğuna eklenir', async () => {
  await deleteLocalDb();
  resetLocalDbForTests();
  const { win, cleanup } = makeEnv();
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => {
      throw new TypeError('offline');
    };
    const { default: NotesView } = loadComponent('../src/notes/NotesView.tsx', import.meta.url, {
      './NoteEditor': { default: () => null },
    });
    const { createRoot } = await import('react-dom/client');
    const host = win.document.createElement('div');
    win.document.body.appendChild(host);
    const root = createRoot(host);

    const noteWithMedia = {
      id: 'n-med-1',
      version: 1,
      createdAt: 1000,
      updatedAt: 1000,
      kind: 'note',
      title: 'Ekli Not',
      doc: { type: 'doc', content: [] },
      text: 'Metin',
      space: null,
      inbox: false,
      tags: [],
      stage: null,
      priority: null,
      pinned: false,
      archived: false,
      bom: [],
      links: [],
      media: [{ id: 'media-del-01', kind: 'pdf', mime: 'application/pdf', bytes: 100, name: 'datasheet.pdf', createdAt: 1000 }],
      drawing: null,
    };
    const notesClient = {
      async list() { return [noteWithMedia]; },
      async save(next) { return { ok: true, note: { ...next, version: next.version + 1 } }; },
      async remove() { return { ok: true }; },
      async getScene() { return null; },
    };

    await act(async () => {
      root.render(
        createElement(NotesView, {
          demo: false,
          projectSpaces: [],
          onSaveProjectSpaces: async () => true,
          client: notesClient,
        }),
      );
    });

    // Ekler bölümünü aç ve sil düğmesine bas
    const findRemoveBtn = () =>
      [...host.querySelectorAll('button')].find((b) =>
        /datasheet\.pdf.*sil|Delete attachment datasheet\.pdf/i.test(b.getAttribute('aria-label') ?? ''),
      );
    await waitFor(() => Boolean(findRemoveBtn()), 'Ek silme düğmesi bulunmalı');
    await act(async () => {
      findRemoveBtn().dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    });
    await waitFor(
      async () => (await listOutbox()).some((e) => e.kind === 'media-delete' && e.mediaId === 'media-del-01'),
      'ağ hatasında başarısız medya silme outbox kuyruğuna yazılmalı',
    );
    await act(async () => root.unmount());
  } finally {
    globalThis.fetch = realFetch;
    cleanup();
  }
});
