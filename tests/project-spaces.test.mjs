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
