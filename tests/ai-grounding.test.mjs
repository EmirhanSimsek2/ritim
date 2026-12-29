import test from 'node:test';
import assert from 'node:assert/strict';
import { addsAdvice, namesADay, statesHour } from '../src/lib/ai-grounding.ts';
import { parseAiSuggestionJson } from '../src/lib/mail-ai.ts';
import { preFilterEmail } from '../src/lib/mail-prefilter.ts';
import { FIXTURE_COURSES } from './fixtures/announcements.mjs';

const REF = '2026-12-29';
/** Card made from an AI answer to this message. */
function card(subject, body, answer, referenceDate = REF) {
  const pre = preFilterEmail({ sender: 'Hoca <hoca@agu.edu.tr>', subject, body }, FIXTURE_COURSES, referenceDate, null, true);
  const message = { text: `${subject}\n${body}`, referenceDate, courses: FIXTURE_COURSES };
  return parseAiSuggestionJson(JSON.stringify({ relevant: true, ...answer }), pre.heuristic, new Set(FIXTURE_COURSES.map((c) => c.id)), message);
}
const NO_LECTURE = ['MATH261 No lecture', 'As I am sick, no lecture for this week.'];

test('undated "no lecture this week": no guessed date, no invented sentence, the message speaks for itself', () => {
  const s = card(...NO_LECTURE, {
    kind: 'cancellation',
    title: 'MATH261 Ders İptali',
    startDate: '2026-12-29',
    facts: [
      { quote: 'no lecture for this week', tr: "29 Aralık 2026'da MATH261 dersi yapılmayacak." },
      { quote: 'As I am sick', tr: 'Öğrenciler ders notlarını kendi başına incelemelidir.' },
      { quote: 'Students should study the notes on their own', tr: 'Öğrenciler ders notlarına çalışacak.' },
    ],
  });
  assert.equal(s.startDate, null);
  assert.equal(s.title, 'MATH261 Ders İptali');
  assert.equal(s.summary, 'As I am sick, no lecture for this week.');
});

test('a quoted sentence is kept; a second sentence without a quote and an old-style summary are not', () => {
  const s = card(...NO_LECTURE, {
    summary: 'Uydurma özet.',
    facts: [{ quote: 'no lecture for this week', tr: 'bu hafta ders yok. Derse hazırlanınız.' }],
  });
  assert.equal(s.summary, 'Bu hafta ders yok.');
  assert.equal(card(...NO_LECTURE, { summary: 'Uydurma özet.' }).summary, 'As I am sick, no lecture for this week.');
  assert.equal(card(...NO_LECTURE, { facts: 'bozuk' }).summary, 'As I am sick, no lecture for this week.');
});

test('numbers, dates and times must come from the message', () => {
  const quiz = ['EE204 Quiz-4', 'You will have a quiz on Thursday, 31 December 2026, at 2:00 PM, right after our 2-hour class.'];
  const quote = 'You will have a quiz on Thursday, 31 December 2026, at 2:00 PM';
  const summary = (tr) => card(...quiz, { courseId: 'ss', startDate: '2026-12-31', startTime: '14:00', facts: [{ quote, tr }] }).summary;
  assert.equal(summary("31 Aralık 2026'da saat 14:00'te quiz yapılacak."), "31 Aralık 2026'da saat 14:00'te quiz yapılacak.");
  for (const wrong of ["31 Aralık 2026'da saat 15:30'da quiz yapılacak.", 'Quiz 30 Aralık günü yapılacak.', 'Quiz notun %20 kadarını etkiler.', '31 Ocak günü quiz yapılacak.']) {
    assert.match(summary(wrong), /^You will have a quiz/, wrong);
  }
  assert.equal(card(...quiz, { startTime: '16:00' }).startTime, '14:00');
  assert.equal(card(...quiz, { title: 'EE204 Quiz-5' }).title, 'EE204 Quiz-4');
});

test('one part of the message backs one sentence', () => {
  const s = card(...NO_LECTURE, {
    facts: [
      { quote: 'no lecture for this week', tr: 'Bu hafta ders yok.' },
      { quote: 'no lecture for this week', tr: 'Telafi dersi daha sonra yapılacak.' },
    ],
  });
  assert.equal(s.summary, 'Bu hafta ders yok.');
});

test('addsAdvice: an order is kept only when the message gives one', () => {
  const quiz = 'You will have a quiz on Thursday';
  for (const tr of ['Sınav için hazır olun.', 'Quiz’e katılmanız gerekmektedir.', 'Derse ve quiza hazırlanınız.', 'Notları incelemelidir.', 'Hesap makinesi getirin.', 'Derse çalışmanız önerilir.']) {
    assert.equal(addsAdvice(tr, quiz), true, tr);
  }
  assert.equal(addsAdvice('Hesap makinesi getirin.', 'Please bring a calculator.'), false);
  assert.equal(addsAdvice('Rapor yüklenmelidir.', 'Upload the report to Canvas.'), false);
  assert.equal(addsAdvice('Ödev 5 Ocak’a kadar teslim edilmelidir.', 'The homework is due January 5'), false);
  assert.equal(addsAdvice('Kimliğinizi getiriniz.', 'Kimliğinizi getiriniz.'), false);
  for (const tr of ['Ders yarın.', 'Quiz bugün.', 'Bu hafta ders yok.', 'Sınav B204 salonunda yapılacak.']) assert.equal(addsAdvice(tr, quiz), false, tr);
});

test('statesHour: only a clock time counts', () => {
  for (const t of ['at 3:00 PM', 'quiz at 15.00', 'saat 15', 'saat 15.00’te', '3 pm', '15:00', 'at 3']) assert.equal(statesHour(t, '15:00'), true, t);
  for (const t of ['Quiz-3', '3 questions', 'B15', '15.12.2026', 'week 15', '31/12/2026']) assert.equal(statesHour(t, '15:00'), false, t);
});

test('namesADay: weekdays, relative days and dates count; a week or a clock time does not', () => {
  for (const t of ['tomorrow’s class', 'bugünkü ders', 'yarınki', 'on Monday', 'Pazartesi günü', 'cumaya kadar', 'Dec 7', '7th of December', '8 Aralık', '18.12.2026', '31/12', '2026-12-31']) {
    assert.equal(namesADay(t), true, t);
  }
  for (const t of ['no lecture for this week', 'bu hafta ders yok', 'next week at 15.00', 'you may leave', 'B204']) assert.equal(namesADay(t), false, t);
});
