import type { GradeKind, Gradebook } from './grades.ts';

// Kept apart from grades.ts so the syllabus defaults load only with the lazy Grades tab / MCP, not the first bundle.
// --- Defaults read from the user's 2026-2027 Fall syllabi (Desktop\DERS\DERS 2026-2027) ---

type SeedComponent = [kind: GradeKind, label: string, weight: number, count: number | null];
type SeedCourse = {
  code: string;
  name: string;
  components: SeedComponent[];
  rules?: ({ kind: 'componentMin'; component: GradeKind; min: number } | { kind: 'overallMin'; min: number })[];
  note?: string;
  unconfirmed?: boolean;
  source: string;
};

const SEED: SeedCourse[] = [
  {
    code: 'MATH 207',
    name: 'Differential Equations',
    components: [
      ['quiz', 'Quiz', 40, 4],
      ['midterm', 'Midterm', 20, 1],
      ['final', 'Final', 25, 1],
      ['project', 'Project', 15, 1],
    ],
    unconfirmed: true,
    note: 'Slayttaki tablo metne dökülünce hizası kayıyor; quiz 40 / ara sınav 20 / final 25 / proje 15 eşleşmesini syllabustan doğrula.',
    source: 'W01 MATH207-1 Introduction to MATH207 course (1).pdf',
  },
  {
    code: 'ENG 101',
    name: 'English 101',
    components: [
      ['participation', 'Participation', 5, null],
      ['presentation', 'Reading presentation', 25, 1],
      ['midterm', 'Midterm', 30, 1],
      ['final', 'Final', 40, 1],
    ],
    rules: [{ kind: 'componentMin', component: 'final', min: 50 }],
    note: 'Derslerin en az %80\'ine devam şart; devamsızlıktan kalan finale giremez.',
    source: 'Course Syllabus 2026-2027 Fall (1).docx',
  },
  {
    code: 'EE 101',
    name: 'Introduction to Programming',
    components: [
      ['lab', 'Lab assignments', 15, null],
      ['quiz', 'Quiz', 15, null],
      ['midterm', 'Midterm', 25, 1],
      ['final', 'Final', 30, 1],
      ['project', 'Project', 15, 1],
    ],
    note: 'Geç teslim kabul edilmiyor.',
    source: 'Syllabus - EE101 (1).pdf',
  },
  {
    code: 'MATH 165',
    name: 'Linear Algebra (MATH 103/165)',
    components: [
      ['quiz', 'Quiz', 25, 4],
      ['midterm', 'Midterm', 25, 1],
      ['final', 'Final', 35, 1],
      ['project', 'Project', 15, 1],
    ],
    note: 'Derslerin en az %70\'ine (28 saat) devam şart.',
    source: 'Linear Algebra\\Syllabus Linear Algebra.pdf',
  },
  {
    code: 'MATH 261',
    name: 'Numerical Analysis',
    components: [
      ['homework', 'Assignments', 15, 4],
      ['quiz', 'In-class quiz', 20, 7],
      ['midterm', 'Midterm', 20, 1],
      ['final', 'Final', 25, 1],
      ['project', 'Project', 20, 1],
    ],
    note: '%30\'dan fazla devamsızlık otomatik başarısızlık. Ağırlıklar dönem içinde değişebilir.',
    source: 'MATH261 Fall2026.docx',
  },
  {
    code: 'EE 204',
    name: 'Signals and Systems',
    components: [
      ['midterm', 'Midterm', 20, 1],
      ['final', 'Final', 40, 1],
      ['project', 'Project', 25, 1],
      ['quiz', 'Quiz', 10, 4],
      ['lab', 'Lab report', 5, 5],
    ],
    rules: [
      { kind: 'componentMin', component: 'final', min: 40 },
      { kind: 'overallMin', min: 50 },
    ],
    note: 'Devam zorunlu.',
    source: 'EE 204 sylabi_AB.pdf',
  },
];

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Gradebook with the syllabus weights (no grades); ids are deterministic so a re-seed is idempotent. */
export function syllabusGradebook(): Gradebook {
  return {
    courses: SEED.map((s) => {
      const id = slug(s.code);
      const components = s.components.map(([kind, label, weight, count]) => ({
        id: `${id}-${kind}`,
        label,
        kind,
        weight,
        count,
      }));
      return {
        id,
        code: s.code,
        name: s.name,
        canvasCourseId: null,
        components,
        items: [],
        canvasMap: {},
        rules: (s.rules ?? []).map((r) =>
          r.kind === 'overallMin' ? r : { kind: 'componentMin' as const, componentId: `${id}-${r.component}`, min: r.min },
        ),
        note: s.note ?? '',
        unconfirmed: s.unconfirmed ?? false,
        source: s.source,
      };
    }),
  };
}
