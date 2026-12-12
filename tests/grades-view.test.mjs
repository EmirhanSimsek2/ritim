import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadComponent } from './helpers/load-tsx.mjs';
import { initialState } from '../src/lib/model.ts';
import { syllabusGradebook } from '../src/lib/grades-seed.ts';
import { computeCourse } from '../src/lib/grades.ts';

const { default: GradesView } = loadComponent('../src/grades/GradesView.tsx', import.meta.url);
const { default: GradeCourseCard } = loadComponent('../src/grades/GradeCourseCard.tsx', import.meta.url);
const { default: GradeCourseEditor } = loadComponent('../src/grades/GradeCourseEditor.tsx', import.meta.url);

const noop = async () => true;

test('Not durumu: boş not defteri syllabus yükleme düğmesini gösterir; önizlemede Canvas yok', () => {
  const html = renderToStaticMarkup(createElement(GradesView, { state: initialState(), demo: true, onSave: noop }));
  assert.match(html, /data-testid="grades-view"/);
  assert.match(html, /Not defterin henüz boş/);
  assert.match(html, /Syllabus ağırlıklarını yükle/);
  assert.match(html, /Önizlemede Canvas bağlantısı yok/);
  assert.doesNotMatch(html, /Canvas&#x27;tan yenile/);
});

test('Not durumu: dolu not defteri her dersi, doğrulanmamış rozeti ve geçme şartlarını gösterir', () => {
  const html = renderToStaticMarkup(
    createElement(GradesView, { state: { ...initialState(), gradebook: syllabusGradebook() }, demo: true, onSave: noop }),
  );
  for (const code of ['MATH 207', 'ENG 101', 'EE 101', 'MATH 165', 'MATH 261', 'EE 204']) assert.match(html, new RegExp(code));
  assert.equal(html.match(/Ağırlıklar doğrulanmadı/g)?.length, 1);
  assert.match(html, /Final ≥ 40 · bekliyor/);
  assert.match(html, /Genel ≥ 50 · bekliyor/);
  assert.match(html, /Henüz not yok/);
  assert.doesNotMatch(html, /Syllabus ağırlıklarını yükle/);
});

test('Ders kartı: notlanan kısmın ortalaması, notlanmamış ögeler boş, Canvas ögesi için bileşen seçimi', () => {
  const course = syllabusGradebook().courses.find((c) => c.code === 'EE 204');
  course.items = [
    { id: 'm', componentId: 'ee-204-midterm', label: 'Midterm', score: 30, max: 100 },
    { id: 'f', componentId: 'ee-204-final', label: 'Final', score: null, max: 100 },
  ];
  const canvas = {
    id: 5,
    code: 'EE204',
    name: 'Signals',
    items: [{ id: '77', name: 'Quiz 1', group: 'Quizzes', score: 8, max: 10, excused: false, missing: false, submitted: true, due: null }],
  };
  const result = computeCourse(course, canvas);
  const html = renderToStaticMarkup(
    createElement(GradeCourseCard, { course, result, canvasCourses: [canvas], disabled: false, onSave: noop, onDelete: noop }),
  );
  assert.match(html, /data-testid="grade-average"/);
  assert.match(html, /<b>35.6<\/b>/); // (20*30 + 2.5*80) / 22.5 = 35.56, shown with one decimal
  assert.match(html, /notlanmadı/);
  assert.match(html, /aria-label="Quiz 1 için bileşen"/);
  assert.match(html, /Hesaba katma/);
  assert.match(html, /Genel şart için kalan kısımdan ortalama/);
});

test('Ders düzenleyici: bileşen satırları, Canvas ders seçimi ve geçme şartı alanları', () => {
  const course = syllabusGradebook().courses.find((c) => c.code === 'ENG 101');
  const html = renderToStaticMarkup(
    createElement(GradeCourseEditor, {
      course,
      canvasCourses: [{ id: 3, code: 'ENG101', name: 'English 101', items: [] }],
      disabled: false,
      onCancel: () => {},
      onSave: async () => {},
    }),
  );
  assert.match(html, /data-testid="grade-editor"/);
  assert.match(html, /Bileşenler · %100/);
  assert.match(html, /ENG101 · English 101/);
  assert.equal(html.match(/class="grade-comp-row"/g)?.length, 4);
  assert.match(html, /value="50"/);
});
