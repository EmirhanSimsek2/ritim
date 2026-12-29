// Wordings lecturers really use on Canvas and in AGÜ mails, without names, numbers, addresses or links (public repo).
// `expect` is what the rule-based stage alone must find (no AI): kind, first upcoming date and clock time.
// `course` is the Ritim course the text belongs to. Add a new wording here before changing a pattern.
// Left to the AI: a post that announces an exam and cancels a class at once ("midterm on Nov 9 ... no lecture on
// Tuesday") reads as a cancellation here.

export const FIXTURE_COURSES = [
  { id: 'de', code: 'MATH 207', name: 'Differential Equations', color: '#000', archived: false },
  { id: 'prog', code: 'EE 101', name: 'Introduction to Programming', color: '#000', archived: false },
  { id: 'la', code: 'MATH 103/165', name: 'Linear Algebra', color: '#000', archived: false },
  { id: 'na', code: 'MATH 261', name: 'Numerical Analysis', color: '#000', archived: false },
  { id: 'ss', code: 'EE 204', name: 'Signals and Systems', color: '#000', archived: false },
];

const c = (course, posted, title, text, expect) => ({ course, posted, title, text, expect });

export const ANNOUNCEMENTS = [
  // Classes that are not held or move online.
  c('na', '2026-12-21', 'No lecture', 'As I am sick, no lecture for this week.', { kind: 'cancellation', date: null, time: null }),
  c('prog', '2026-12-08', 'Online Class', 'We will not have a class today, I will do a make up class in later weeks.', { kind: 'cancellation', date: null, time: null }),
  c('prog', '2026-12-08', 'Today', "We won’t have class today.", { kind: 'cancellation', date: null, time: null }),
  c('de', '2026-12-08', 'Midterm Review – Tomorrow’s Class', 'The midterm review will be held tomorrow in my office between 9:15 and 10:45.\nTherefore, there will be no regular class.', { kind: 'cancellation', date: null, time: null }),
  c('la', '2026-12-07', 'Online Class', 'Due to adverse weather conditions, tomorrow’s class (December 8) will be held online at the usual time.', { kind: 'cancellation', date: '2026-12-08', time: null }),
  c('na', '2026-12-07', 'Ders hakkında', 'Arkadaşlar, bu hafta ders yok.', { kind: 'cancellation', date: null, time: null }),
  c('na', '2026-12-07', 'Ders hakkında', '8 Aralık günü dersimiz olmayacaktır.', { kind: 'cancellation', date: '2026-12-08', time: null }),
  c('na', '2026-12-07', "Dec 8 Lecture", "As tomorrow's course will be online, I am sharing documents in Files and creating the individual submission as a homework.", { kind: 'cancellation', date: '2026-12-08', time: null }),
  c('de', '2026-11-23', "About Wednesday Class & Make-Up Midterm", "There will be no class on Wednesday, November 25, as I will be conducting a make-up exam for students who were unable to attend the midterm exam.", { kind: 'cancellation', date: '2026-11-25', time: null }),
  // Moved exams.
  c('de', '2026-12-21', 'Quiz and Wednesday Class', 'The quiz scheduled for this Wednesday will be postponed to next Monday, December 28, 2026. There will be no class this Wednesday.', { kind: 'cancellation', date: '2026-12-28', time: null }),
  c('prog', '2026-12-07', "Tomorrow's quiz", "Since tomorrow's classes will be online, we'll not have a quiz.", { kind: 'cancellation', date: null, time: null }),
  // Exams and quizzes.
  c('de', '2026-12-28', 'Final', "The final exam will be held next Wednesday, January 6, 2027, at 9:15 AM.\nDuring next week's Monday class, we will solve problems.", { kind: 'exam', date: '2027-01-06', time: '09:15' }),
  c('ss', '2026-12-27', 'Quiz-4 _ 31/12/2026', 'You will have a quiz on Thursday, 31 December 2026, at 2:00 PM, right after our 2-hour class.', { kind: 'exam', date: '2026-12-31', time: '14:00' }),
  c('ss', '2026-12-14', 'Quiz-3', 'You will have a quiz on Friday, 18 December 2026, at 3:00 PM.', { kind: 'exam', date: '2026-12-18', time: '15:00' }),
  c('na', '2026-12-01', 'Quiz', 'The quiz will be on Monday at 15.00 (second hour of the lecture) on Dec 7.', { kind: 'exam', date: '2026-12-07', time: '15:00' }),
  c('la', '2026-12-04', 'Quiz 3', 'We will have a quiz on December 17 during the first hour of class.', { kind: 'exam', date: '2026-12-17', time: null }),
  c('de', '2026-12-28', 'Vize', 'MATH 207 vize sınavı 8 Ocak 2027 saat 14.00 B204.', { kind: 'exam', date: '2027-01-08', time: '14:00' }),
  c('ss', '2026-12-21', "Make-up exams", "The make-up exams for Quiz 1, Quiz 2, and the Midterm will be held this Friday (25.12.2026) at 3:00 pm in A102.", { kind: 'exam', date: '2026-12-25', time: '15:00' }),
  c('ss', '2026-11-03', "Midterm Exam Announcement", "The Midterm Exam will be held according to the following schedule:\nDate: Friday, 27 November 2026\nTime: 15:00", { kind: 'exam', date: '2026-11-27', time: '15:00' }),
  c('ss', '2026-11-19', "Topics and Study Materials for Midterm Exam", "As you know, you have a midterm exam on 27/11/2026. I have shared some practice questions and their answers.", { kind: 'exam', date: '2026-11-27', time: null }),
  c('la', '2026-11-03', "Quiz 2", "We will have a quiz on November 5 during the first hour of class.", { kind: 'exam', date: '2026-11-05', time: null }),
  // The day is only relative: the AI resolves it, the rules must not invent one.
  c('prog', '2026-12-22', "Today's Quiz session", "Today's quiz session will be held in B001 (our lab class) on regular course hour. Make sure you bring your laptops.", { kind: 'exam', date: null, time: null }),
  c('prog', '2026-11-30', "About quizzes", "Starting from next week, there will be in-class quizzes for 3 weeks in a row. Quizzes will be held in first hour of class.", { kind: 'exam', date: null, time: null }),
  c('prog', '2026-11-09', "Midterm Place", "Our section's midterm exam will take place in BA09 and BA011. Be there 10 mins before the exam.", { kind: 'exam', date: null, time: null }),
  c('de', '2026-11-26', "Midterm", "Your midterm exam grades have been published. I will schedule a time next week for you to review your exam papers.", { kind: 'exam', date: null, time: null }),
  c('de', '2026-11-04', "About Quiz 2", "Question 3 of Quiz 2 has been canceled. The total points will be redistributed equally between Questions 1 and 2.", { kind: 'exam', date: null, time: null }),
  c('prog', '2026-12-28', 'Last Quiz', "Tomorrow we'll have our last quiz. Again it will be held in B001.", { kind: 'exam', date: null, time: null }),
  // Two clock times: the start is not guessed.
  c('la', '2026-12-29', 'Quiz 3 review', 'You can review your Quiz 3 papers on Thursday, December 31, from 11:30 to 12:30.', { kind: 'exam', date: '2026-12-31', time: null }),
  c('la', '2026-12-07', "Make up Midterm Exam Date", "The makeup exam for eligible students will be held tomorrow (December 8) from 11:00 a.m. to 12:30 p.m. in BA09.", { kind: 'exam', date: '2026-12-08', time: null }),
  c('ss', '2026-11-26', "Midterm Exam - Exam Room Announcement", "The midterm exam will take place on Friday, 27/11/2026, from 15:00 to 17:00.", { kind: 'exam', date: '2026-11-27', time: null }),
  c('la', '2026-11-16', "Midterm Exam", "We will have a midterm exam on November 26 from 11:00 am to 12:30 p.m. Please review the lecture notes.", { kind: 'exam', date: '2026-11-26', time: null }),
  c('na', '2026-11-13', "Midterm Exam", "The midterm exam will take place on November 23rd. It will be held during our normal class time (08:15-9:45).", { kind: 'exam', date: '2026-11-23', time: null }),
  // Deadlines.
  c('prog', '2026-12-07', "About Make-up project work", "I decided to turn this lab session into a make-up project work. You'll have 1 week for this (until December 14, 23.59).", { kind: 'deadline', date: '2026-12-14', time: null }),
  c('la', '2026-12-09', "Term Project", "The term project is now available to you. Please take some time to review the project instructions.", { kind: 'deadline', date: null, time: null }),
  c('prog', '2026-12-25', 'Second Make-up lab project', "You'll have 1 week for this project (December 25, 2026 – January 1, 2027, 23.59). Late submissions won't be accepted.", { kind: 'deadline', date: '2026-12-25', time: null }),
];

/** Not a class change: must never read as a cancellation. */
export const NOT_CANCELLED = [
  'The lecture notes will be online after the class.',
  'Class recordings are online now.',
  'Ders yoklaması bugün alınacaktır.',
  'Please bring your laptops to tomorrow’s class.',
  "Just a reminder, tomorrow we'll have a lab session.",
  'Quiz 2’nin 3. sorusu iptal edilmiştir.',
];
