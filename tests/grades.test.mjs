import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  IGNORE,
  canvasComponentFor,
  computeCourse,
  computeGradebook,
  gradeCourseSchema,
  gradebookSchema,
  guessKind,
  matchCanvasCourse,
} from '../src/lib/grades.ts';
import { syllabusGradebook } from '../src/lib/grades-seed.ts';
import { stateSchema, initialState } from '../src/lib/model.ts';

const course = (over = {}) => ({
  id: 'c1',
  code: 'MATH 165',
  name: 'Linear Algebra',
  canvasCourseId: null,
  components: [
    { id: 'q', label: 'Quiz', kind: 'quiz', weight: 25, count: 4 },
    { id: 'm', label: 'Midterm', kind: 'midterm', weight: 25, count: 1 },
    { id: 'f', label: 'Final', kind: 'final', weight: 35, count: 1 },
    { id: 'p', label: 'Project', kind: 'project', weight: 15, count: 1 },
  ],
  items: [],
  canvasMap: {},
  rules: [],
  note: '',
  unconfirmed: false,
  source: '',
  ...over,
});

const canvasItem = (id, name, score, max = 10, over = {}) => ({
  id,
  name,
  group: 'Assignments',
  score,
  max,
  excused: false,
  missing: false,
  submitted: score !== null,
  due: null,
  ...over,
});

test('computeCourse: hiç not yokken ortalama boş, notlanan ağırlık 0', () => {
  const r = computeCourse(course());
  assert.equal(r.average, null);
  assert.equal(r.gradedWeight, 0);
  assert.equal(r.totalWeight, 100);
  assert.ok(r.components.every((c) => c.pct === null && c.graded === 0));
});

test('computeCourse: ağırlıklı ortalama yalnız notlanan kısım üzerinden; adet oranı ağırlığı paylaştırır', () => {
  const r = computeCourse(
    course({
      items: [
        { id: 'i1', componentId: 'm', label: 'Midterm', score: 80, max: 100 },
        { id: 'i2', componentId: 'q', label: 'Quiz 1', score: 9, max: 10 },
        { id: 'i3', componentId: 'q', label: 'Quiz 2', score: 7, max: 10 },
        { id: 'i4', componentId: 'f', label: 'Final', score: null, max: 100 },
      ],
    }),
  );
  const quiz = r.components.find((c) => c.id === 'q');
  assert.equal(quiz.graded, 2);
  assert.equal(quiz.pct, 80);
  assert.equal(quiz.gradedWeight, 12.5); // 2 of 4 quizzes → half of 25
  assert.equal(r.gradedWeight, 37.5); // 12.5 quiz + 25 midterm; ungraded final is empty, not 0
  assert.equal(r.average, 80);
  assert.equal(r.components.find((c) => c.id === 'f').pct, null);
});

test('computeCourse: Canvas notlanmamış / muaf ögeler 0 sayılmaz; eşleştirme ve hesaba katmama uygulanır', () => {
  const c = course({ canvasMap: { 5: IGNORE, 6: 'p' } });
  const r = computeCourse(c, {
    id: 99,
    code: 'MATH165',
    name: 'Linear Algebra',
    items: [
      canvasItem('1', 'Quiz 1', 10),
      canvasItem('2', 'Quiz 2', null),
      canvasItem('3', 'Quiz 3', 0, 10, { excused: true }),
      canvasItem('4', 'Weekly reading', 5),
      canvasItem('5', 'Quiz bonus', 10),
      canvasItem('6', 'Milestone report', 6),
    ],
  });
  const quiz = r.components.find((x) => x.id === 'q');
  assert.equal(quiz.graded, 1);
  assert.equal(quiz.pct, 100);
  assert.equal(r.entries.find((e) => e.id === '4').componentId, null);
  assert.equal(r.entries.find((e) => e.id === '5').componentId, null);
  assert.equal(r.entries.find((e) => e.id === '6').componentId, 'p');
  assert.equal(r.components.find((x) => x.id === 'p').pct, 60);
  assert.equal(r.canvasCourseId, 99);
});

test('computeCourse: geçme şartları ok / fail / pending ve kalan kısımdan gereken ortalama', () => {
  const rules = [
    { kind: 'componentMin', componentId: 'f', min: 40 },
    { kind: 'overallMin', min: 50 },
  ];
  const partial = computeCourse(
    course({ rules, items: [{ id: 'i1', componentId: 'm', label: 'Midterm', score: 30, max: 100 }] }),
  );
  assert.deepEqual(partial.rules.map((r) => r.status), ['pending', 'pending']);
  // 25% graded at 30 → need (50*100 - 30*25) / 75 = 56.67 on the rest
  assert.equal(partial.neededOnRest, 56.67);

  const all = computeCourse(
    course({
      rules,
      items: [
        { id: 'a', componentId: 'm', label: 'M', score: 90, max: 100 },
        { id: 'b', componentId: 'f', label: 'F', score: 35, max: 100 },
        { id: 'c', componentId: 'p', label: 'P', score: 100, max: 100 },
        ...[1, 2, 3, 4].map((n) => ({ id: `q${n}`, componentId: 'q', label: `Q${n}`, score: 8, max: 10 })),
      ],
    }),
  );
  assert.equal(all.gradedWeight, 100);
  assert.equal(all.neededOnRest, null);
  assert.equal(all.rules[0].status, 'fail'); // final 35 < 40
  assert.equal(all.rules[1].status, 'ok');
  assert.equal(all.average, 0.25 * 80 + 0.25 * 90 + 0.35 * 35 + 0.15 * 100);
});

test('guessKind / canvasComponentFor: önce öge adı, sonra grup adı; "Final Project" projedir', () => {
  assert.equal(guessKind('Final Project'), 'project');
  assert.equal(guessKind('Final Exam'), 'final');
  assert.equal(guessKind('Ara Sınav'), 'midterm');
  assert.equal(guessKind('Lab 3 report'), 'lab');
  assert.equal(guessKind('HW2'), 'homework');
  assert.equal(guessKind('Reading'), null);
  const c = course();
  assert.equal(canvasComponentFor(c, canvasItem('1', 'Week 3', 5, 10, { group: 'Quizzes' })), 'q');
  assert.equal(canvasComponentFor(c, canvasItem('1', 'Lab 1', 5)), null); // no lab component in this course
});

test('matchCanvasCourse: kayıtlı kimlik, yoksa ders koduna göre eşleşir', () => {
  const canvas = [
    { id: 7, code: 'EE204-1', name: 'Signals', items: [] },
    { id: 8, code: '', name: 'MATH 165 Linear Algebra (Fall)', items: [] },
  ];
  assert.equal(matchCanvasCourse(course(), canvas).id, 8);
  assert.equal(matchCanvasCourse(course({ code: 'EE 204' }), canvas).id, 7);
  assert.equal(matchCanvasCourse(course({ canvasCourseId: 7 }), canvas).id, 7);
  assert.equal(matchCanvasCourse(course({ canvasCourseId: 1 }), canvas), null);
  assert.equal(matchCanvasCourse(course({ code: 'PHYS 105' }), canvas), null);
});

test('şema: ağırlık toplamı 100\'ü geçemez, silinmiş bileşene bağlı not/kural/eşleştirme reddedilir', () => {
  assert.equal(gradeCourseSchema.safeParse(course()).success, true);
  const over = course();
  over.components[0].weight = 30;
  assert.equal(gradeCourseSchema.safeParse(over).success, false);
  assert.equal(gradeCourseSchema.safeParse(course({ items: [{ id: 'x', componentId: 'zz', label: 'X', score: 1, max: 2 }] })).success, false);
  assert.equal(gradeCourseSchema.safeParse(course({ rules: [{ kind: 'componentMin', componentId: 'zz', min: 40 }] })).success, false);
  assert.equal(gradeCourseSchema.safeParse(course({ canvasMap: { 12: 'zz' } })).success, false);
  assert.equal(gradeCourseSchema.safeParse(course({ canvasMap: { 12: IGNORE, 13: 'q' } })).success, true);
  assert.equal(gradebookSchema.safeParse({ courses: [course(), course()] }).success, false);
});

test('syllabus başlangıç verisi: 6 ders, her biri %100, geçerli şema, kurallar ve doğrulanmamış MATH 207', () => {
  const book = syllabusGradebook();
  assert.equal(gradebookSchema.safeParse(book).success, true);
  assert.deepEqual(book.courses.map((c) => c.code), ['MATH 207', 'ENG 101', 'EE 101', 'MATH 165', 'MATH 261', 'EE 204']);
  for (const c of book.courses) assert.equal(computeCourse(c).totalWeight, 100, c.code);
  const byCode = Object.fromEntries(book.courses.map((c) => [c.code, c]));
  assert.equal(byCode['MATH 207'].unconfirmed, true);
  assert.ok(book.courses.filter((c) => c.code !== 'MATH 207').every((c) => !c.unconfirmed));
  assert.deepEqual(byCode['ENG 101'].rules, [{ kind: 'componentMin', componentId: 'eng-101-final', min: 50 }]);
  assert.deepEqual(byCode['EE 204'].rules, [
    { kind: 'componentMin', componentId: 'ee-204-final', min: 40 },
    { kind: 'overallMin', min: 50 },
  ]);
  assert.deepEqual(syllabusGradebook(), book); // deterministic ids → re-seeding never duplicates
});

test('stateSchema: gradebook isteğe bağlı; eski kayıtlar ve dolu not defteri geçerli', () => {
  assert.equal(stateSchema.safeParse(initialState()).success, true);
  assert.equal(stateSchema.safeParse({ ...initialState(), gradebook: syllabusGradebook() }).success, true);
  assert.equal(computeGradebook(undefined).length, 0);
});

// --- WCAG AA for the colour pairs grades.css uses, across all palettes × light/dark ---
function lum(hex) {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? [...h].map((c) => c + c).join('') : h;
  return [0, 2, 4]
    .map((i) => parseInt(full.slice(i, i + 2), 16) / 255)
    .map((s) => (s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
}
const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);

test('grades.css: metin çiftleri 7 palet × açık/koyu temada >= 4.5 kontrast sağlar', () => {
  const css = readFileSync(new URL('../src/palettes.css', import.meta.url), 'utf8');
  const blocks = [...css.matchAll(/^:root\[data-palette(?:=(\w+))?\](\[data-theme=dark\])?\{([^}]*--paper[^}]*)\}/gm)];
  assert.equal(blocks.length, 14);
  const parse = (body) => Object.fromEntries([...body.matchAll(/--([a-z-]+):(#[0-9a-fA-F]{3,6})/g)].map((m) => [m[1], m[2]]));
  const base = { light: parse(blocks.find((b) => !b[1] && !b[2])[3]), dark: parse(blocks.find((b) => !b[1] && b[2])[3]) };
  const danger = { light: '#a13e30', dark: '#f2b4a6' };
  for (const [, name, dark, body] of blocks) {
    const theme = dark ? 'dark' : 'light';
    const v = { ...base[theme], ...parse(body), 'danger-text': danger[theme] };
    for (const [fg, bg] of [
      ['ink', 'paper'],
      ['muted', 'paper'],
      ['green', 'paper'],
      ['danger-text', 'paper'],
      ['ink', 'field-bg'],
      ['muted', 'light'],
      ['green', 'field-bg'],
      ['danger-text', 'field-bg'],
    ]) {
      const r = ratio(v[fg], v[bg]);
      assert.ok(r >= 4.5, `${name ?? 'default'}/${theme}: --${fg} on --${bg} = ${r.toFixed(2)}`);
    }
  }
});
