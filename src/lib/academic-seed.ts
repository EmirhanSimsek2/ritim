import { blankAcademic, type Academic, type AcademicCourse } from './academic-schema.ts';

// AGÜ 2025 Electrical-Electronics Engineering curriculum skeleton (public curriculum data only: codes, names,
// Z/S, credit, ECTS, semester). Preparatory (PREP) courses are left out on purpose. Personal grades never live
// in the repo: they come in through the paste importer. Loaded lazily from the Academic tab.

type Row = [code: string, name: string, required: boolean, credit: number, ects: number];

const SEMESTERS: { year: number; season: 'fall' | 'spring'; rows: Row[] }[] = [
  {
    year: 1,
    season: 'fall',
    rows: [
      ['EE101', 'Introduction to Programming', true, 3, 5],
      ['ENG101', 'English 1', true, 4, 4],
      ['GLB101', 'AGU Ways', true, 3, 4],
      ['MATH161', 'Calculus I for Electrical-Electronics Engineering', true, 5, 7],
      ['MATH165', 'Linear Algebra for Electrical-Electronics Engineering', true, 4, 5],
      ['PHYS105', 'Physics 1 for Electrical-Electronics Engineers', true, 4, 5],
      ['PHYS107', 'Physics-I Laboratory', true, 1, 2],
    ],
  },
  {
    year: 1,
    season: 'spring',
    rows: [
      ['CP100', 'Career Planning', true, 1, 1],
      ['EE221', 'Circuit Theory I', true, 5, 7],
      ['ENG102', 'English 2', true, 4, 4],
      ['MATH162', 'Calculus II for Electrics and Electronics Engineering', true, 5, 7],
      ['PHYS104', 'Physics 2 for Electrical-Electronics Engineers', true, 4, 5],
      ['PHYS108', 'Physics-II Laboratory', true, 1, 2],
      ['GLB1XX', 'Global Issues Elective I', true, 3, 4],
    ],
  },
  {
    year: 2,
    season: 'fall',
    rows: [
      ['EE204', 'Signals and Systems', true, 4, 6],
      ['EE205', 'Engineering Electromagnetics', true, 3, 4],
      ['EE222', 'Circuit Theory II', true, 5, 7],
      ['MATH207', 'Differential Equations for Electrical-Electronics Engineers', true, 4, 5],
      ['MATH261', 'Numerical Analysis', true, 3, 4],
      ['SGN01', 'AGU Signature Course I', true, 3, 4],
      ['TURK01', 'Turkish I', true, 2, 2],
    ],
  },
  {
    year: 2,
    season: 'spring',
    rows: [
      ['EE203', 'Digital Design', true, 3, 4],
      ['EE206', 'Electronics 1', true, 4, 5],
      ['EE215', 'Digital Design Lab with HDL', true, 3, 4],
      ['EE216', 'Electronics 1 Lab', true, 1, 2],
      ['MATH206', 'Discrete Mathematics', true, 4, 5],
      ['MATH208', 'Advanced Mathematics', true, 5, 5],
      ['SGN02', 'AGU Signature Course II', true, 3, 4],
      ['TURK02', 'Turkish II', true, 2, 2],
    ],
  },
  {
    year: 3,
    season: 'fall',
    rows: [
      ['EE298', 'Summer Internship', true, 1, 5],
      ['EE315', 'Electromagnetic Waves', false, 3, 5],
      ['EE361', 'Electromechanical Energy Conversion I', true, 4, 5],
      ['MATH301', 'Probability and Statistics', true, 3, 5],
      ['EETXI', 'Technical Elective Capsule', false, 3, 10],
      ['GLB3XX', 'Global Issues Elective IV', true, 3, 4],
      ['HIST01', 'History of Modern Turkey I', true, 2, 2],
    ],
  },
  {
    year: 3,
    season: 'spring',
    rows: [
      ['EE3999', 'Senior Design Project Capsule I', true, 1, 5],
      ['EETXII', 'Technical Elective Capsule II', false, 3, 10],
      ['EETXIII', 'Technical Elective Capsule III', false, 3, 10],
      ['EETXIV', 'Technical Elective Capsule IV', false, 3, 5],
      ['HIST02', 'History of Modern Turkey II', true, 2, 2],
    ],
  },
  {
    year: 4,
    season: 'fall',
    rows: [
      ['EE4009', 'Power Electronics Systems Design Capsule', false, 7.5, 10],
      ['EE4999', 'Senior Design Project Capsule 2', true, 1, 10],
      ['OHS401', 'Occupational Health and Safety 1', true, 2, 1],
      ['EETXV', 'Technical Elective Capsule V', false, 3, 10],
      ['EETXVI', 'Technical Elective Capsule VI', false, 3, 10],
    ],
  },
  {
    year: 4,
    season: 'spring',
    rows: [
      ['EE400', 'Workplace Experience', true, 5, 28],
      ['OHS402', 'Occupational Health and Safety 2', true, 0, 1],
    ],
  },
];

/** Known prerequisites (code → prerequisite codes). Others are added in the app. */
const PREREQS: Record<string, string[]> = {
  EE222: ['EE221', 'ENG102'],
};

export const CURRICULUM_SOURCE = 'AGÜ 2025 EEE müfredatı';

export function curriculumCourses(): AcademicCourse[] {
  return SEMESTERS.flatMap(({ year, season, rows }) =>
    rows.map(([code, name, required, credit, ects]) => ({
      id: code,
      code,
      name,
      required,
      credit,
      ects,
      year,
      season,
      takenAs: '',
      attempts: [],
      prereqs: PREREQS[code] ?? [],
      note: '',
    })),
  );
}

export function curriculumAcademic(): Academic {
  return { ...blankAcademic(), summary: { ...blankAcademic().summary, source: CURRICULUM_SOURCE }, courses: curriculumCourses() };
}
