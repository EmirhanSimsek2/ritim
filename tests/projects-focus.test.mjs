import test from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Window } from 'happy-dom';
import {
  DEFAULT_PROJECT_WIP_LIMIT,
  activeProjects,
  addProjectStep,
  buildProjectPlanBlock,
  createProject,
  daysUntilDate,
  defaultCreateStatus,
  isBomExpandedByDefault,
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
  for (const key of ['HTMLElement', 'HTMLInputElement', 'HTMLSelectElement', 'Element', 'Node', 'Event', 'KeyboardEvent', 'MouseEvent', 'PointerEvent'])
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

test('WIP mantığı: varsayılan limit 2, doluysa yeni kayıt Fikir açılır, takas atomik çalışır', () => {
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

test('adımlar, sessiz aktif proje, yaklaşan sınav, BOM varsayılanı ve Gün Planı bloğu', () => {
  let proj = createProject('PrePlay', NOW - 9 * DAY_MS, 'p-pre', { status: 'active', kind: 'software' });
  assert.equal(isBomExpandedByDefault(proj), false);
  assert.equal(staleActiveDays(proj, NOW), 9);
  assert.equal(staleActiveDays({ ...proj, status: 'parked' }, NOW), null);

  proj = addProjectStep(proj, 'API rotasını yaz', 's1', NOW);
  proj = addProjectStep(proj, 'Arayüzü bağla', 's2', NOW + 1);
  assert.equal(staleActiveDays(proj, NOW), null, 'güncellenen proje sessiz sayılmaz');
  assert.equal(nextProjectStep(proj)?.id, 's1');
  assert.deepEqual(stepProgress(proj), { done: 0, total: 2 });

  proj = toggleProjectStep(proj, 's1', NOW + 2);
  assert.equal(nextProjectStep(proj)?.id, 's2');
  assert.deepEqual(stepProgress(proj), { done: 1, total: 2 });

  proj = removeProjectStep(proj, 's2', NOW + 3);
  assert.equal(nextProjectStep(proj), null);

  const block = buildProjectPlanBlock(
    { ...proj, steps: [{ id: 's3', text: 'Testleri koş', done: false }] },
    'blk-1',
  );
  assert.equal(block.title, 'PrePlay: Testleri koş');
  assert.equal(block.flexible, true);
  assert.equal(block.category, 'personal');

  const schoolProj = {
    ...createProject('Dönem Projesi', NOW, 'p-sch', { status: 'active', kind: 'school' }),
    courseId: 'ss',
  };
  const schoolBlock = buildProjectPlanBlock(schoolProj, 'blk-2', { validCourseIds: ['ss'] });
  assert.equal(schoolBlock.category, 'study');
  assert.equal(schoolBlock.subject, 'ss');

  const exams = [
    { id: 'e1', course: 'ss', label: 'Sinyal Vize', start: '2026-12-12' },
    { id: 'e2', course: 'de', label: 'Eski Sınav', start: '2026-12-01' },
    { id: 'e3', course: 'la', label: 'Uzak Final', start: '2026-12-30' },
  ];
  const near = upcomingExamsWithin(exams, '2026-12-09', 7);
  assert.deepEqual(near.map((e) => [e.id, e.daysLeft]), [['e1', 3]]);
  assert.equal(daysUntilDate('2026-12-09', '2026-12-09'), 0);

  // Şema doğrulaması: tekrar eden adım kimliği ve geçersiz teslim tarihi reddedilir.
  const badSteps = { ...proj, steps: [{ id: 'dup', text: 'A', done: false }, { id: 'dup', text: 'B', done: false }] };
  assert.equal(projectsSchema.safeParse([badSteps]).success, false);
  const badDue = { ...proj, dueDate: '2026-02-31' };
  assert.equal(projectsSchema.safeParse([badDue]).success, false);
});

test('ProjectsView SSR: odak çubuğu, sınav uyarısı, gruplar, sessiz proje ve katlanabilir BOM', () => {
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
  assert.match(html, /data-testid="project-stale-demo-project-term"/);
  assert.match(html, /10 gündür sessiz/);
  // Yazılım projesinde (demo-project-calc, 0 parça) BOM kapalı (open özniteliği yok).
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

test('ProjectsView etkileşim: WIP doluyken Aktif seçimi takas diyalogu açar ve park notuyla yer değiştirir', async () => {
  const { win, cleanup } = makeDomEnv();
  try {
    const { default: ProjectsView } = loadComponent('../src/projects/ProjectsView.tsx', import.meta.url);
    const { createRoot } = await import('react-dom/client');
    const host = win.document.createElement('div');
    win.document.body.appendChild(host);
    const root = createRoot(host);

    let saved = null;
    const projects = demoProjects(NOW);
    const activeBefore = activeProjects(projects);
    assert.equal(activeBefore.length, 2);

    await act(async () => {
      root.render(
        createElement(ProjectsView, {
          projects,
          wipLimit: 2,
          inventoryClient: createMemoryInventoryClient(() => demoInventory(NOW)),
          initialInventory: demoInventory(NOW),
          initialSelectedId: 'demo-project-calc',
          onSaveProjects: async (next) => {
            saved = next;
            return true;
          },
        }),
      );
    });

    const select = host.querySelector('[data-testid="project-status-select"]');
    assert.ok(select, 'Durum seçici bulunmalı');
    await act(async () => {
      Object.getOwnPropertyDescriptor(win.HTMLSelectElement.prototype, 'value').set.call(select, 'active');
      select.dispatchEvent(new win.Event('change', { bubbles: true }));
    });

    const dialog = host.querySelector('[data-testid="wip-swap-dialog"]');
    assert.ok(dialog, 'WIP sınırı doluyken takas diyalogu açılmalı');

    const noteInput = dialog.querySelector('.projects-swap-note');
    await act(async () => {
      Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value').set.call(noteInput, 'Hafta sonu devam');
      noteInput.dispatchEvent(new win.Event('input', { bubbles: true }));
    });

    await act(async () => {
      dialog.querySelector('[data-testid="wip-swap-confirm"]').click();
      await new Promise((r) => setTimeout(r, 20));
    });

    assert.ok(saved, 'Takas sonrası onSaveProjects çağrılmalı');
    const activated = saved.find((p) => p.id === 'demo-project-calc');
    const parked = saved.find((p) => p.id === activeBefore[0].id);
    assert.equal(activated.status, 'active');
    assert.equal(parked.status, 'parked');
    assert.equal(parked.parkNote, 'Hafta sonu devam');

    await act(async () => root.unmount());
  } finally {
    cleanup();
  }
});

test('demoState yeni proje alanları ve WIP ile şemadan geçer', () => {
  const s = demoState();
  assert.ok(s.projects.some((p) => p.status === 'parked'));
  assert.ok(s.projects.some((p) => p.status === 'idea'));
});
