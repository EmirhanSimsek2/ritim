import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSyllabusWeeks } from '../src/lib/syllabus-parse.ts';

test('English plain lines: Week N, W0N, wrapped continuation lines, junk header lines', () => {
  const sample = `
    EE 204 Signals and Systems
    Fall 2026 Course Outline
    Instructor: Prof. Example

    Week 1: Continuous-time and discrete-time signals
    Basic signal transformations and properties
    Week 2 - Linear Time-Invariant (LTI) Systems
    W03: Convolution integral and convolution sum
    W4 Fourier Series Representation of Periodic Signals
    Section 3.1 to 3.5 from Oppenheim
  `;
  assert.deepEqual(parseSyllabusWeeks(sample), [
    { week: 1, planned: 'Continuous-time and discrete-time signals Basic signal transformations and properties' },
    { week: 2, planned: 'Linear Time-Invariant (LTI) Systems' },
    { week: 3, planned: 'Convolution integral and convolution sum' },
    { week: 4, planned: 'Fourier Series Representation of Periodic Signals Section 3.1 to 3.5 from Oppenheim' },
  ]);
});

test('Turkish formats: "N. hafta", "Hafta N", "N)", "N.", "N -" with wrapped lines', () => {
  const sample = `
    Ders İzlencesi
    1. hafta: Diferansiyel denklemlere giriş
    1.2 Temel tanımlar ve sınıflandırma
    2. Hafta: Birinci mertebeden denklemler
    Hafta 3 - İkinci mertebeden sabit katsayılı denklemler
    4) Laplace dönüşümü ve özellikleri
    5. Ters Laplace dönüşümü
    12:30 ofis saati hatırlatması
  `;
  assert.deepEqual(parseSyllabusWeeks(sample), [
    { week: 1, planned: 'Diferansiyel denklemlere giriş 1.2 Temel tanımlar ve sınıflandırma' },
    { week: 2, planned: 'Birinci mertebeden denklemler' },
    { week: 3, planned: 'İkinci mertebeden sabit katsayılı denklemler' },
    { week: 4, planned: 'Laplace dönüşümü ve özellikleri' },
    { week: 5, planned: 'Ters Laplace dönüşümü 12:30 ofis saati hatırlatması' },
  ]);
});

test('Pasted tables: tab-separated (Word/PDF) and pipe-separated (Markdown)', () => {
  const tsv = [
    'Week\tDate\tTopic',
    '1\t28 Sep\tPython basics and variables',
    '2\t5 Oct\tControl flow and loops',
    '3\t12 Oct\tFunctions and recursion',
  ].join('\n');
  assert.deepEqual(parseSyllabusWeeks(tsv), [
    { week: 1, planned: '28 Sep · Python basics and variables' },
    { week: 2, planned: '5 Oct · Control flow and loops' },
    { week: 3, planned: '12 Oct · Functions and recursion' },
  ]);

  const pipes = `
    | Hafta | Konu | Kaynak |
    |---|---|---|
    | 1. Hafta | Matris işlemleri | Bölüm 1 |
    | 2. Hafta | Gauss yok etme | Bölüm 2 |
    | Week 3 | Vektör uzayları | Bölüm 3 |
  `;
  assert.deepEqual(parseSyllabusWeeks(pipes), [
    { week: 1, planned: 'Matris işlemleri · Bölüm 1' },
    { week: 2, planned: 'Gauss yok etme · Bölüm 2' },
    { week: 3, planned: 'Vektör uzayları · Bölüm 3' },
  ]);
});

test('Duplicate weeks join texts, out-of-range weeks (0, 21+) ignored, 400-char cap enforced', () => {
  const longTopic = 'A'.repeat(450);
  const sample = `
    Week 0: Orientation
    Week 2: Linear independence
    Week 2: Basis and dimension
    Week 21: Not a valid week
    Trailing line after invalid week should be ignored
    Week 5: ${longTopic}
  `;
  const parsed = parseSyllabusWeeks(sample);
  assert.equal(parsed.length, 2);
  assert.deepEqual(parsed[0], { week: 2, planned: 'Linear independence; Basis and dimension' });
  assert.equal(parsed[1].week, 5);
  assert.equal(parsed[1].planned.length, 400);
});

test('Week heading on its own line followed by topic on the next line', () => {
  const sample = `
    Week 7
    Midterm exam week
    Week 8
  `;
  assert.deepEqual(parseSyllabusWeeks(sample), [
    { week: 7, planned: 'Midterm exam week' },
  ]);
});
