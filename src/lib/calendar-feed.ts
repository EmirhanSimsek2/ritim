import { examDay, examKind, isRange, isRangeSettled } from './exam-range.ts';
import { istanbulMs } from './istanbul.ts';
import { shiftDate, type Course, type Exam } from './model.ts';
import { courseShortLabel } from './morning-digest.ts';
import { placeFromText } from './suggestion-place.ts';

// iCalendar (RFC 5545) text of the exam list, for calendar apps that subscribe to an address. Pure. Text is Turkish
// like the pushes. Notes and sources stay out: only the course, the name, the day, the time and the room are shared.

const HOUR_MS = 3_600_000;
const encoder = new TextEncoder();

const escapeText = (text: string): string =>
  text
    .replace(/[\r\n]+/g, ' ')
    .replace(/\p{Cc}/gu, '')
    .replace(/[\\;,]/g, (ch) => `\\${ch}`);

/** Lines are at most 75 bytes; a longer one goes on after a line break and a space. Never splits a character. */
export function foldLine(line: string): string {
  if (encoder.encode(line).length <= 75) return line;
  let out = '';
  let size = 0;
  for (const ch of line) {
    const bytes = encoder.encode(ch).length;
    if (size + bytes > 75) {
      out += '\r\n ';
      size = 1;
    }
    out += ch;
    size += bytes;
  }
  return out;
}

const utcStamp = (ms: number): string => `${new Date(ms).toISOString().slice(0, 19).replace(/[-:]/g, '')}Z`;
const dayStamp = (date: string): string => date.replace(/-/g, '');

function eventLines(exam: Exam, courses: readonly Course[], stamp: string): string[] {
  const assignment = examKind(exam) === 'assignment';
  // The day of an exam range is still open, so it covers all its days; an assignment is due on its last day.
  const open = isRange(exam) && !assignment;
  const date = examDay(exam);
  const timed = Boolean(exam.time) && !open;
  const start = timed ? istanbulMs(date, exam.time) : 0;
  const place = placeFromText(exam.note, exam.label);
  const note = open ? 'Günü henüz belli değil.' : timed && !assignment ? 'Bitiş saati bilinmiyor; 1 saat olarak gösterilir.' : '';
  return [
    'BEGIN:VEVENT',
    `UID:exam-${escapeText(exam.id)}@ritim`,
    `DTSTAMP:${stamp}`,
    ...(timed
      ? // A due time is a moment: without an end the event has no length.
        [`DTSTART:${utcStamp(start)}`, ...(assignment ? [] : [`DTEND:${utcStamp(start + HOUR_MS)}`])]
      : [`DTSTART;VALUE=DATE:${dayStamp(date)}`, `DTEND;VALUE=DATE:${dayStamp(shiftDate(open ? exam.end : date, 1))}`, 'TRANSP:TRANSPARENT']),
    `SUMMARY:${escapeText(`${courseShortLabel(exam.course, courses, exam.course)} ${exam.label}${assignment ? ' (son teslim)' : ''}`.trim())}`,
    ...(place ? [`LOCATION:${escapeText(place)}`] : []),
    ...(note ? [`DESCRIPTION:${escapeText(note)}`] : []),
    'END:VEVENT',
  ];
}

export function buildCalendarFeed(exams: readonly Exam[], courses: readonly Course[], nowMs: number): string {
  const stamp = utcStamp(nowMs);
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Ritim//Exams//TR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:Ritim: sınav ve teslimler',
    'X-WR-TIMEZONE:Europe/Istanbul',
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
    ...exams.filter((e) => examDay(e) && !isRangeSettled(e, exams)).flatMap((e) => eventLines(e, courses, stamp)),
    'END:VCALENDAR',
    '',
  ]
    .map(foldLine)
    .join('\r\n');
}
