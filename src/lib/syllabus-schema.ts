import { z } from 'zod';
import { COURSE_ID_RE } from './academics.ts';

// Syllabus schemas only (imported by model.ts → first bundle). Pure logic lives in syllabus.ts
// and the paste parser in syllabus-parse.ts, both loaded lazily with the panel / Worker / MCP.

export const SYLLABUS_WEEK_STATUS = ['open', 'asPlanned', 'different', 'noClass'] as const;
export type SyllabusWeekStatus = (typeof SYLLABUS_WEEK_STATUS)[number];

export const SYLLABI_MAX_CHARS = 60_000;

export const syllabusWeekSchema = z
  .object({
    week: z.number().int().min(1).max(30),
    planned: z.string().trim().max(400),
    status: z.enum(SYLLABUS_WEEK_STATUS),
    actual: z.string().trim().max(400),
    note: z.string().trim().max(200),
  })
  .refine(
    (w) => w.status !== 'different' || w.actual.length > 0,
    'Farklı işlenen haftada gerçekte ne işlendiğini yaz.',
  );
export type SyllabusWeek = z.infer<typeof syllabusWeekSchema>;

export const courseSyllabusSchema = z.object({
  courseId: z.string().regex(COURSE_ID_RE, 'Ders kimliğini kontrol et.'),
  weeks: z
    .array(syllabusWeekSchema)
    .max(20)
    .refine(
      (ws) => new Set(ws.map((w) => w.week)).size === ws.length,
      'Hafta numaraları tekrarlanamaz.',
    ),
  resources: z.array(z.string().trim().min(1, 'Kaynak boş olamaz.').max(200)).max(10),
  note: z.string().trim().max(1000),
  source: z.string().trim().max(200),
});
export type CourseSyllabus = z.infer<typeof courseSyllabusSchema>;

export const syllabiSchema = z
  .object({
    courses: z
      .array(courseSyllabusSchema)
      .max(20)
      .refine(
        (cs) => new Set(cs.map((c) => c.courseId)).size === cs.length,
        'Ders kimlikleri tekrarlanamaz.',
      ),
  })
  .refine(
    (s) => JSON.stringify(s).length <= SYLLABI_MAX_CHARS,
    'İzlence verisi çok büyük.',
  );
export type Syllabi = z.infer<typeof syllabiSchema>;
