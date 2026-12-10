import test from 'node:test';
import assert from 'node:assert/strict';
import { initialState } from '../src/lib/model.ts';
import { getPatch, patchSchema } from '../src/lib/patch.ts';
import {
  DEFAULT_PROJECT_SPACE_COLOR,
  PROJECT_SPACE_COLORS,
  updateProjectSpaces,
} from '../src/lib/project-spaces.ts';

test('Proje alanı palet renkleri geçerli #rrggbb biçimindedir', () => {
  assert.ok(PROJECT_SPACE_COLORS.length >= 6);
  for (const swatch of PROJECT_SPACE_COLORS) {
    assert.match(swatch.hex, /^#[0-9a-fA-F]{6}$/);
    assert.ok(swatch.label.length > 0);
  }
});

test('Proje alanı oluşturma, düzenleme, arşivleme ve arşivden çıkarma durumla uyumludur', () => {
  const base = initialState();

  const afterCreate = updateProjectSpaces(base, {
    type: 'create',
    id: 'space-sera',
    name: '  Akıllı Sera  ',
    code: ' SERA ',
    color: DEFAULT_PROJECT_SPACE_COLOR,
  });
  assert.equal(afterCreate.projectSpaces.length, 1);
  assert.deepEqual(afterCreate.projectSpaces[0], {
    id: 'space-sera',
    name: 'Akıllı Sera',
    code: 'SERA',
    color: DEFAULT_PROJECT_SPACE_COLOR,
    archived: false,
  });

  // getPatch yalnızca config.projectSpaces değişikliği üretir ve patchSchema'dan geçer.
  const patch = getPatch(base, afterCreate);
  assert.ok(patch.config);
  assert.equal(patch.entries, undefined);
  assert.equal(patch.days, undefined);
  assert.equal(patchSchema.safeParse(patch).success, true);

  const afterEdit = updateProjectSpaces(afterCreate, {
    type: 'edit',
    id: 'space-sera',
    name: 'Otomatik Sera',
    code: 'SERA2',
    color: '#6c7be4',
  });
  assert.deepEqual(afterEdit.projectSpaces[0], {
    id: 'space-sera',
    name: 'Otomatik Sera',
    code: 'SERA2',
    color: '#6c7be4',
    archived: false,
  });

  const afterArchive = updateProjectSpaces(afterEdit, {
    type: 'archive',
    id: 'space-sera',
    archived: true,
  });
  assert.equal(afterArchive.projectSpaces[0].archived, true);
  assert.equal(afterArchive.projectSpaces[0].name, 'Otomatik Sera');

  const afterRestore = updateProjectSpaces(afterArchive, {
    type: 'archive',
    id: 'space-sera',
    archived: false,
  });
  assert.equal(afterRestore.projectSpaces[0].archived, false);
});

test('Proje alanı doğrulama kuralları geçersiz girdileri ve 100 sınırını reddeder', () => {
  const base = initialState();

  assert.throws(
    () =>
      updateProjectSpaces(base, {
        type: 'create',
        name: '   ',
        code: 'SERA',
        color: DEFAULT_PROJECT_SPACE_COLOR,
      }),
    /1–60/,
  );

  assert.throws(
    () =>
      updateProjectSpaces(base, {
        type: 'create',
        name: 'A'.repeat(61),
        code: 'SERA',
        color: DEFAULT_PROJECT_SPACE_COLOR,
      }),
    /1–60/,
  );

  assert.throws(
    () =>
      updateProjectSpaces(base, {
        type: 'create',
        name: 'Test',
        code: 'UZUNKOD123456',
        color: DEFAULT_PROJECT_SPACE_COLOR,
      }),
    /1–12/,
  );

  assert.throws(
    () =>
      updateProjectSpaces(base, {
        type: 'create',
        name: 'Test',
        code: 'TST',
        color: 'red',
      }),
    /renk/,
  );

  assert.throws(
    () =>
      updateProjectSpaces(base, {
        type: 'edit',
        id: 'olmayan',
        name: 'Test',
        code: 'TST',
        color: DEFAULT_PROJECT_SPACE_COLOR,
      }),
    /artık mevcut değil/,
  );

  const one = updateProjectSpaces(base, {
    type: 'create',
    id: 'dup',
    name: 'Bir',
    code: 'B1',
    color: DEFAULT_PROJECT_SPACE_COLOR,
  });
  assert.throws(
    () =>
      updateProjectSpaces(one, {
        type: 'create',
        id: 'dup',
        name: 'İki',
        code: 'B2',
        color: DEFAULT_PROJECT_SPACE_COLOR,
      }),
    /zaten mevcut/,
  );

  const full = {
    ...base,
    projectSpaces: Array.from({ length: 100 }, (_, i) => ({
      id: `s-${i}`,
      name: `Proje ${i}`,
      code: `P${i}`,
      color: DEFAULT_PROJECT_SPACE_COLOR,
      archived: false,
    })),
  };
  assert.throws(
    () =>
      updateProjectSpaces(full, {
        type: 'create',
        name: 'Fazla',
        code: 'F1',
        color: DEFAULT_PROJECT_SPACE_COLOR,
      }),
    /100/,
  );
});

import {
  createSpaceForProject,
  deriveSpaceCode,
  pickNextSpaceColor,
} from '../src/lib/project-spaces.ts';
import { createProject, findProjectForSpace, linkProjectToSpace } from '../src/lib/projects.ts';
import { stateSchema } from '../src/lib/model.ts';

const T0 = 1_700_000_000_000;
const proj = (id, extra = {}) => ({ ...createProject(id.toUpperCase(), T0, id), ...extra });
const space = (id, color = '#3c8c6c', archived = false) => ({ id, name: id, code: id.slice(0, 4), color, archived });

test('deriveSpaceCode: baş harfler, rakamlı kelime, Türkçe büyük harf, uzun ad ve boş ad', () => {
  assert.equal(deriveSpaceCode('Akıllı Sera'), 'AS');
  assert.equal(deriveSpaceCode('ışık izleyici robot'), 'IİR');
  assert.equal(deriveSpaceCode('EE204 Dönem Projesi'), 'EE204DP');
  assert.equal(deriveSpaceCode('ritim'), 'RİTİM');
  assert.equal(deriveSpaceCode('Çağrı'), 'ÇAĞRI');
  assert.equal(deriveSpaceCode('Hesapmakinesi'), 'HESA');
  assert.equal(deriveSpaceCode('  --  '), 'PRJ');
  assert.equal(deriveSpaceCode(''), 'PRJ');
  const long = deriveSpaceCode('a b c d e f g h i j k l m n o p');
  assert.equal(long, 'ABCDEFGHİJKL');
  assert.ok(Array.from(deriveSpaceCode('X1234567890123 Y')).length <= 12);
  for (const sample of ['Akıllı Sera', 'X1234567890123 Y', '🙂 Emoji Proje', 'ü']) {
    const code = deriveSpaceCode(sample);
    assert.ok(code.length >= 1 && code.trim().length <= 12, `${sample} → ${code}`);
  }
});

test('pickNextSpaceColor: kullanılmayan ilk renk, arşivliler sayılmaz, hepsi doluysa sırayla döner', () => {
  assert.equal(pickNextSpaceColor([]), PROJECT_SPACE_COLORS[0].hex);
  assert.equal(pickNextSpaceColor([space('a', PROJECT_SPACE_COLORS[0].hex.toUpperCase())]), PROJECT_SPACE_COLORS[1].hex);
  assert.equal(pickNextSpaceColor([space('a', PROJECT_SPACE_COLORS[0].hex, true)]), PROJECT_SPACE_COLORS[0].hex);
  const full = PROJECT_SPACE_COLORS.map((swatch, i) => space(`s${i}`, swatch.hex));
  assert.equal(pickNextSpaceColor(full), PROJECT_SPACE_COLORS[full.length % PROJECT_SPACE_COLORS.length].hex);
  assert.equal(pickNextSpaceColor([...full, space('x', '#123456')]), PROJECT_SPACE_COLORS[1].hex);
});

test('linkProjectToSpace / findProjectForSpace: 1:1 taşıma, null ile koparma, değişiklik yoksa aynı dizi', () => {
  const projects = [proj('a', { spaceId: 'sp1' }), proj('b'), proj('c', { spaceId: 'sp2' })];
  const moved = linkProjectToSpace(projects, 'b', 'sp1', T0 + 5);
  assert.equal(moved.find((p) => p.id === 'a').spaceId, undefined);
  assert.equal('spaceId' in moved.find((p) => p.id === 'a'), false, 'eski bağ alanı silinir');
  assert.equal(moved.find((p) => p.id === 'a').updatedAt, T0 + 5);
  assert.equal(moved.find((p) => p.id === 'b').spaceId, 'sp1');
  assert.equal(moved.find((p) => p.id === 'c'), projects[2], 'ilgisiz proje aynı nesne kalır');
  assert.equal(findProjectForSpace(moved, 'sp1').id, 'b');

  assert.equal(linkProjectToSpace(moved, 'b', 'sp1', T0 + 9), moved, 'aynı bağ yeniden yazılmaz');
  const cut = linkProjectToSpace(moved, null, 'sp1', T0 + 9);
  assert.equal(findProjectForSpace(cut, 'sp1'), null);
  assert.equal(linkProjectToSpace(cut, null, 'sp1', T0 + 10), cut);

  // Proje yeni alana geçince eski alanı kendiliğinden boşalır (tek spaceId alanı).
  const switched = linkProjectToSpace(projects, 'a', 'sp3', T0 + 1);
  assert.equal(findProjectForSpace(switched, 'sp1'), null);
  assert.equal(findProjectForSpace(switched, 'sp3').id, 'a');

  // Eski verideki çift bağ: arşivli olmayan önce, sonra en son güncellenen.
  const legacy = [
    proj('old', { spaceId: 'sp9', status: 'archived', updatedAt: T0 + 100 }),
    proj('mid', { spaceId: 'sp9', updatedAt: T0 + 10 }),
    proj('new', { spaceId: 'sp9', updatedAt: T0 + 20 }),
  ];
  assert.equal(findProjectForSpace(legacy, 'sp9').id, 'new');
  assert.equal(findProjectForSpace([legacy[0]], 'sp9').id, 'old');
});

test('createSpaceForProject: proje adı + türetilmiş kod/renkle alan oluşturur ve atomik bağlar', () => {
  const projects = [proj('p1', { name: 'Akıllı Sera' }), proj('p2', { spaceId: 'sp-x' })];
  const spaces = [space('sp-x', PROJECT_SPACE_COLORS[0].hex)];
  const result = createSpaceForProject(projects, spaces, 'p1', T0 + 3, 'sp-new');
  assert.deepEqual(result.space, {
    id: 'sp-new',
    name: 'Akıllı Sera',
    code: 'AS',
    color: PROJECT_SPACE_COLORS[1].hex,
    archived: false,
  });
  assert.equal(result.projectSpaces.length, 2);
  assert.equal(result.projects.find((p) => p.id === 'p1').spaceId, 'sp-new');
  assert.equal(result.projects.find((p) => p.id === 'p2').spaceId, 'sp-x');
  assert.throws(() => createSpaceForProject(projects, spaces, 'yok', T0), /Bu proje artık mevcut değil/);
  assert.throws(() => createSpaceForProject(projects, spaces, 'p1', T0, 'sp-x'), /zaten mevcut/);
});

test('updateProjectSpaces: alan + proje birlikte (WIP doluyken idea, boşken active), bağla/kopar, arşiv bağımsız', () => {
  const base = { ...initialState(), projectWipLimit: 1 };

  // WIP boş → yeni proje active ve alana bağlı; tek durum güncellemesi.
  const created = updateProjectSpaces(
    base,
    { type: 'create', id: 'sp-a', name: 'Robot Kol', code: 'RK', color: '#3c8c6c', createProject: true, newProjectId: 'p-a' },
    T0,
  );
  assert.equal(created.projectSpaces.length, 1);
  assert.equal(created.projects.length, 1);
  assert.deepEqual(
    { id: created.projects[0].id, name: created.projects[0].name, status: created.projects[0].status, spaceId: created.projects[0].spaceId },
    { id: 'p-a', name: 'Robot Kol', status: 'active', spaceId: 'sp-a' },
  );
  assert.equal(stateSchema.safeParse(created).success, true);
  const patch = getPatch(base, created);
  assert.ok(patch.config, 'alan + proje tek yapılandırma yamasında gider');
  assert.equal(patchSchema.safeParse(patch).success, true);

  // WIP dolu (limit 1) → ikinci proje idea olarak açılır.
  const second = updateProjectSpaces(
    created,
    { type: 'create', id: 'sp-b', name: 'Saat', code: 'SAAT', color: '#6c7be4', createProject: true, newProjectId: 'p-b' },
    T0 + 1,
  );
  assert.equal(second.projects.find((p) => p.id === 'p-b').status, 'idea');
  assert.equal(findProjectForSpace(second.projects, 'sp-b').id, 'p-b');

  // Mevcut projeye bağlayarak oluştur: 1:1 → p-a'nın eski bağı sp-a'dan sp-c'ye taşınır.
  const linked = updateProjectSpaces(
    second,
    { type: 'create', id: 'sp-c', name: 'Yeni', code: 'YN', color: '#3c8c6c', linkedProjectId: 'p-a' },
    T0 + 2,
  );
  assert.equal(findProjectForSpace(linked.projects, 'sp-c').id, 'p-a');
  assert.equal(findProjectForSpace(linked.projects, 'sp-a'), null);

  // edit: undefined dokunmaz, string başka projeye taşır, null koparır.
  const untouched = updateProjectSpaces(linked, { type: 'edit', id: 'sp-c', name: 'Yeni 2', code: 'YN', color: '#3c8c6c' }, T0 + 3);
  assert.equal(untouched.projects, linked.projects);
  const moved = updateProjectSpaces(
    linked,
    { type: 'edit', id: 'sp-c', name: 'Yeni', code: 'YN', color: '#3c8c6c', linkedProjectId: 'p-b' },
    T0 + 4,
  );
  assert.equal(findProjectForSpace(moved.projects, 'sp-c').id, 'p-b');
  assert.equal(moved.projects.find((p) => p.id === 'p-a').spaceId, undefined);
  const cut = updateProjectSpaces(
    moved,
    { type: 'edit', id: 'sp-c', name: 'Yeni', code: 'YN', color: '#3c8c6c', linkedProjectId: null },
    T0 + 5,
  );
  assert.equal(findProjectForSpace(cut.projects, 'sp-c'), null);
  assert.throws(
    () => updateProjectSpaces(cut, { type: 'edit', id: 'sp-c', name: 'Y', code: 'Y', color: '#3c8c6c', linkedProjectId: 'yok' }),
    /Bağlanacak proje artık mevcut değil/,
  );

  // Düzenlemeden "+ Proje oluştur": alan adıyla proje açılır ve bağlanır.
  const fromEdit = updateProjectSpaces(
    cut,
    { type: 'edit', id: 'sp-c', name: 'Yeni', code: 'YN', color: '#3c8c6c', createProject: true, newProjectId: 'p-c' },
    T0 + 6,
  );
  assert.equal(findProjectForSpace(fromEdit.projects, 'sp-c').id, 'p-c');
  assert.equal(fromEdit.projects.length, cut.projects.length + 1);

  // Arşivleme yaşam döngüsü bağımsız: bağlı proje ve bağ değişmez.
  const archived = updateProjectSpaces(fromEdit, { type: 'archive', id: 'sp-c', archived: true }, T0 + 7);
  assert.equal(archived.projects, fromEdit.projects);
  assert.equal(findProjectForSpace(archived.projects, 'sp-c').id, 'p-c');
});

test('Proje silme/arşivleme/yeniden adlandırma not alanını değiştirmez; silinen projenin yalnızca bağı düşer', () => {
  const state = updateProjectSpaces(
    initialState(),
    { type: 'create', id: 'sp-k', name: 'Kamera', code: 'KAM', color: '#3c8c6c', createProject: true, newProjectId: 'p-k' },
    T0,
  );
  const renamed = { ...state, projects: state.projects.map((p) => ({ ...p, name: 'Kamera v2', status: 'archived' })) };
  assert.deepEqual(renamed.projectSpaces, state.projectSpaces, 'ad değişikliği / arşiv alanı etkilemez');
  assert.equal(findProjectForSpace(renamed.projects, 'sp-k').name, 'Kamera v2');
  const deleted = { ...state, projects: [] };
  assert.deepEqual(deleted.projectSpaces, state.projectSpaces, 'proje silinince alan korunur');
  assert.equal(findProjectForSpace(deleted.projects, 'sp-k'), null);
  assert.equal(stateSchema.safeParse(deleted).success, true);
});
