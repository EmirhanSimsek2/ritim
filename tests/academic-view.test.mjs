import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadComponent } from './helpers/load-tsx.mjs';
import { initialState } from '../src/lib/model.ts';
import { curriculumAcademic } from '../src/lib/academic-seed.ts';
import { aguCalendar2026 } from '../src/lib/academic-calendar-seed.ts';

const { default: AcademicView } = loadComponent('../src/academic/AcademicView.tsx', import.meta.url);
const { default: AcademicCalendarCard } = loadComponent('../src/academic/AcademicCalendarCard.tsx', import.meta.url);
const { default: AcademicDatesStrip } = loadComponent('../src/academic/AcademicDatesStrip.tsx', import.meta.url);

const noop = async () => true;

// Made-up attempts (not real grades).
function filled() {
  const a = curriculumAcademic();
  const set = (code, attempts) => (a.courses.find((c) => c.code === code).attempts = attempts);
  set('EE221', [{ term: '25-26 Bahar', grade: 'B' }]);
  set('ENG102', [{ term: '25-26 Bahar', grade: 'NA' }, { term: '25-26 Yaz', grade: 'F' }]);
  set('EE101', [{ term: '25-26 Güz', grade: 'F' }, { term: '26-27 Güz', grade: null }]);
  set('EE204', [{ term: '26-27 Güz', grade: null }]);
  a.aiNotes = 'EE222’yi ENG102 yüzünden alamadım.';
  return a;
}

test('Akademik durum: boş durum müfredat yükleme düğmesini ve yapay zeka notları alanını gösterir', () => {
  const html = renderToStaticMarkup(createElement(AcademicView, { state: initialState(), demo: true, onSave: noop }));
  assert.match(html, /data-testid="academic-view"/);
  assert.match(html, /Akademik durumun henüz boş/);
  assert.match(html, /Müfredatı yükle/);
  assert.match(html, /data-testid="academic-ai-notes"/);
  assert.doesNotMatch(html, /data-testid="academic-curriculum"/);
});

test('Akademik durum: dönem dönem müfredat, kilitli EE222, yolu kesen ENG102, simülasyon ve notlar', () => {
  const html = renderToStaticMarkup(createElement(AcademicView, { state: { ...initialState(), academic: filled() }, demo: true, onSave: noop }));
  for (const label of ['1. sınıf güz', '1. sınıf bahar', '2. sınıf güz', '4. sınıf bahar']) assert.match(html, new RegExp(label));
  assert.match(html, /data-course="EE222" data-locked="1"/);
  assert.match(html, /Ön koşul eksik: ENG102/);
  assert.match(html, /data-testid="academic-blocking"/);
  assert.match(html, /<tr data-status="taking" data-course="EE101"/);
  assert.match(html, /önceki: F/);
  assert.match(html, /<tr data-status="failed" data-course="ENG102"/);
  assert.match(html, /data-testid="academic-sim"/);
  assert.match(html, /aria-label="EE204 için tahmini harf"/);
  assert.match(html, /EE222’yi ENG102 yüzünden alamadım/);
  assert.doesNotMatch(html, /PREP/);
});

test('Akademik durum: girilen resmî GANO tabloyla tutmazsa uyarı çıkar', () => {
  const a = filled();
  a.summary = { ...a.summary, gpa: 3.5, gpaEcts: 99 };
  const html = renderToStaticMarkup(createElement(AcademicView, { state: { ...initialState(), academic: a }, demo: true, onSave: noop }));
  assert.match(html, /data-testid="academic-mismatch"/);
  assert.match(html, /3,50/);
});

test('Akademik takvim kartı: boşken AGÜ takvimi düğmesi; doluyken kaynak ve dönem ayarlama düğmesi', () => {
  const empty = renderToStaticMarkup(createElement(AcademicCalendarCard, { state: initialState(), onSave: noop }));
  assert.match(empty, /Takvim boş/);
  assert.match(empty, /AGÜ 2026–27 takvimini yükle/);
  const full = renderToStaticMarkup(
    createElement(AcademicCalendarCard, { state: { ...initialState(), academicCalendar: aguCalendar2026() }, onSave: noop }),
  );
  assert.match(full, /AGÜ 2026–2027 lisans akademik takvimi/);
  assert.match(full, /Dönemleri takvimden ayarla/);
});

test('Günüm şeridi: yarım gün tatili, telafi günü ve yaklaşan tarihler', () => {
  const calendar = aguCalendar2026();
  const half = renderToStaticMarkup(createElement(AcademicDatesStrip, { calendar, date: '2026-10-28', onOpen: () => {} }));
  assert.match(half, /Bugün 13:00’den sonra dersler yok: Cumhuriyet Bayramı arifesi/);
  const makeup = renderToStaticMarkup(createElement(AcademicDatesStrip, { calendar, date: '2026-10-31', onOpen: () => {} }));
  assert.match(makeup, /Bugün telafi günü \(hangi günün dersleri olduğu seçilmedi\)/);
  const soon = renderToStaticMarkup(createElement(AcademicDatesStrip, { calendar, date: '2026-11-25', onOpen: () => {} }));
  assert.match(soon, /Dersten çekilme \(güz\)/);
  assert.match(soon, /6 gün sonra/);
  const quiet = renderToStaticMarkup(createElement(AcademicDatesStrip, { calendar, date: '2027-09-01', onOpen: () => {} }));
  assert.equal(quiet, '');
});

// iPhone regression: the curriculum table's visually hidden "Actions" header (.sr-only, position:absolute) escaped
// the horizontal scroll box, widened the layout viewport to ~630px and made Safari zoom the whole tab out.
test('Curriculum table: hidden header stays inside its scroll box (no page widening on phones)', () => {
  const html = renderToStaticMarkup(createElement(AcademicView, { state: { ...initialState(), academic: filled() }, demo: true, onSave: noop }));
  assert.match(html, /<div class="table-scroll"><table class="academic-table">[\s\S]*?class="sr-only"/);
  const css = readFileSync(new URL('../src/globals.css', import.meta.url), 'utf8');
  const rule = css.match(/\.table-scroll\{overflow:auto;([^}]*)\}/);
  assert.ok(rule, '.table-scroll scroll rule missing');
  assert.match(rule[1], /position:relative/, '.table-scroll must be a containing block for absolute children');
});

test('Curriculum table: a course in progress can be dropped; a dropped one shows F and can be undone', async () => {
  const { computeTotals, courseStatus, dropCourse, isDropped, undoDrop } = await import('../src/lib/academic.ts');
  const { academicSchema } = await import('../src/lib/academic-schema.ts');
  const before = { ...filled(), simulation: { EE101: 'B' } };
  const id = before.courses.find((c) => c.code === 'EE101').id;
  before.simulation = { [id]: 'B' };
  const view = (academic) => renderToStaticMarkup(createElement(AcademicView, { state: { ...initialState(), academic }, demo: true, onSave: noop }));
  assert.match(view(before), /aria-label="EE101 dersini bıraktım"/);
  assert.doesNotMatch(view(before), /aria-label="EE221 dersini bıraktım"/);

  const after = academicSchema.parse(dropCourse(before, id));
  const course = after.courses.find((c) => c.id === id);
  assert.deepEqual([courseStatus(course), isDropped(course), after.simulation], ['failed', true, {}]);
  // The last result was already F, so a second F does not move the GPA.
  assert.equal(computeTotals(after.courses).gpa, computeTotals(before.courses).gpa);
  assert.match(view(after), /Bıraktı \(F\)/);
  assert.match(view(after), /aria-label="EE101 dersini bırakmayı geri al"/);
  assert.deepEqual(undoDrop(after, id).courses, before.courses);
  const again = { ...course, attempts: [...course.attempts, { term: '27-28 Güz', grade: null }] };
  assert.deepEqual([isDropped(again), courseStatus(again)], [false, 'taking']);
});

test('Transcript import keeps "I dropped this course" while the course is still listed without a grade', async () => {
  const { dropCourse } = await import('../src/lib/academic.ts');
  const { mergeParsed } = await import('../src/lib/academic-parse.ts');
  const base = filled();
  const course = base.courses.find((c) => c.code === 'EE101');
  const current = dropCourse(base, course.id);
  const attempts = (list) => ({ summary: {}, courses: [{ ...course, code: 'EE101', attempts: list, fullHistory: true }] });
  const merged = (list) => mergeParsed(current, attempts(list)).next.courses.find((c) => c.id === course.id).attempts;
  const past = { term: '25-26 Güz', grade: 'F' }, left = { term: '26-27 Güz', grade: 'F', dropped: true };
  assert.deepEqual(merged([past, { term: '26-27 Güz', grade: null }]), [past, left]);
  assert.deepEqual(merged([past, { term: '26-27 Güz', grade: 'F' }]), [past, left]);
  assert.deepEqual(merged([past]), [past, left]);
  // An official result wins over the mark.
  assert.deepEqual(merged([past, { term: '26-27 Güz', grade: 'W' }]), [past, { term: '26-27 Güz', grade: 'W' }]);
});
