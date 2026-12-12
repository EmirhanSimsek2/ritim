import test from 'node:test';
import assert from 'node:assert/strict';
import {
  academicSchema,
  blankAcademic,
  computeTotals,
  courseStatus,
  groupBySemester,
  latestGraded,
  letterPoints,
  prereqGraph,
  simulateGpa,
  summaryMismatches,
  LETTER_SCALE,
} from '../src/lib/academic.ts';
import { curriculumAcademic, curriculumCourses } from '../src/lib/academic-seed.ts';
import { matchSlot, mergeParsed, parseAcademicText, termLabel, termOrder } from '../src/lib/academic-parse.ts';
import { stateSchema, initialState } from '../src/lib/model.ts';

// Fixtures are made up (fake student, fake grades); only the course codes follow the public curriculum.
const withAttempts = (attempts) => {
  const a = curriculumAcademic();
  for (const c of a.courses) if (attempts[c.code]) c.attempts = attempts[c.code];
  return a;
};
const g = (term, grade) => ({ term, grade });

test('müfredat iskeleti: 1. sınıf güz → 4. sınıf bahar, hazırlık yok, şemaya uyar, EE222 ön koşulları', () => {
  const a = curriculumAcademic();
  assert.equal(academicSchema.safeParse(a).success, true);
  assert.equal(a.courses.some((c) => /^PREP|ANSUM/.test(c.code)), false);
  const sems = groupBySemester(a.courses);
  assert.equal(sems.length, 8);
  assert.deepEqual(sems.map((s) => `${s.year}${s.season[0]}`), ['1f', '1s', '2f', '2s', '3f', '3s', '4f', '4s']);
  assert.deepEqual(a.courses.find((c) => c.code === 'EE222').prereqs, ['EE221', 'ENG102']);
  assert.equal(a.courses.find((c) => c.code === 'EE4009').credit, 7.5);
  assert.equal(a.courses.find((c) => c.code === 'OHS402').credit, 0);
});

test('harf tablosu: AGÜ üçte bir ölçeği; doğrulanmayanlar işaretli; S/U/EX/W/I GANO dışı, NA = 0', () => {
  assert.equal(letterPoints('A-'), 3.67);
  assert.equal(letterPoints('D+'), 1.33);
  assert.equal(letterPoints('NA'), 0);
  assert.equal(letterPoints('S'), null);
  assert.deepEqual(LETTER_SCALE.filter((l) => !l.confirmed).map((l) => l.letter), ['A', 'B', 'C', 'D', 'W', 'I']);
});

test('durum ve GANO: AKTS ağırlıklı, son notlu deneme sayılır, alınan tekrar eski notu korur', () => {
  const a = withAttempts({
    EE101: [g('25-26 Güz', 'F'), g('26-27 Güz', null)],
    GLB101: [g('25-26 Güz', 'B')],
    MATH161: [g('25-26 Güz', 'C+')],
    ENG101: [g('25-26 Güz', 'D'), g('25-26 Yaz', 'F')],
    ENG102: [g('25-26 Bahar', 'NA')],
    MATH207: [g('26-27 Güz', null)],
    PHYS107: [g('25-26 Güz', 'W')],
  });
  const byCode = (code) => a.courses.find((c) => c.code === code);
  assert.equal(courseStatus(byCode('EE101')), 'taking');
  assert.equal(latestGraded(byCode('EE101')).grade, 'F');
  assert.equal(courseStatus(byCode('ENG101')), 'failed');
  assert.equal(courseStatus(byCode('ENG102')), 'failed');
  assert.equal(courseStatus(byCode('PHYS107')), 'notTaken');
  assert.equal(courseStatus(byCode('EE205')), 'notTaken');
  const totals = computeTotals(a.courses);
  // EE101 F 5, GLB101 B 4 (12), MATH161 C+ 7 (16.31), ENG101 F 4, ENG102 NA 4 → 28.31 / 24
  assert.equal(totals.points, 28.31);
  assert.equal(totals.gpaEcts, 24);
  assert.equal(totals.gpa, 1.18);
  assert.equal(totals.earnedCredits, 3 + 5);
  assert.equal(totals.earnedEcts, 4 + 7);
  // Total = every course with an attempt (in progress and W included): EE101, GLB101, MATH161, ENG101, ENG102, MATH207, PHYS107
  assert.equal(totals.totalCredits, 3 + 3 + 5 + 4 + 4 + 4 + 1);
});

test('özet kontrolü: tablo resmî değerleri tutturmazsa uyuşmazlık listelenir', () => {
  const a = withAttempts({ GLB101: [g('25-26 Güz', 'B')] });
  a.summary = { ...a.summary, gpa: 3, gpaEcts: 4, earnedCredits: 10 };
  assert.deepEqual(summaryMismatches(a).map((m) => m.field), ['earnedCredits']);
  assert.deepEqual(summaryMismatches(blankAcademic()), []);
});

test('simülasyon: resmî GANO üzerine değişim uygulanır; tekrar paydayı büyütmez, yeni ders büyütür', () => {
  const a = withAttempts({
    EE101: [g('25-26 Güz', 'F'), g('26-27 Güz', null)],
    GLB101: [g('25-26 Güz', 'B')],
    EE204: [g('26-27 Güz', null)],
  });
  a.summary = { ...a.summary, gpa: 2.4, gpaEcts: 10 };
  const sim = simulateGpa(a, { EE101: 'B', EE204: 'A' });
  assert.equal(sim.basis, 'official');
  // 2.4 × 10 = 24; + EE101 (3 × 5 − 0) = 15; + EE204 4 × 6 = 24 → 63 / 16
  assert.equal(sim.gpaEcts, 16);
  assert.equal(sim.gpa, 3.94);
  assert.deepEqual(sim.courses.map((c) => [c.code, c.replaces]), [['EE101', 'F'], ['EE204', null]]);

  const tableOnly = simulateGpa({ ...a, summary: blankAcademic().summary }, { EE101: 'B' });
  assert.equal(tableOnly.basis, 'table');
  assert.equal(tableOnly.base, 1.33); // (0 + 12) / 9
  assert.equal(tableOnly.gpa, 3); // (15 + 12) / 9
  // Unknown course ids and non-point letters are ignored.
  assert.deepEqual(simulateGpa(a, { NOPE: 'A', EE204: 'S' }).courses, []);
});

test('ön koşul grafiği: eksik ön koşul dersi kilitler; ters yön hangi dersin yolunu kestiğini gösterir; takenAs eşleşir', () => {
  const a = withAttempts({ EE221: [g('25-26 Bahar', 'C')], ENG102: [g('25-26 Yaz', 'F')], GLB1XX: [g('25-26 Bahar', 'B')] });
  a.courses.find((c) => c.code === 'GLB1XX').takenAs = 'GLB104';
  a.courses.find((c) => c.code === 'EE205').prereqs = ['GLB104'];
  const graph = prereqGraph(a.courses);
  assert.deepEqual(graph.get('EE222'), { missing: ['ENG102'], blocks: [] });
  assert.deepEqual(graph.get('ENG102').blocks, ['EE222']);
  assert.deepEqual(graph.get('EE221').blocks, ['EE222']);
  assert.deepEqual(graph.get('EE205').missing, []);
  assert.deepEqual(graph.get('GLB1XX').blocks, ['EE205']);
});

test('şema: aynı kod iki kez olamaz; senaryo silinmiş derse bağlanamaz; TrackerState alanı opsiyonel', () => {
  const a = curriculumAcademic();
  assert.equal(academicSchema.safeParse({ ...a, courses: [...a.courses, { ...a.courses[0], id: 'other' }] }).success, false);
  assert.equal(academicSchema.safeParse({ ...a, simulation: { GHOST: 'A' } }).success, false);
  assert.equal(stateSchema.safeParse(initialState()).success, true);
  assert.equal(stateSchema.safeParse({ ...initialState(), academic: a }).success, true);
});

const FAKE_TRANSCRIPT = `Surname
Name
ID Number
Student ID
TESTOĞLU
DENEME
98765432109
12345678901
Tel: 0 352 000 00 00
student@example.edu
2024/2025 Fall
ECOM 100 ENGLISH IN COMICS AND GRAPHIC NOVELS 2 3 S -- 0
SPEAK 100 SPEAKING 100 5 5 U -- 0
CGPA : 0,00 GPA : 0,00 TOTAL ECTS : 0 ACHIEVED ECTS : 0
2025_Prep_Exemption
PREPLA200 LANGUAGE AWARENESS 200 3 4 EX -- 0
2025/2026 Fall
EE101 INTRODUCTION TO PROGRAMMING 3 5 C 2 10
GLB101 AGU WAYS I 3 4 B 3 12
PHYS105 PHYSICS 1 FOR ELECTRICAL-ELECTRONICS ENGINEERS 4 5 F 0 0
CGPA : 1,57 GPA : 1,57 TOTAL ECTS : 14 ACHIEVED ECTS : 9
2025/2026 Spring
GLB104 AGU WAYS II 3 4 A- 3,67 14,68
TURK102 TURKISH II 2 2 B+ 3,33 6,66
EE499 SOME ELECTIVE OUTSIDE 3 5 B 3 15
2026/2027 Fall
PHYS105 PHYSICS 1 FOR ELECTRICAL-ELECTRONICS ENGINEERS 4 5 R / (PHYS105)
EE204 SIGNALS AND SYSTEMS 4 6
CGPA : 2,33 TOTAL GR : 58,34 TOTAL ECTS : 25 ACHIEVED ECTS : 20
** End of Transcript **`;

test('ayrıştırıcı (transkript): kişisel satırlar ve uzun sayılar atılır, hazırlık dersleri alınmaz, denemeler ve özet okunur', () => {
  const known = curriculumCourses().map((c) => c.code);
  const parsed = parseAcademicText(FAKE_TRANSCRIPT, known);
  assert.ok(parsed.droppedPersonal >= 5);
  assert.ok(parsed.droppedPrep >= 3);
  assert.deepEqual(parsed.summary, { gpa: 2.33, gpaEcts: 25, earnedEcts: 20 });
  const codes = parsed.courses.map((c) => c.code);
  assert.deepEqual(codes.sort(), ['EE101', 'EE204', 'EE499', 'GLB101', 'GLB104', 'PHYS105', 'TURK102']);
  assert.deepEqual(parsed.courses.find((c) => c.code === 'PHYS105').attempts, [g('25-26 Güz', 'F'), g('26-27 Güz', null)]);
  const serialized = JSON.stringify(parsed);
  for (const secret of ['98765432109', '12345678901', 'TESTOĞLU', 'DENEME', 'example.edu', '352']) {
    assert.equal(serialized.includes(secret), false, `${secret} sızdı`);
  }
});

test('birleştirme: transkript slotlara eşlenir (GLB104 → GLB1XX, TURK102 → TURK02), müfredat dışı ders "diğer" olur', () => {
  const parsed = parseAcademicText(FAKE_TRANSCRIPT, curriculumCourses().map((c) => c.code));
  const { next, changes } = mergeParsed(curriculumAcademic(), parsed);
  assert.equal(academicSchema.safeParse(next).success, true);
  const by = (code) => next.courses.find((c) => c.code === code);
  assert.equal(by('GLB1XX').takenAs, 'GLB104');
  assert.equal(by('TURK02').takenAs, 'TURK102');
  assert.equal(by('EE499').year, null);
  assert.equal(changes.find((c) => c.code === 'EE499').kind, 'add');
  assert.equal(next.summary.gpa, 2.33);
  const totals = computeTotals(next.courses);
  assert.equal(totals.gpa, 2.33);
  assert.equal(totals.gpaEcts, 25);
  assert.equal(totals.earnedEcts, 20);
  assert.deepEqual(summaryMismatches(next), []);
  // Without unmatched courses the outside course is skipped.
  const strict = mergeParsed(curriculumAcademic(), parsed, false).next;
  assert.equal(strict.courses.some((c) => c.code === 'EE499'), false);
});

const FAKE_FORM = `Öğrenci Müfredat Durum Formu
: 98765432109
: DENEME TESTOĞLU
: 12.12.2026 15:21
: 2,08
: 20 / 27
: 23 / 33
T.C.Kimlik No
0. Sınıf Güz
PREPLA100 LANGUAGE AWARENESS 100 Z 4 5
1. Sınıf Güz
EE101 INTRODUCTION TO PROGRAMMING Z 3 5 25-26G EE101 INTRODUCTION TO PROGRAMMING Z 3 5 C
GLB101 AGU WAYS Z 3 4 25-26G GLB101 AGU WAYS I Z 3 4 BMATH161 CALCULUS I FOR ELECTRICAL-ELECTRONICS ENGINEERING Z 5 7
1. Sınıf Bahar
GLB1XX GLOBAL ISSUES ELECTIVE I(1) Z 3 4 25-26B GLB104 AGU WAYS II S 3 4 A-
2. Sınıf Güz
EE204 SIGNALS AND SYSTEMS Z 4 6 26-27G EE204 SIGNALS AND SYSTEMS Z 4 6
Müfredat Dışı Alınan Dersler
 2024-2025 Bahar LANG 200 LANGUAGE AWARENESS 200 3+0 3 4 0 Z YABANCI DİLLER YÜKSE - İNGİLİZCE HAZIRLIK U`;

test('ayrıştırıcı (müfredat formu): yapışık satırlar bölünür, son deneme ve özet okunur, hazırlık atılır', () => {
  const parsed = parseAcademicText(FAKE_FORM, curriculumCourses().map((c) => c.code));
  assert.deepEqual(parsed.summary, { asOf: '2026-12-12', gpa: 2.08, earnedCredits: 20, totalCredits: 27, earnedEcts: 23, totalEcts: 33 });
  const by = (code) => parsed.courses.find((c) => c.code === code);
  assert.deepEqual(by('GLB101').attempts, [g('25-26 Güz', 'B')]);
  assert.equal(by('MATH161').year, 1);
  assert.deepEqual(by('MATH161').attempts, []);
  assert.equal(by('GLB1XX').takenAs, 'GLB104');
  assert.deepEqual(by('EE204').attempts, [g('26-27 Güz', null)]);
  assert.equal(parsed.courses.some((c) => /^PREP|LANG/.test(c.code)), false);
  assert.ok(parsed.droppedPrep >= 2);
  assert.equal(JSON.stringify(parsed).includes('TESTOĞLU'), false);
  // Form rows only fill the latest attempt; an existing history stays.
  const current = withAttempts({ EE101: [g('24-25 Güz', 'F')] });
  const { next } = mergeParsed(current, parsed);
  assert.deepEqual(next.courses.find((c) => c.code === 'EE101').attempts, [g('24-25 Güz', 'F'), g('25-26 Güz', 'C')]);
});

test('yardımcılar: dönem etiketi ve sırası, slot eşleme', () => {
  assert.equal(termLabel('2025', 'Fall'), '25-26 Güz');
  assert.equal(termLabel('2099', 'Summer'), '99-00 Yaz');
  assert.ok(termOrder('25-26 Bahar') < termOrder('25-26 Yaz'));
  assert.ok(termOrder('25-26 Yaz') < termOrder('26-27 Güz'));
  const courses = curriculumCourses();
  assert.equal(matchSlot('GLB101', courses).code, 'GLB101');
  assert.equal(matchSlot('GLB105', courses).code, 'GLB1XX');
  assert.equal(matchSlot('GLB305', courses).code, 'GLB3XX');
  assert.equal(matchSlot('HIST102', courses).code, 'HIST02');
  assert.equal(matchSlot('XYZ100', courses), null);
});
