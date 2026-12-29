import type { Exam, ExamKind } from './model.ts';
import { foldTr } from './search.ts';

// Exam-list entries may cover several days: a syllabus range ("Final · 4–8 Jan", the day is still open) or the span
// of a project (due on its last day). The first day of a range is neither the exam nor the deadline.

// Matched against the folded label (foldTr: lower case, ö→o, ı→i …) so ASCII word boundaries work.
const ASSIGNMENT_RE = /\b(odev|homework|hw|assignment|teslim|proje|project|rapor|report|lab)\b/;
const QUIZ_RE = /\b(quiz|kisa sinav)\b/;

/** Kind of an exam-list entry: the stored kind, else inferred from the label (older records have none). */
export function examKind(exam: Pick<Exam, 'label' | 'kind'>): ExamKind {
  if (exam.kind) return exam.kind;
  const label = foldTr(exam.label);
  if (QUIZ_RE.test(label)) return 'quiz';
  if (ASSIGNMENT_RE.test(label)) return 'assignment';
  return 'exam';
}

export const isRange = (exam: Pick<Exam, 'start' | 'end'>): boolean => Boolean(exam.start && exam.end && exam.end > exam.start);

/** The day to remind of: the last day for an assignment range, else the start. */
export const examDay = (exam: Pick<Exam, 'label' | 'kind' | 'start' | 'end'>): string =>
  isRange(exam) && examKind(exam) === 'assignment' ? exam.end : exam.start;

/** The exact day of this exam range is already in the list (same course and kind, inside the range). */
export function isRangeSettled(range: Exam, exams: readonly Exam[]): boolean {
  if (!isRange(range)) return false;
  const kind = examKind(range);
  if (kind === 'assignment') return false;
  return exams.some(
    (e) => !isRange(e) && e.course === range.course && e.start >= range.start && e.start <= range.end && examKind(e) === kind,
  );
}

const MONTHS = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];

/** "4–8 Oca" or "28 Ara – 3 Oca" (push text is Turkish). */
export function rangeLabel(start: string, end: string): string {
  const day = (d: string) => Number(d.slice(8, 10));
  const month = (d: string) => MONTHS[Number(d.slice(5, 7)) - 1];
  return start.slice(0, 7) === end.slice(0, 7)
    ? `${day(start)}–${day(end)} ${month(end)}`
    : `${day(start)} ${month(start)} – ${day(end)} ${month(end)}`;
}
