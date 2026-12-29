import { examDay, examKind, isRange, isRangeSettled } from './exam-range.ts';
import type { MailSuggestion } from './mail-suggestions.ts';
import type { Exam } from './model.ts';
import { foldTr } from './search.ts';

// Is the exam of a suggestion card in the exam list already? Then the card updates that entry instead of adding it a
// second time. Pure. A wrong "yes" is cheap (the card can still add a separate entry), but it must stay rare.

type ExamType = 'quiz' | 'project' | 'report' | 'homework' | 'midterm' | 'final' | 'lab' | 'exam' | 'assignment';
type Identity = { type: ExamType | null; makeup: boolean; number: number | null };
type Card = Pick<MailSuggestion, 'kind' | 'courseId' | 'title' | 'subject' | 'startDate'>;

// On folded text (`foldTr`). The first match wins: "final project" is a project, "lab quiz" a quiz.
const TYPES: readonly [ExamType, RegExp][] = [
  ['quiz', /\bquiz\w*|\bkisa sinav\w*/],
  ['project', /\bproje\w*|\bproject\w*/],
  ['report', /\brapor\w*|\breport\w*/],
  ['homework', /\bodev\w*|\bhomework\w*|\bhw\s?-?\d*\b|\bassignment\w*/],
  ['midterm', /\bmidterm\w*|\bvize\w*|\bara sinav\w*/],
  ['final', /\bfinal\w*/],
  ['lab', /\blab\w*/],
  ['exam', /\bsinav\w*|\bexam\w*/],
];
const ASSIGNMENTS: readonly (ExamType | null)[] = ['project', 'report', 'homework', 'lab', 'assignment'];
const MAKEUP_RE = /\bmake-?\s?up\b|\bbutunleme\w*|\btelafi\w*|\bmazeret\w*/;
const WORD = '(?:quiz|midterm|vize|ara sinav|sinav|exam|odev|homework|hw|assignment|proje|project|rapor|report|lab)';
// "Quiz 6 Ocak" and "Quiz 28.12" give a day, not a number.
const NUMBER_RE = new RegExp(
  `\\b${WORD}\\w*?\\s*[-#:]?\\s*(\\d{1,2})(?![\\d]|[./:]\\d|\\s+(?:oca|sub|mar|nis|may|haz|tem|agu|eyl|eki|kas|ara|jan|feb|apr|jun|jul|aug|sep|oct|nov|dec))|\\b(\\d{1,2})\\.\\s*${WORD}`,
);

function identityOf(text: string): Identity {
  const folded = foldTr(text);
  const number = NUMBER_RE.exec(folded);
  return {
    type: TYPES.find(([, re]) => re.test(folded))?.[0] ?? null,
    makeup: MAKEUP_RE.test(folded),
    number: number ? Number(number[1] ?? number[2]) : null,
  };
}

function cardIdentity(card: Card): Identity {
  const title = identityOf(card.title);
  const named = title.type && title.type !== 'exam' ? title : identityOf(`${card.title} ${card.subject}`);
  // A cancellation or an announcement is about an exam only when it names one.
  const fallback = card.kind === 'exam' ? 'exam' : card.kind === 'deadline' ? 'assignment' : null;
  return { ...named, type: named.type ?? fallback };
}

function examIdentity(exam: Exam): Identity {
  const own = identityOf(exam.label);
  const kind = examKind(exam);
  return { ...own, type: own.type ?? (kind === 'other' ? null : kind) };
}

const isAssignment = (type: ExamType | null) => ASSIGNMENTS.includes(type);

/** Same kind of thing: a plain "exam" may be the midterm or the final, a plain "assignment" any homework. */
function sameType(a: ExamType | null, b: ExamType | null): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const general = (x: ExamType, y: ExamType) =>
    (x === 'exam' && (y === 'midterm' || y === 'final')) || (x === 'assignment' && isAssignment(y));
  return general(a, b) || general(b, a);
}

export function listedExamFor(card: Card, exams: readonly Exam[], today: string): Exam | null {
  if (!card.courseId) return null;
  const wanted = cardIdentity(card);
  const date = card.startDate;
  const covers = (e: Exam) => Boolean(date) && (examDay(e) === date || (isRange(e) && e.start <= date! && date! <= e.end));
  const sameNumber = (n: number | null) => n === wanted.number;
  const found = exams
    .filter((e) => e.course === card.courseId && !isRangeSettled(e, exams) && (covers(e) || !e.start || (e.end || e.start) >= today))
    .map((exam) => ({ exam, id: examIdentity(exam) }))
    .filter(
      ({ id }) =>
        sameType(wanted.type, id.type) &&
        wanted.makeup === id.makeup &&
        (wanted.number === null || id.number === null || sameNumber(id.number)),
    )
    .sort(
      (a, b) =>
        Number(sameNumber(b.id.number)) - Number(sameNumber(a.id.number)) ||
        Number(isRange(a.exam)) - Number(isRange(b.exam)) ||
        (a.exam.start || '9999').localeCompare(b.exam.start || '9999'),
    );
  const sameDay = found.find(({ exam }) => covers(exam));
  if (sameDay) return sameDay.exam;

  // Another day, or no day on one side: only when the name leaves no doubt.
  const certain = found.filter(({ id, exam }) => {
    if (id.type !== wanted.type || !sameNumber(id.number)) return false;
    return wanted.number !== null || wanted.type === 'midterm' || wanted.type === 'final' || (!isAssignment(id.type) && !exam.start);
  });
  if (certain.length) return certain[0].exam;
  // "Quiz next week" with a single quiz ahead is about that one.
  return !date && found.length === 1 && !isAssignment(found[0].id.type) ? found[0].exam : null;
}

/** The listed exam with what the card adds: its day, its time and its text. The name and the user's own note stay. */
export function withSuggestion(
  exam: Exam,
  card: Pick<MailSuggestion, 'startDate' | 'endDate' | 'startTime' | 'summary' | 'sender' | 'subject'>,
): Exam {
  const next = { ...exam };
  const date = card.startDate;
  if (date && examKind(exam) === 'assignment' && isRange(exam)) {
    // Due on its last day; the first day is when the work starts.
    next.end = date > exam.start ? date : '';
    if (date < exam.start) next.start = date;
  } else if (date && (exam.start !== date || isRange(exam))) {
    next.start = date;
    next.end = card.endDate ?? '';
  }
  if (date && card.startTime) next.time = card.startTime;

  const text = [card.summary, [card.sender, card.subject].filter(Boolean).join(' · ')]
    .filter((line) => line && !exam.note.includes(line))
    .join('\n');
  const room = 2000 - exam.note.length - 1;
  // Newest first, so a changed room is the one that is read; the user's own text is never cut.
  if (text && room > 0) next.note = [text.slice(0, room), exam.note].filter(Boolean).join('\n');
  return next;
}
