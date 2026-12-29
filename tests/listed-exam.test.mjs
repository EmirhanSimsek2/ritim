import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DEFAULT_COURSES } from '../src/lib/academics.ts';
import { listedExamFor, withSuggestion } from '../src/lib/listed-exam.ts';
import { suggestionButtons } from '../src/lib/mail-actions.ts';
import { examSchema } from '../src/lib/model.ts';
import { loadComponent } from './helpers/load-tsx.mjs';

const TODAY = '2026-12-29';
const exam = (id, label, start, over = {}) => ({ id, course: 'de', label, start, end: '', note: '', source: '', ...over });
const card = (title, startDate = null, over = {}) => ({
  id: 's', kind: 'exam', urgency: 'high', courseId: 'de', title, summary: '', startDate, endDate: null, startTime: null, sender: '',
  subject: '', receivedAt: 1, status: 'pending', createdAt: 1, resolvedAt: null, source: 'canvas', link: null, ...over,
});
const found = (c, exams) => listedExamFor(c, exams, TODAY)?.id ?? null;

const final = exam('final', 'Final', '2027-01-06', { time: '09:15' });
const quiz4 = exam('q4', 'Quiz 4', '2026-12-31');

test('listed exam: a post without a day finds the exam by its name', () => {
  assert.equal(found(card('Final sınavı BA09’da yapılacak'), [final, quiz4]), 'final');
  assert.equal(found(card('Quiz-4 hakkında'), [final, quiz4]), 'q4');
  assert.equal(found(card('4. quiz'), [final, quiz4]), 'q4');
  assert.equal(found(card('Haftaya quiz var'), [final, quiz4]), 'q4', 'the only quiz ahead');
  assert.equal(found(card('Sınav salonları'), [final, quiz4]), 'final', 'a quiz is not "the exam"');
  assert.equal(found(card('Duyuru', null, { subject: 'Final exam place' }), [final]), 'final');
});

test('listed exam: another exam is not mistaken for it', () => {
  assert.equal(found(card('Quiz 5'), [final, quiz4]), null);
  assert.equal(found(card('Quiz'), [quiz4, exam('q5', 'Quiz 5', '2027-01-04')]), null, 'two quizzes ahead');
  assert.equal(found(card('Midterm'), [final]), null);
  assert.equal(found(card('Make-up final'), [final]), null);
  assert.equal(found(card('Final project'), [final]), null);
  assert.equal(found(card('Final', null, { courseId: 'la' }), [final]), null);
  assert.equal(found(card('Final', null, { courseId: null }), [final]), null);
  assert.equal(found(card('Final'), [exam('old', 'Final', '2026-06-10')]), null, 'last term');
  assert.equal(found(card('Ders iptali', '2027-01-06', { kind: 'cancellation' }), [final]), null, 'names no exam');
  assert.equal(found(card('Quiz 6 Ocak', '2027-01-06'), [quiz4]), null, 'a day is not a number');
});

test('listed exam: with a day, the same day, its range or a certain name on another day', () => {
  assert.equal(found(card('Differential Equations sınavı', '2027-01-06'), [final]), 'final');
  const range = exam('r', 'Final', '2027-01-04', { end: '2027-01-08' });
  assert.equal(found(card('Final', '2027-01-06'), [range]), 'r');
  assert.equal(found(card('Final', '2027-01-06'), [range, final]), 'final', 'the exact day before its range');
  assert.equal(found(card('Final', '2027-01-08'), [final]), 'final', 'moved');
  assert.equal(found(card('Quiz 4 ertelendi', '2027-01-04', { kind: 'cancellation' }), [quiz4]), 'q4');
  assert.equal(found(card('Quiz', '2027-01-04'), [quiz4]), null, 'maybe the next quiz');
  assert.equal(found(card('Midterm 2', '2027-01-04'), [exam('m1', 'Midterm', '2026-12-30')]), null);
  assert.equal(found(card('Final', '2027-01-06'), [exam('u', 'Final', '')]), 'u', 'listed without a day');
});

test('listed exam: assignments match on their day and type', () => {
  const hw = exam('hw', 'HW 3', '2026-12-28', { end: '2027-01-04' });
  const due = (title, date) => card(title, date, { kind: 'deadline' });
  assert.equal(found(due('Ödev 3 teslimi', '2027-01-04'), [hw]), 'hw');
  assert.equal(found(due('Ödev 4', '2027-01-04'), [hw]), null);
  assert.equal(found(due('Proje raporu', '2027-01-04'), [hw]), null);
  assert.equal(found(due('Ödev', null), [hw]), null);
});

test('withSuggestion: adds the day, time and text; name, id and own note stay', () => {
  const range = exam('r', 'Final', '2027-01-04', { end: '2027-01-08', note: 'Hesap makinesi al', source: 'Syllabus' });
  const next = withSuggestion(range, card('Final Sınavı', '2027-01-06', { startTime: '09:15', summary: 'BA09 salonunda.', subject: 'Final' }));
  assert.deepEqual(next, { ...range, start: '2027-01-06', end: '', time: '09:15', note: 'BA09 salonunda.\nFinal\nHesap makinesi al' });
  assert.equal(examSchema.safeParse(next).success, true);

  const undated = withSuggestion(final, card('Final', null, { summary: 'BA09.' }));
  assert.deepEqual(undated, { ...final, note: 'BA09.' });
  assert.deepEqual(withSuggestion(undated, card('Final', null, { summary: 'BA09.' })), undated, 'the same text is not repeated');
  const long = { ...final, note: 'x'.repeat(1995) };
  const cut = withSuggestion(long, card('Final', null, { summary: 'uzun metin' }));
  assert.ok(cut.note.length <= 2000 && cut.note.endsWith(long.note));

  const hw = exam('hw', 'HW 3', '2026-12-28', { end: '2027-01-04' });
  assert.deepEqual(withSuggestion(hw, card('HW 3', '2027-01-07')), { ...hw, end: '2027-01-07' }, 'the start of the work stays');
});

test('card: a listed exam is updated by the main button, a separate entry is still possible', () => {
  assert.deepEqual(suggestionButtons(card('Final'), [], true), ['update-exam', 'add-note', 'add-exam']);
  assert.equal(suggestionButtons(card('HW', null, { kind: 'deadline' }), [], true)[0], 'add-to-plan');

  const { default: Card } = loadComponent('../src/components/MailSuggestionsCard.tsx', import.meta.url);
  const listed = exam('f', 'Final', '2099-01-06', { time: '09:15' });
  const html = (exams) =>
    renderToStaticMarkup(
      createElement(Card, { suggestions: [card('Final BA09’da')], courses: DEFAULT_COURSES, exams, onAddExam() {}, onUpdateExam() {}, onAddTime() {}, onAddNote() {}, onDismiss() {} }),
    );
  const known = html([listed]);
  assert.match(known, /class="button primary" data-mail-action="update-exam"/);
  assert.match(known, /Listende: Final · [^<]+ · 09:15/);
  assert.match(known, /Ayrı kayıt olarak ekle/);
  assert.doesNotMatch(known, /Tarih yok|Saat yok|Sınavlara ekle/);
  const unknown = html([]);
  assert.match(unknown, /class="button primary" data-mail-action="add-exam"/);
  assert.match(unknown, /Tarih yok, ekle/);
  assert.doesNotMatch(unknown, /Listende|update-exam/);
});
