import { z } from 'zod';

// Academic status schemas only (imported by model.ts → first bundle). Calculation lives in academic.ts, which loads
// with the lazy Academic tab, the Worker and MCP.

/** Letter grades on AGÜ transcripts. S/U/EX/W/I never enter the GPA; NA counts as 0 (confirmed on the transcript). */
export const LETTER_GRADES = ['A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D+', 'D', 'F', 'NA', 'S', 'U', 'EX', 'W', 'I'] as const;
export type LetterGrade = (typeof LETTER_GRADES)[number];

export const ACADEMIC_SEASONS = ['fall', 'spring'] as const;
export type AcademicSeason = (typeof ACADEMIC_SEASONS)[number];

const idSchema = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/, 'Ders kimliğini kontrol et.');
export const courseCodeSchema = z
  .string()
  .trim()
  .min(1, 'Ders kodu boş olamaz.')
  .max(20)
  .regex(/^[A-Za-z0-9]+$/, 'Ders kodu yalnızca harf ve rakam içerebilir.');

function unique<T>(key: (v: T) => string) {
  return (list: T[]) => new Set(list.map(key)).size === list.length;
}

export const courseAttemptSchema = z.object({
  /** Term label, e.g. "25-26 Güz". */
  term: z.string().trim().min(1).max(30),
  /** null = in progress (taking it this term). */
  grade: z.enum(LETTER_GRADES).nullable(),
  /** The user left the course this term: recorded as F, and its Canvas grades send no notification. */
  dropped: z.boolean().optional(),
});
export type CourseAttempt = z.infer<typeof courseAttemptSchema>;

export const academicCourseSchema = z.object({
  id: idSchema,
  code: courseCodeSchema,
  name: z.string().trim().max(120),
  /** Z (zorunlu) = true, S (seçmeli) = false. */
  required: z.boolean(),
  credit: z.number().min(0).max(30).nullable(),
  ects: z.number().min(0).max(60).nullable(),
  /** Curriculum year and season; null = outside the curriculum plan ("other"). */
  year: z.number().int().min(1).max(4).nullable(),
  season: z.enum(ACADEMIC_SEASONS).nullable(),
  /** Code of the course actually taken for this slot (e.g. GLB104 for GLB1XX); empty when the same. */
  takenAs: z.string().trim().max(20).regex(/^[A-Za-z0-9]*$/),
  /** Oldest first. The latest graded attempt counts for the GPA (repeat: last grade wins). */
  attempts: z.array(courseAttemptSchema).max(10),
  /** Prerequisite course codes. */
  prereqs: z.array(courseCodeSchema).max(10),
  note: z.string().max(300),
});
export type AcademicCourse = z.infer<typeof academicCourseSchema>;

const optionalNumber = (max: number) => z.number().min(0).max(max).nullable();

export const academicSummarySchema = z.object({
  /** Official GPA (GANO) from the transcript. */
  gpa: z.number().min(0).max(4).nullable(),
  /** ECTS behind the official GPA (AGÜ weights the GPA by ECTS). */
  gpaEcts: optionalNumber(400),
  earnedCredits: optionalNumber(400),
  totalCredits: optionalNumber(400),
  earnedEcts: optionalNumber(600),
  totalEcts: optionalNumber(600),
  asOf: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
  source: z.string().trim().max(120),
});
export type AcademicSummary = z.infer<typeof academicSummarySchema>;

export const academicSchema = z
  .object({
    summary: academicSummarySchema,
    courses: z
      .array(academicCourseSchema)
      .max(120)
      .refine(unique((c: AcademicCourse) => c.id), 'Ders kimlikleri tekrarlanamaz.')
      .refine(unique((c: AcademicCourse) => c.code.toUpperCase()), 'Ders kodları tekrarlanamaz.'),
    /** Free-form notes for AI assistants (read via MCP get_ai_notes). */
    aiNotes: z.string().max(4000),
    /** Saved GPA scenario: course id → expected letter. */
    simulation: z
      .record(idSchema, z.enum(LETTER_GRADES))
      .refine((m) => Object.keys(m).length <= 30, 'Senaryoda en fazla 30 ders olabilir.'),
  })
  .refine(
    (a) => Object.keys(a.simulation).every((id) => a.courses.some((c) => c.id === id)),
    'Senaryo silinmiş bir derse bağlı.',
  );
export type Academic = z.infer<typeof academicSchema>;

export function blankAcademic(): Academic {
  return {
    summary: {
      gpa: null,
      gpaEcts: null,
      earnedCredits: null,
      totalCredits: null,
      earnedEcts: null,
      totalEcts: null,
      asOf: null,
      source: '',
    },
    courses: [],
    aiNotes: '',
    simulation: {},
  };
}
