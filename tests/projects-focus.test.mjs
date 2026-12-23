import test from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Window } from 'happy-dom';
import {
  DEFAULT_PROJECT_WIP_LIMIT,
  MAX_STEPS_PER_PROJECT,
  activeProjects,
  addProjectStep,
  buildProjectPlanBlock,
  createProject,
  daysUntilDate,
  defaultCreateStatus,
  isBomExpandedByDefault,
  markProjectStepDone,
  needsWipSwap,
  nextProjectStep,
  projectWipLimitSchema,
  projectsSchema,
  removeProjectStep,
  resolveProjectWipLimit,
  staleActiveDays,
  stepProgress,
  swapActiveProject,
  toggleProjectStep,
  upcomingExamsWithin,
} from '../src/lib/projects.ts';
import { stateSchema } from '../src/lib/model.ts';
import { blocksSchema } from '../src/lib/timeline.ts';
import { readShowLowStock, writeShowLowStock, SHOW_LOW_STOCK_KEY } from '../src/lib/nav-prefs.ts';
import { demoInventory, demoProjects, demoState } from '../src/lib/demo.ts';
import { createMemoryInventoryClient } from '../src/lib/inventory-api.ts';
import { loadComponent } from './helpers/load-tsx.mjs';

const NOW = 1_700_000_000_000;
const DAY_MS = 86_400_000;

function makeDomEnv() {
  const win = new Window({ url: 'http://localhost/', width: 1280, height: 900 });
  const saved = new Map();
  const setGlobal = (key, value) => {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  };
  for (const key of ['HTMLElement', 'HTMLInputElement', 'HTMLSelectElement', 'Element', 'Node', 'Event', 'FocusEvent', 'KeyboardEvent', 'MouseEvent', 'PointerEvent'])
    setGlobal(key, win[key]);
  setGlobal('window', win);
  setGlobal('document', win.document);
  setGlobal('navigator', win.navigator);
  setGlobal('confirm', () => true);
  setGlobal('requestAnimationFrame', win.requestAnimationFrame.bind(win));
  setGlobal('cancelAnimationFrame', win.cancelAnimationFrame.bind(win));
  setGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  return {
    win,
    cleanup() {
      for (const [key, desc] of saved.entries()) {
        if (desc) Object.defineProperty(globalThis, key, desc);
        else delete globalThis[key];
      }
      win.close();
    },
  };
}

test('WIP mantığı: varsayılan limit 2, doluysa yeni kayıt Fikir açılır, takas atomik çalışır ve undefined korunur', () => {
  assert.deepEqual(activeProjects(undefined), []);
  assert.equal(resolveProjectWipLimit(undefined), DEFAULT_PROJECT_WIP_LIMIT);
  assert.equal(resolveProjectWipLimit(99), 5);
  assert.equal(resolveProjectWipLimit(0), 1);
  assert.equal(projectWipLimitSchema.safeParse(0).success, false);
  assert.equal(projectWipLimitSchema.safeParse(6).success, false);
  assert.equal(projectWipLimitSchema.safeParse(3).success, true);

  const p1 = createProject('P1', NOW, 'p1', { status: 'active', kind: 'hardware' });
  const p2 = createProject('P2', NOW + 1, 'p2', { status: 'active', kind: 'school' });
  const p3 = createProject('P3', NOW + 2, 'p3', { status: 'idea', kind: 'software' });

  assert.equal(defaultCreateStatus([p1], 2), 'active');
  assert.equal(defaultCreateStatus([p1, p2], 2), 'idea');
  assert.equal(needsWipSwap([p1, p2, p3], 'p3', 'active', 2), true);
  assert.equal(needsWipSwap([p1, p2, p3], 'p1', 'active', 2), false);
  assert.equal(needsWipSwap([p1, p2, p3], 'p3', 'parked', 2), false);

  const swapped = swapActiveProject([p1, p2, p3], 'p3', 'p1', 'Vizeler sonrası devam', NOW + 100);
  const s1 = swapped.find((p) => p.id === 'p1');
  const s3 = swapped.find((p) => p.id === 'p3');
  assert.equal(s1.status, 'parked');
  assert.equal(s1.parkNote, 'Vizeler sonrası devam');
  assert.equal(s3.status, 'active');
  assert.equal(s3.updatedAt, NOW + 100);
});

test('adımlar, idempotent tamamlama, sessiz aktif proje, yaklaşan sınav, BOM, arşivli ders ve şema sınırları', () => {
  let proj = createProject('PrePlay', NOW - 9 * DAY_MS, 'p-pre', { status: 'active', kind: 'software' });
  assert.equal(isBomExpandedByDefault(proj), false);
  assert.equal(staleActiveDays(proj, NOW), 9);
  assert.equal(staleActiveDays({ ...proj, status: 'parked' }, NOW), null);

  proj = addProjectStep(proj, 'API rotasını yaz', 's1', NOW);
  proj = addProjectStep(proj, 'Arayüzü bağla', 's2', NOW + 1);
  assert.equal(staleActiveDays(proj, NOW), null, 'güncellenen proje sessiz sayılmaz');
  assert.equal(nextProjectStep(proj)?.id, 's1');
  assert.deepEqual(stepProgress(proj), { done: 0, total: 2 });

  // markProjectStepDone idempotent: ikinci çağrı adımı geri açmaz.
  proj = markProjectStepDone(proj, 's1', NOW + 2);
  assert.equal(nextProjectStep(proj)?.id, 's2');
  assert.equal(markProjectStepDone(proj, 's1', NOW + 3), proj);

  proj = toggleProjectStep(proj, 's1', NOW + 4);
  assert.equal(nextProjectStep(proj)?.id, 's1');
  proj = toggleProjectStep(proj, 's1', NOW + 5);
  proj = removeProjectStep(proj, 's2', NOW + 6);
  assert.equal(nextProjectStep(proj), null);

  const block = buildProjectPlanBlock(
    { ...proj, steps: [{ id: 's3', text: 'Testleri koş', done: false }] },
    'blk-1',
  );
  assert.equal(block.title, 'PrePlay: Testleri koş');
  assert.equal(block.flexible, true);
  assert.equal(block.category, 'personal');

  // 60 blok sınırı blocksSchema tarafından reddedilir.
  const sixty = Array.from({ length: 60 }, (_, i) => buildProjectPlanBlock(proj, `b-${i}`));
  assert.equal(blocksSchema.safeParse(sixty).success, true);
  assert.equal(blocksSchema.safeParse([...sixty, buildProjectPlanBlock(proj, 'b-60')]).success, false);

  const schoolProj = {
    ...createProject('Dönem Projesi', NOW, 'p-sch', { status: 'active', kind: 'school' }),
    courseId: 'ss',
  };
  const schoolBlock = buildProjectPlanBlock(schoolProj, 'blk-2', { validCourseIds: ['ss'] });
  assert.equal(schoolBlock.category, 'study');
  assert.equal(schoolBlock.subject, 'ss');
  // Arşivli ders validCourseIds listesinde olmadığında kişisel blok olarak düşer.
  const archivedCourseBlock = buildProjectPlanBlock(schoolProj, 'blk-3', { validCourseIds: ['de'] });
  assert.equal(archivedCourseBlock.category, 'personal');

  const exams = [
    { id: 'e1', course: 'ss', label: 'Sinyal Vize', start: '2026-12-12' },
    { id: 'e2', course: 'de', label: 'Eski Sınav', start: '2026-12-01' },
    { id: 'e3', course: 'la', label: 'Uzak Final', start: '2026-12-30' },
  ];
  const near = upcomingExamsWithin(exams, '2026-12-09', 7);
  assert.deepEqual(near.map((e) => [e.id, e.daysLeft]), [['e1', 3]]);
  assert.equal(daysUntilDate('2026-12-09', '2026-12-09'), 0);

  // Şema doğrulaması: tekrar eden adım, 30 adım üstü Türkçe mesaj ve yıl aralığı (2000–2100).
  const badSteps = { ...proj, steps: [{ id: 'dup', text: 'A', done: false }, { id: 'dup', text: 'B', done: false }] };
  assert.equal(projectsSchema.safeParse([badSteps]).success, false);
  const overSteps = {
    ...proj,
    steps: Array.from({ length: MAX_STEPS_PER_PROJECT + 1 }, (_, i) => ({ id: `st-${i}`, text: 'Adım', done: false })),
  };
  const overRes = projectsSchema.safeParse([overSteps]);
  assert.equal(overRes.success, false);
  assert.match(overRes.error.issues[0].message, /Bir projede en fazla 30 adım olabilir\./);
  assert.equal(projectsSchema.safeParse([{ ...proj, dueDate: '2026-02-31' }]).success, false);
  assert.equal(projectsSchema.safeParse([{ ...proj, dueDate: '0002-12-09' }]).success, false);
  assert.equal(projectsSchema.safeParse([{ ...proj, dueDate: '2101-01-01' }]).success, false);
  assert.equal(projectsSchema.safeParse([{ ...proj, dueDate: '2026-12-15' }]).success, true);
});

test('ProjectsView SSR: odak çubuğu, sınav uyarısı, gruplar, sessiz proje, Diğer filtresi ve katlanabilir BOM', () => {
  const { default: ProjectsView } = loadComponent('../src/projects/ProjectsView.tsx', import.meta.url);
  const projects = demoProjects(NOW).map((p) =>
    p.id === 'demo-project-term' ? { ...p, updatedAt: NOW - 10 * DAY_MS } : p,
  );
  const html = renderToStaticMarkup(
    createElement(ProjectsView, {
      projects,
      wipLimit: 2,
      onSaveWipLimit: async () => true,
      exams: [{ id: 'ex-1', course: 'ss', label: 'Sinyal Vizesi', start: '2026-12-12' }],
      todayDate: '2026-12-09',
      nowMs: NOW,
      inventoryClient: createMemoryInventoryClient(() => demoInventory(NOW)),
      initialInventory: demoInventory(NOW),
      initialSelectedId: 'demo-project-calc',
      onSaveProjects: async () => true,
    }),
  );

  assert.match(html, /data-testid="projects-wip-badge"[^>]*>Aktif 2 \/ 2</);
  assert.match(html, /data-testid="projects-exam-warning"/);
  assert.match(html, /Sinyal Vizesi/);
  assert.match(html, /data-group="active"/);
  assert.match(html, /data-group="parked"/);
  assert.match(html, /data-group="idea"/);
  assert.match(html, /data-testid="project-kind-toggle"/); // the kinds themselves: projects-desktop.test.mjs
  assert.match(html, /data-testid="project-stale-demo-project-term"/);
  assert.match(html, /10 gündür sessiz/);
  assert.match(html, /<details class="projects-bom-details" data-testid="project-bom-details">/);
});

test('ActiveProjectsCard: yalnızca aktif projeleri gösterir, boşsa null döner', () => {
  const { default: ActiveProjectsCard } = loadComponent('../src/components/ActiveProjectsCard.tsx', import.meta.url);
  const emptyHtml = renderToStaticMarkup(
    createElement(ActiveProjectsCard, {
      projects: [createProject('Park', NOW, 'p1', { status: 'parked' })],
      onCompleteStep: () => {},
      onAddToPlan: () => {},
      onOpenProject: () => {},
      onOpenProjects: () => {},
    }),
  );
  assert.equal(emptyHtml, '');

  const html = renderToStaticMarkup(
    createElement(ActiveProjectsCard, {
      projects: demoProjects(NOW),
      wipLimit: 2,
      onCompleteStep: () => {},
      onAddToPlan: () => {},
      onOpenProject: () => {},
      onOpenProjects: () => {},
    }),
  );
  assert.match(html, /data-testid="active-projects-card"/);
  assert.match(html, /2 \/ 2 aktif/);
  assert.match(html, /data-active-project="demo-project-sera"/);
  assert.match(html, /data-active-project="demo-project-term"/);
  assert.doesNotMatch(html, /data-active-project="demo-project-calc"/);
  assert.match(html, /data-complete-step="demo-step-2"/);
  assert.match(html, /data-plan-project="demo-project-sera"/);
});

test('ProjectsView etkileşim: takas, override, sessiz proje park etme, WIP limiti, dueDate onBlur ve başarısız adımda metin korunması', async () => {
  const { win, cleanup } = makeDomEnv();
  try {
    const { default: ProjectsView } = loadComponent('../src/projects/ProjectsView.tsx', import.meta.url);
    const { createRoot } = await import('react-dom/client');
    const host = win.document.createElement('div');
    win.document.body.appendChild(host);
    const root = createRoot(host);

    let saved = null;
    let savedLimit = null;
    let allowSave = true;
    const baseProjects = demoProjects(NOW).map((p) =>
      p.id === 'demo-project-term' ? { ...p, updatedAt: NOW - 10 * DAY_MS } : p,
    );
    const activeBefore = activeProjects(baseProjects);
    assert.equal(activeBefore.length, 2);

    const render = (projects = baseProjects, selectedId = 'demo-project-calc') =>
      act(async () => {
        root.render(
          createElement(ProjectsView, {
            projects,
            wipLimit: 2,
            nowMs: NOW,
            onSaveWipLimit: async (limit) => {
              savedLimit = limit;
              return true;
            },
            inventoryClient: createMemoryInventoryClient(() => demoInventory(NOW)),
            initialInventory: demoInventory(NOW),
            initialSelectedId: selectedId,
            onSaveProjects: async (next) => {
              if (!allowSave) return false;
              saved = next;
              return true;
            },
          }),
        );
      });

    await render();

    // 1. WIP limit seçici değişimi
    const wipSelect = host.querySelector('[data-testid="projects-wip-select"]');
    await act(async () => {
      Object.getOwnPropertyDescriptor(win.HTMLSelectElement.prototype, 'value').set.call(wipSelect, '3');
      wipSelect.dispatchEvent(new win.Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 10));
    });
    assert.equal(savedLimit, 3);

    // 2. dueDate change'de kaydetmez, blur'da kaydeder (Ö1)
    saved = null;
    const dueInput = host.querySelector('[data-testid="project-due-input"]');
    await act(async () => {
      Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value').set.call(dueInput, '2026-12-28');
      dueInput.dispatchEvent(new win.Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 10));
    });
    assert.equal(saved, null, 'dueDate input sırasında erken kayıt atmamalı');
    await act(async () => {
      dueInput.dispatchEvent(new win.FocusEvent('focusout', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 15));
    });
    assert.equal(saved?.find((p) => p.id === 'demo-project-calc')?.dueDate, '2026-12-28');

    // 3. Başarısız adımda yazılan metin kaybolmaz (Ö4)
    allowSave = false;
    const stepInput = host.querySelector('.projects-step-input');
    await act(async () => {
      Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value').set.call(stepInput, 'Kayıt başarısız adımı');
      stepInput.dispatchEvent(new win.Event('input', { bubbles: true }));
    });
    await act(async () => {
      host.querySelector('.projects-step-form').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 15));
    });
    assert.equal(host.querySelector('.projects-step-input').value, 'Kayıt başarısız adımı');
    allowSave = true;

    // 4. Takas diyalogu: park notuyla yer değiştirme
    saved = null;
    const statusSelect = host.querySelector('[data-testid="project-status-select"]');
    await act(async () => {
      Object.getOwnPropertyDescriptor(win.HTMLSelectElement.prototype, 'value').set.call(statusSelect, 'active');
      statusSelect.dispatchEvent(new win.Event('change', { bubbles: true }));
    });
    const dialog = host.querySelector('[data-testid="wip-swap-dialog"]');
    assert.ok(dialog, 'WIP sınırı doluyken takas diyalogu açılmalı');
    assert.ok(host.querySelector('.modal-backdrop'), 'modal-backdrop sınıfı kullanılmalı');

    const noteInput = dialog.querySelector('.projects-swap-note');
    await act(async () => {
      Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value').set.call(noteInput, 'Hafta sonu devam');
      noteInput.dispatchEvent(new win.Event('input', { bubbles: true }));
    });
    await act(async () => {
      dialog.querySelector('[data-testid="wip-swap-confirm"]').click();
      await new Promise((r) => setTimeout(r, 20));
    });
    assert.equal(saved.find((p) => p.id === 'demo-project-calc').status, 'active');
    const parked = saved.find((p) => p.id === activeBefore[0].id);
    assert.equal(parked.status, 'parked');
    assert.equal(parked.parkNote, 'Hafta sonu devam');

    // 5. Override ("Sınırı bilerek aş") yolu
    saved = null;
    await act(async () => {
      Object.getOwnPropertyDescriptor(win.HTMLSelectElement.prototype, 'value').set.call(statusSelect, 'active');
      statusSelect.dispatchEvent(new win.Event('change', { bubbles: true }));
    });
    await act(async () => {
      host.querySelector('[data-testid="wip-swap-override"]').click();
      await new Promise((r) => setTimeout(r, 20));
    });
    assert.equal(saved.filter((p) => p.status === 'active').length, 3, 'override ile 3 aktif proje olabilmeli');

    // 6. Sessiz aktif proje "Parka al" tıklaması
    saved = null;
    await act(async () => {
      host.querySelector('[data-park-stale="demo-project-term"]').click();
      await new Promise((r) => setTimeout(r, 20));
    });
    assert.equal(saved.find((p) => p.id === 'demo-project-term').status, 'parked');

    await act(async () => root.unmount());
  } finally {
    cleanup();
  }
});

test('ProjectsView takas yarışları: diyalog açıkken liste değişirse bayat seçimle işlem yapılmaz; reddedilen tarih geri alınır', async () => {
  const { win, cleanup } = makeDomEnv();
  try {
    const { default: ProjectsView } = loadComponent('../src/projects/ProjectsView.tsx', import.meta.url);
    const { createRoot } = await import('react-dom/client');
    const host = win.document.createElement('div');
    win.document.body.appendChild(host);
    const root = createRoot(host);

    // updatedAt sırası activeProjects sıralamasını belirler: A ilk aktif, dolayısıyla diyalogda varsayılan park adayı.
    const A = createProject('A', NOW + 3, 'pa', { status: 'active' });
    const B = createProject('B', NOW + 2, 'pb', { status: 'active' });
    const C = createProject('C', NOW + 1, 'pc', { status: 'idea' });
    const D = createProject('D', NOW, 'pd', { status: 'parked' });

    let saved = null;
    const render = (projects) =>
      act(async () => {
        root.render(
          createElement(ProjectsView, {
            projects,
            wipLimit: 2,
            nowMs: NOW,
            inventoryClient: createMemoryInventoryClient(() => demoInventory(NOW)),
            initialInventory: demoInventory(NOW),
            initialSelectedId: 'pc',
            onSaveProjects: async (next) => {
              saved = next;
              return true;
            },
          }),
        );
      });
    const dialog = () => host.querySelector('[data-testid="wip-swap-dialog"]');
    const pickedPark = () => dialog()?.querySelector('input[type="radio"]:checked')?.value ?? null;
    const openSwap = async () => {
      const select = host.querySelector('[data-testid="project-status-select"]');
      await act(async () => {
        Object.getOwnPropertyDescriptor(win.HTMLSelectElement.prototype, 'value').set.call(select, 'active');
        select.dispatchEvent(new win.Event('change', { bubbles: true }));
      });
      assert.ok(dialog(), 'WIP doluyken takas diyalogu açılmalı');
    };
    const confirmSwap = () =>
      act(async () => {
        dialog().querySelector('[data-testid="wip-swap-confirm"]').click();
        await new Promise((r) => setTimeout(r, 20));
      });
    const byId = (list, id) => list.find((p) => p.id === id);

    // 1. Seçili park adayı başka cihazda "done" oldu, sınır hâlâ dolu (B + D aktif).
    await render([A, B, C, D]);
    await openSwap();
    assert.equal(pickedPark(), 'pa');
    await render([{ ...A, status: 'done' }, B, C, { ...D, status: 'active' }]);
    const repicked = pickedPark();
    assert.ok(repicked === 'pb' || repicked === 'pd', `seçim güncel aktif projeye kaymalı, gelen: ${repicked}`);
    await confirmSwap();
    assert.ok(saved, 'takas kaydedilmeli');
    assert.equal(byId(saved, 'pa').status, 'done', 'biten proje yeniden parka alınmamalı');
    assert.equal(byId(saved, 'pc').status, 'active');
    assert.equal(byId(saved, repicked).status, 'parked');
    assert.equal(saved.filter((p) => p.status === 'active').length, 2, 'WIP sınırı aşılmamalı');
    assert.equal(dialog(), null);

    // 2. Diyalog açıkken sınır artık dolu değil (A parka alındı): park yapılmadan yalnızca hedef aktifleşir.
    saved = null;
    await render([A, B, C, D]);
    await openSwap();
    await render([{ ...A, status: 'parked' }, B, C, D]);
    assert.equal(pickedPark(), 'pb');
    await confirmSwap();
    assert.ok(saved, 'aktifleştirme kaydedilmeli');
    assert.equal(byId(saved, 'pc').status, 'active');
    assert.equal(byId(saved, 'pb').status, 'active', 'sınır boşken başka proje parka alınmamalı');
    assert.equal(byId(saved, 'pb').parkNote, undefined);
    assert.equal(byId(saved, 'pa').status, 'parked');

    // 3. Hedef proje diyalog açıkken silindi: diyalog kapanır, hiçbir şey kaydedilmez.
    saved = null;
    await render([A, B, C, D]);
    await openSwap();
    await render([A, B, D]);
    assert.equal(dialog(), null, 'hedef silinince diyalog kapanmalı');
    assert.equal(saved, null);

    // 4. Şemanın reddettiği teslim tarihi (2000–2100 dışı) kayıtlı değere geri döner.
    await render([A, B, C, D]);
    const dueInput = host.querySelector('[data-testid="project-due-input"]');
    assert.equal(dueInput.getAttribute('min'), '2000-01-01');
    assert.equal(dueInput.getAttribute('max'), '2100-12-31');
    await act(async () => {
      Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value').set.call(dueInput, '2150-01-01');
      dueInput.dispatchEvent(new win.Event('input', { bubbles: true }));
    });
    await act(async () => {
      dueInput.dispatchEvent(new win.FocusEvent('focusout', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 20));
    });
    assert.equal(saved, null, 'geçersiz tarih kaydedilmemeli');
    assert.ok(host.querySelector('[role="alert"]'), 'hata bandı görünmeli');
    assert.equal(host.querySelector('[data-testid="project-due-input"]').value, '', 'alan kayıtlı değere dönmeli');

    await act(async () => root.unmount());
  } finally {
    cleanup();
  }
});

test('nav-prefs showLowStock tercihi ve SettingsView görünürlük anahtarı', () => {
  const store = new Map();
  const storage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, v); },
  };
  assert.equal(readShowLowStock(storage), true, 'varsayılan açık olmalı');
  writeShowLowStock(false, storage);
  assert.equal(store.get(SHOW_LOW_STOCK_KEY), '0');
  assert.equal(readShowLowStock(storage), false);
  writeShowLowStock(true, storage);
  assert.equal(store.get(SHOW_LOW_STOCK_KEY), '1');
  assert.equal(readShowLowStock(storage), true);
  assert.equal(readShowLowStock(null), true);
  // Depolama erişimi hata fırlatırsa (ör. gizli mod kısıtı) varsayılan açık kalır, yazma sessizce yutulur.
  const throwing = {
    getItem: () => { throw Error('SecurityError'); },
    setItem: () => { throw Error('QuotaExceededError'); },
  };
  assert.equal(readShowLowStock(throwing), true);
  assert.doesNotThrow(() => writeShowLowStock(false, throwing));

  const { default: SettingsView } = loadComponent('../src/components/SettingsView.tsx', import.meta.url);
  const html = renderToStaticMarkup(
    createElement(SettingsView, {
      state: demoState(),
      revision: 1,
      demo: true,
      saving: false,
      syncError: '',
      syncLabel: '',
      exportData: () => {},
      logout: () => {},
      onEditActivities: () => {},
      showHabits: false,
      onToggleShowHabits: () => {},
      showLowStock: false,
      onToggleShowLowStock: () => {},
      reload: async () => true,
    }),
  );
  assert.match(html, /data-testid="settings-toggle-low-stock"/);
  assert.match(html, /Günüm ekranında Azalan parçalar kartını göster/);
});

test('demoState yeni proje alanları ve WIP ile stateSchema doğrulamasından geçer', () => {
  const s = demoState();
  assert.equal(stateSchema.safeParse(s).success, true);
  assert.ok(s.projects.some((p) => p.status === 'parked'));
  assert.ok(s.projects.some((p) => p.status === 'idea'));
});

// ── Proje ↔ Not alanı çift yönlü 1:1 bağ (arayüz) ───────────────────────────────────────
const LINK_SPACES = [
  { id: 'demo-space-sera', name: 'Akıllı Sera', code: 'SERA', color: '#3c8c6c', archived: false },
  { id: 'sp-free', name: 'Boş Alan', code: 'BOS', color: '#6c7be4', archived: false },
];

test('ProjectsView SSR: hiç alan yokken bile "+ Not alanı oluştur" ve yeni proje formunda kapalı "Not alanı da oluştur"', () => {
  const { default: ProjectsView } = loadComponent('../src/projects/ProjectsView.tsx', import.meta.url);
  const base = {
    projects: demoProjects(NOW).map((p) => ({ ...p, spaceId: undefined })),
    wipLimit: 2,
    nowMs: NOW,
    inventoryClient: createMemoryInventoryClient(() => demoInventory(NOW)),
    initialInventory: demoInventory(NOW),
    initialSelectedId: 'demo-project-calc',
    onSaveProjects: async () => true,
  };
  const html = renderToStaticMarkup(
    createElement(ProjectsView, { ...base, projectSpaces: [], onSaveProjectsAndSpaces: async () => true }),
  );
  assert.match(html, /data-testid="project-space-row"/);
  assert.match(html, /data-testid="project-create-space"[^>]*>.*Not alanı oluştur/);
  assert.doesNotMatch(html, /data-testid="project-space-select"/);
  assert.doesNotMatch(html, /project-create-with-space/, 'oluşturma formu kapalı başlar');
  // Proje yokken form açıktır: onay kutusu görünür ve kapalıdır.
  const first = renderToStaticMarkup(
    createElement(ProjectsView, { ...base, projects: [], projectSpaces: [], onSaveProjectsAndSpaces: async () => true }),
  );
  assert.match(first, /<input type="checkbox"[^>]*data-testid="project-create-with-space"/);
  assert.doesNotMatch(first, /data-testid="project-create-with-space"[^>]*checked/);
  assert.match(first, /Not alanı da oluştur/);

  // Geri çağrı yoksa oluşturma kontrolleri gizli; satır yine görünür.
  const plain = renderToStaticMarkup(createElement(ProjectsView, { ...base, projectSpaces: [] }));
  assert.match(plain, /data-testid="project-space-row"/);
  assert.doesNotMatch(plain, /project-create-space/);
  const plainFirst = renderToStaticMarkup(createElement(ProjectsView, { ...base, projects: [], projectSpaces: [] }));
  assert.match(plainFirst, /class="projects-new"/);
  assert.doesNotMatch(plainFirst, /project-create-with-space/);

  // Bağlı alan varsa "+ Not alanı oluştur" yerine "notlarını aç"; başka projeye bağlı alan etikette belirtilir.
  const linked = renderToStaticMarkup(
    createElement(ProjectsView, {
      ...base,
      projects: demoProjects(NOW),
      initialSelectedId: 'demo-project-calc',
      projectSpaces: LINK_SPACES,
      onOpenNotes: () => {},
      onSaveProjectsAndSpaces: async () => true,
    }),
  );
  assert.match(linked, /SERA · Akıllı Sera \(Akıllı Sera projesine bağlı\)|SERA · Akıllı Sera \([^)]*projesine bağlı\)/);
  assert.match(linked, /data-testid="project-create-space"/, 'calc projesinin bağlı alanı yok');
  const seraHtml = renderToStaticMarkup(
    createElement(ProjectsView, {
      ...base,
      projects: demoProjects(NOW),
      initialSelectedId: 'demo-project-sera',
      projectSpaces: LINK_SPACES,
      onOpenNotes: () => {},
      onSaveProjectsAndSpaces: async () => true,
    }),
  );
  assert.match(seraHtml, /data-testid="project-open-notes"/);
  assert.doesNotMatch(seraHtml, /data-testid="project-create-space"/);
});

test('ProjectsView etkileşim: tek tıkla not alanı, proje+alan birlikte oluşturma ve başka projeye bağlı alanı 1:1 taşıma', async () => {
  const { win, cleanup } = makeDomEnv();
  try {
    const { default: ProjectsView } = loadComponent('../src/projects/ProjectsView.tsx', import.meta.url);
    const { createRoot } = await import('react-dom/client');
    const host = win.document.createElement('div');
    win.document.body.appendChild(host);
    const root = createRoot(host);
    let projects = demoProjects(NOW);
    let spaces = [...LINK_SPACES];
    const calls = [];
    const render = () =>
      act(async () => {
        root.render(
          createElement(ProjectsView, {
            projects,
            wipLimit: 2,
            nowMs: NOW,
            inventoryClient: createMemoryInventoryClient(() => demoInventory(NOW)),
            initialInventory: demoInventory(NOW),
            initialSelectedId: 'demo-project-calc',
            projectSpaces: spaces,
            onSaveProjects: async (next, message) => {
              calls.push({ kind: 'projects', message });
              projects = next;
              return true;
            },
            onSaveProjectsAndSpaces: async (nextProjects, nextSpaces, message) => {
              calls.push({ kind: 'both', message });
              projects = nextProjects;
              spaces = nextSpaces;
              return true;
            },
          }),
        );
      });
    const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    await render();

    // 1. Tek tıkla not alanı: proje adı + türetilmiş kod + kullanılmayan renk, atomik kayıt.
    await act(async () => {
      host.querySelector('[data-testid="project-create-space"]').dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    });
    await flush();
    assert.equal(calls.at(-1).kind, 'both');
    const calc = projects.find((p) => p.id === 'demo-project-calc');
    const created = spaces.find((s) => s.id === calc.spaceId);
    assert.ok(created, 'proje yeni alana bağlanmalı');
    assert.equal(created.name, calc.name);
    assert.ok(created.code.length >= 1 && created.code.length <= 12);
    assert.ok(!LINK_SPACES.some((s) => s.color === created.color), 'kullanılmayan renk seçilmeli');
    await render();
    assert.equal(host.querySelector('[data-testid="project-create-space"]'), null);

    // 2. Başka projeye (sera) bağlı alanı seçmek bağı bu projeye taşır.
    const select = host.querySelector('[data-testid="project-space-select"]');
    await act(async () => {
      Object.getOwnPropertyDescriptor(win.HTMLSelectElement.prototype, 'value').set.call(select, 'demo-space-sera');
      select.dispatchEvent(new win.Event('change', { bubbles: true }));
    });
    await flush();
    assert.equal(projects.find((p) => p.id === 'demo-project-calc').spaceId, 'demo-space-sera');
    assert.equal(projects.find((p) => p.id === 'demo-project-sera').spaceId, undefined);
    await render();

    // 3. Yeni proje + "Not alanı da oluştur" → tek atomik kayıt; onay kutusu sonra kapanır.
    const openForm = () =>
      act(async () => {
        host.querySelector('[data-testid="project-new-toggle"]').dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
      });
    await openForm();
    const nameInput = host.querySelector('.projects-new input:not([type="checkbox"])');
    const checkbox = host.querySelector('[data-testid="project-create-with-space"]');
    await act(async () => {
      Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value').set.call(nameInput, 'Işık Sensörü');
      nameInput.dispatchEvent(new win.Event('input', { bubbles: true }));
      checkbox.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    });
    assert.equal(checkbox.checked, true);
    const before = calls.length;
    await act(async () => {
      host.querySelector('.projects-new').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
    });
    await flush();
    assert.equal(calls.length, before + 1);
    assert.equal(calls.at(-1).kind, 'both');
    const newProject = projects.find((p) => p.name === 'Işık Sensörü');
    assert.ok(newProject);
    assert.equal(newProject.status, 'idea', 'WIP limiti doluyken Fikir açılır');
    const newSpace = spaces.find((s) => s.id === newProject.spaceId);
    assert.equal(newSpace.code, 'IS');
    await render();
    assert.equal(host.querySelector('.projects-new'), null, 'kayıttan sonra form kapanır');
    await openForm();
    assert.equal(host.querySelector('[data-testid="project-create-with-space"]').checked, false);

    await act(async () => root.unmount());
  } finally {
    cleanup();
  }
});

test('ProjectSpaceManager: bağlı proje rozeti, oluşturmada proje seçici + kapalı "yeni proje" kutusu, düzenlemede bağ', async () => {
  const { default: ProjectSpaceManager } = loadComponent('../src/notes/ProjectSpaceManager.tsx', import.meta.url);
  const projects = demoProjects(NOW);
  const html = renderToStaticMarkup(
    createElement(ProjectSpaceManager, {
      projectSpaces: LINK_SPACES,
      spaceCounts: {},
      selectedSpaceKey: null,
      busy: false,
      onSelectSpace: () => {},
      onAction: async () => true,
      projects,
      onOpenProject: () => {},
    }),
  );
  assert.match(html, /data-testid="space-project-badge-demo-space-sera"/);
  assert.doesNotMatch(html, /space-project-badge-sp-free/);

  const { win, cleanup } = makeDomEnv();
  try {
    const { createRoot } = await import('react-dom/client');
    const host = win.document.createElement('div');
    win.document.body.appendChild(host);
    const root = createRoot(host);
    const actions = [];
    let opened = null;
    const render = (props = {}) =>
      act(async () => {
        root.render(
          createElement(ProjectSpaceManager, {
            projectSpaces: LINK_SPACES,
            spaceCounts: {},
            selectedSpaceKey: null,
            busy: false,
            onSelectSpace: () => {},
            onAction: async (action) => {
              actions.push(action);
              return true;
            },
            projects,
            onOpenProject: (id) => {
              opened = id;
            },
            ...props,
          }),
        );
      });
    const click = (el) => act(async () => { el.dispatchEvent(new win.MouseEvent('click', { bubbles: true })); });
    const setValue = (el, proto, value, type = 'input') =>
      act(async () => {
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
        el.dispatchEvent(new win.Event(type, { bubbles: true }));
      });
    const submit = () =>
      act(async () => {
        host.querySelector('form.notes-space-form').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 5));
      });

    await render();
    await click(host.querySelector('[data-testid="space-project-badge-demo-space-sera"]'));
    assert.equal(opened, 'demo-project-sera');

    // Oluşturma: proje seçici + varsayılan kapalı kutu; işaretleyince seçici pasifleşir.
    await click([...host.querySelectorAll('button')].find((b) => b.textContent.includes('Yeni proje alanı')));
    const select = host.querySelector('[data-testid="space-linked-project"]');
    assert.ok(select);
    assert.match(select.innerHTML, /Akıllı Sera alanına bağlı/);
    const box = host.querySelector('[data-testid="space-create-project"]');
    assert.equal(box.checked, false);
    const [nameInput, codeInput] = host.querySelectorAll('.notes-space-form input[type="text"]');
    await setValue(nameInput, win.HTMLInputElement.prototype, 'Drone');
    await setValue(codeInput, win.HTMLInputElement.prototype, 'DRN');
    await click(box);
    assert.equal(host.querySelector('[data-testid="space-linked-project"]').disabled, true);
    await submit();
    assert.equal(actions.at(-1).type, 'create');
    assert.equal(actions.at(-1).createProject, true);

    // Oluşturma + mevcut projeye bağla.
    await click([...host.querySelectorAll('button')].find((b) => b.textContent.includes('Yeni proje alanı')));
    const [n2, c2] = host.querySelectorAll('.notes-space-form input[type="text"]');
    await setValue(n2, win.HTMLInputElement.prototype, 'Hesap');
    await setValue(c2, win.HTMLInputElement.prototype, 'HSP');
    await setValue(host.querySelector('[data-testid="space-linked-project"]'), win.HTMLSelectElement.prototype, 'demo-project-calc', 'change');
    await submit();
    assert.equal(actions.at(-1).linkedProjectId, 'demo-project-calc');
    assert.equal(actions.at(-1).createProject, undefined);

    await act(async () => root.unmount());

    // Düzenleme kipinde doğrudan açılış (initialEditSpaceId): bağsız alanda "+ Proje oluştur" tek tık.
    const root2 = createRoot(host);
    await act(async () => {
      root2.render(
        createElement(ProjectSpaceManager, {
          projectSpaces: LINK_SPACES,
          spaceCounts: {},
          selectedSpaceKey: null,
          busy: false,
          onSelectSpace: () => {},
          onAction: async (action) => {
            actions.push(action);
            return true;
          },
          projects,
          initialEditSpaceId: 'sp-free',
        }),
      );
    });
    assert.equal(host.querySelector('[data-testid="space-linked-project"]').value, '');
    await click(host.querySelector('[data-testid="space-create-project-now"]'));
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    assert.deepEqual(
      { type: actions.at(-1).type, id: actions.at(-1).id, createProject: actions.at(-1).createProject },
      { type: 'edit', id: 'sp-free', createProject: true },
    );
    await act(async () => root2.unmount());

    // Bağlı alanın düzenlemesi: mevcut proje seçili gelir; "Bağlı değil" bağı koparır.
    const root3 = createRoot(host);
    await act(async () => {
      root3.render(
        createElement(ProjectSpaceManager, {
          projectSpaces: LINK_SPACES,
          spaceCounts: {},
          selectedSpaceKey: null,
          busy: false,
          onSelectSpace: () => {},
          onAction: async (action) => {
            actions.push(action);
            return true;
          },
          projects,
          initialEditSpaceId: 'demo-space-sera',
        }),
      );
    });
    assert.equal(host.querySelector('[data-testid="space-linked-project"]').value, 'demo-project-sera');
    assert.equal(host.querySelector('[data-testid="space-create-project-now"]'), null);
    await setValue(host.querySelector('[data-testid="space-linked-project"]'), win.HTMLSelectElement.prototype, '', 'change');
    await submit();
    assert.equal(actions.at(-1).linkedProjectId, null);
    await act(async () => root3.unmount());
  } finally {
    cleanup();
  }
});

test('NotesView: seçili proje alanında "«Proje» projesini aç" / bağsız alanda "Projeye bağla" düzenleme kipini açar', async () => {
  const { win, cleanup } = makeDomEnv();
  try {
    const { default: NotesView } = loadComponent('../src/notes/NotesView.tsx', import.meta.url, {
      './NoteEditor': { default: () => null },
    });
    const { createRoot } = await import('react-dom/client');
    const host = win.document.createElement('div');
    win.document.body.appendChild(host);
    const root = createRoot(host);
    let opened = null;
    const render = (spaceKey, nonce, extra = {}) =>
      act(async () => {
        root.render(
          createElement(NotesView, {
            demo: true,
            projectSpaces: LINK_SPACES,
            initialNotes: [],
            projects: demoProjects(NOW),
            onOpenProject: (id) => {
              opened = id;
            },
            onProjectSpaceAction: async () => true,
            focusSpace: { key: spaceKey, nonce },
            ...extra,
          }),
        );
        await new Promise((r) => setTimeout(r, 10));
      });

    await render('project:demo-space-sera', 1);
    const openBtn = host.querySelector('[data-testid="notes-open-linked-project"]');
    assert.ok(openBtn);
    assert.match(openBtn.textContent, /«.+» projesini aç/);
    assert.equal(host.querySelector('[data-testid="notes-link-project"]'), null);
    await act(async () => openBtn.dispatchEvent(new win.MouseEvent('click', { bubbles: true })));
    assert.equal(opened, 'demo-project-sera');

    await render('project:sp-free', 2);
    assert.equal(host.querySelector('[data-testid="notes-open-linked-project"]'), null);
    const linkBtn = host.querySelector('[data-testid="notes-link-project"]');
    assert.ok(linkBtn);
    await act(async () => {
      linkBtn.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 5));
    });
    const dialog = host.querySelector('[data-testid="project-spaces-dialog"]');
    assert.ok(dialog, 'Alan Yöneticisi açılmalı');
    assert.ok(dialog.querySelector('form.notes-space-form'), 'doğrudan düzenleme formuyla açılmalı');
    assert.equal(dialog.querySelector('form.notes-space-form input[type="text"]').value, 'Boş Alan');
    assert.ok(dialog.querySelector('[data-testid="space-create-project-now"]'));

    // Salt-okunur (çevrimdışı): bağlama devre dışı, bağlı projeye gezinme açık.
    await render('project:sp-free', 3, { onProjectSpaceAction: undefined });
    assert.equal(host.querySelector('[data-testid="notes-link-project"]').disabled, true);
    await render('project:demo-space-sera', 4, { onProjectSpaceAction: undefined });
    assert.equal(host.querySelector('[data-testid="notes-open-linked-project"]').disabled, false);

    await act(async () => root.unmount());
  } finally {
    cleanup();
  }
});

test('ProjectsView: tamamlanmış/arşivli projeye doğrudan açılışta sol liste sekmesi ayrıntıyla uyumlu başlar', () => {
  const { default: ProjectsView } = loadComponent('../src/projects/ProjectsView.tsx', import.meta.url);
  const projects = [
    ...demoProjects(NOW),
    { ...createProject('Bitmiş Proje', NOW, 'p-done', { status: 'done' }) },
    { ...createProject('Rafa Kalkan', NOW, 'p-arch', { status: 'archived' }) },
  ];
  const render = (initialSelectedId) =>
    renderToStaticMarkup(
      createElement(ProjectsView, {
        projects,
        wipLimit: 2,
        nowMs: NOW,
        inventoryClient: createMemoryInventoryClient(() => demoInventory(NOW)),
        initialInventory: demoInventory(NOW),
        initialSelectedId,
        onSaveProjects: async () => true,
      }),
    );
  const activeTab = (html) => html.match(/aria-pressed="true"[^>]*data-view-tab="(\w+)"/)?.[1];

  const done = render('p-done');
  assert.equal(activeTab(done), 'done');
  assert.match(done, /aria-label="Bitmiş Proje"/);
  const archived = render('p-arch');
  assert.equal(activeTab(archived), 'archived');
  assert.match(archived, /aria-label="Rafa Kalkan"/);
  assert.equal(activeTab(render('demo-project-calc')), 'open');
  assert.equal(activeTab(render(null)), 'open');
  assert.equal(activeTab(render('yok')), 'open');
});
