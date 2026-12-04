import test from 'node:test';
import assert from 'node:assert/strict';
import { noteSchema, noteText, parseInlineTags } from '../src/lib/notes.ts';

const base = () => ({
  id: 'n1', version: 1, createdAt: 1, updatedAt: 1, kind: 'note', title: 'Başlık',
  doc: { type: 'doc', content: [] }, text: '', space: null, inbox: true, tags: [],
  stage: null, priority: null, pinned: false, archived: false,
  bom: [], links: [], media: [], drawing: null,
});
const ok = (over) => noteSchema.safeParse({ ...base(), ...over }).success;

test('Geçerli not şemadan geçer; alan sınırları uygulanır', () => {
  assert.ok(ok({}));
  assert.ok(ok({ space: { type: 'course', id: 'ss' } }));
  assert.ok(ok({ space: { type: 'project', id: 'p1' } }));
  assert.equal(ok({ version: 0 }), false);
  assert.equal(ok({ kind: 'other' }), false);
  assert.equal(ok({ title: 'x'.repeat(201) }), false);
  assert.equal(ok({ space: { type: 'course', id: 'yok' } }), false);
});

test('Etiketler: küçük harf, # yok, tekrar yok, en çok 30', () => {
  assert.ok(ok({ tags: ['güç', 'islemci'] }));
  assert.equal(ok({ tags: ['Güç'] }), false);
  assert.equal(ok({ tags: ['#güç'] }), false);
  assert.equal(ok({ tags: ['a', 'a'] }), false);
  assert.equal(ok({ tags: Array.from({ length: 31 }, (_, i) => `t${i}`) }), false);
});

test('Aşama yalnızca fikir notlarında olabilir', () => {
  assert.ok(ok({ kind: 'idea', stage: 'design' }));
  assert.equal(ok({ kind: 'note', stage: 'design' }), false);
});

test('Bağlantı https, çizim <svg> kökü, doc boyutu sınırlı', () => {
  const link = (url) => ({ links: [{ id: 'l', label: '', url, kind: 'other' }] });
  assert.ok(ok(link('https://example.com/ds.pdf')));
  assert.equal(ok(link('http://example.com')), false);
  assert.equal(ok(link('javascript:alert(1)')), false);
  assert.ok(ok({ drawing: { updatedAt: 1, svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' } }));
  assert.equal(ok({ drawing: { updatedAt: 1, svg: '<div></div>' } }), false);
  assert.equal(ok({ doc: { big: 'x'.repeat(400_001) } }), false);
});

test('parseInlineTags Türkçe harfleri alır, kodu ve URL parçalarını sayar', () => {
  assert.deepEqual(parseInlineTags('Bugün #İşlemci ve #güç_kaynağı #devre-1'), ['işlemci', 'güç_kaynağı', 'devre-1']);
  assert.deepEqual(parseInlineTags('#a #A #a'), ['a']);
  assert.deepEqual(parseInlineTags('```c\n#include <stdio.h>\n``` #gerçek'), ['gerçek']);
  assert.deepEqual(parseInlineTags('`#define X` sonra #etiket'), ['etiket']);
  assert.deepEqual(parseInlineTags('https://x.com/p#bolum a#b &#39;'), []);
  assert.deepEqual(parseInlineTags('# başlık'), []);
});

test('noteText TipTap JSON’dan düz metin çıkarır', () => {
  const doc = {
    type: 'doc',
    content: [
      { type: 'heading', content: [{ type: 'text', text: 'Başlık' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'Satır' }, { type: 'hardBreak' }, { type: 'text', text: 'iki' }] },
      { type: 'bulletList', content: [
        { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'bir' }] }] },
        { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'iki' }] }] },
      ] },
      { type: 'codeBlock', content: [{ type: 'text', text: '#include <x.h>' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'kod', marks: [{ type: 'code' }] }] },
    ],
  };
  assert.equal(noteText(doc), 'Başlık\nSatır\niki\nbir\niki\n#include <x.h>\nkod');
  assert.equal(noteText(doc, { skipCode: true }), 'Başlık\nSatır\niki\nbir\niki');
});

test('noteText bozuk girdide güvenle boş döner', () => {
  for (const bad of [null, undefined, 5, 'x', [], {}, { type: 'doc', content: 'x' }, { type: 'text', text: 1 }])
    assert.equal(noteText(bad), '');
});
