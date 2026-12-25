import { z } from 'zod';

// Gradebook schemas only (imported by model.ts → first bundle). The calculation lives in grades.ts, which loads
// with the lazy Grades tab, the Worker and MCP.

export const GRADE_KINDS = [
  'quiz',
  'lab',
  'homework',
  'midterm',
  'final',
  'project',
  'participation',
  'presentation',
  'other',
] as const;
export type GradeKind = (typeof GRADE_KINDS)[number];

const idSchema = z.string().min(1).max(60);
function unique<T>(key: (v: T) => string) {
  return (list: T[]) => new Set(list.map(key)).size === list.length;
}

export const gradeComponentSchema = z.object({
  id: idSchema,
  label: z.string().trim().min(1).max(60),
  kind: z.enum(GRADE_KINDS),
  weight: z.number().min(0).max(100),
  /** Expected number of graded items (e.g. 4 quizzes); null = unknown (any graded item counts as complete). */
  count: z.number().int().min(1).max(50).nullable(),
});
export type GradeComponent = z.infer<typeof gradeComponentSchema>;

export const gradeItemSchema = z.object({
  id: idSchema,
  componentId: idSchema,
  label: z.string().trim().min(1).max(100),
  /** null = not graded yet (excluded from the average). */
  score: z.number().min(0).max(10000).nullable(),
  max: z.number().gt(0).max(10000),
});
export type GradeItem = z.infer<typeof gradeItemSchema>;

export const passRuleSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('componentMin'), componentId: idSchema, min: z.number().min(0).max(100) }),
  z.object({ kind: z.literal('overallMin'), min: z.number().min(0).max(100) }),
]);
export type PassRule = z.infer<typeof passRuleSchema>;

/** Canvas assignment id → component id, or IGNORE to leave it out of the average. */
export const IGNORE = 'ignore';

export const gradeCourseSchema = z
  .object({
    id: idSchema,
    code: z.string().trim().min(1).max(20),
    name: z.string().trim().max(100),
    canvasCourseId: z.number().int().positive().nullable(),
    components: z.array(gradeComponentSchema).max(15).refine(unique((c: GradeComponent) => c.id), 'Bileşen kimlikleri tekrarlanamaz.'),
    items: z.array(gradeItemSchema).max(100).refine(unique((i: GradeItem) => i.id), 'Not kimlikleri tekrarlanamaz.'),
    canvasMap: z
      .record(z.string().regex(/^\d{1,12}$/), idSchema)
      .refine((m) => Object.keys(m).length <= 300, 'Çok fazla Canvas eşleştirmesi var.'),
    rules: z.array(passRuleSchema).max(5),
    note: z.string().max(300),
    /** True while the weights were not confirmed against the original syllabus. */
    unconfirmed: z.boolean(),
    source: z.string().max(200),
  })
  .refine((c) => c.components.reduce((s, x) => s + x.weight, 0) <= 100.001, 'Ağırlıkların toplamı 100\'ü geçemez.')
  .refine((c) => {
    const ids = new Set(c.components.map((x) => x.id));
    return (
      c.items.every((i) => ids.has(i.componentId)) &&
      Object.values(c.canvasMap).every((v) => v === IGNORE || ids.has(v)) &&
      c.rules.every((r) => r.kind !== 'componentMin' || ids.has(r.componentId))
    );
  }, 'Not, kural veya Canvas eşleştirmesi silinmiş bir bileşene bağlı.');
export type GradeCourse = z.infer<typeof gradeCourseSchema>;

export const gradebookSchema = z.object({
  courses: z.array(gradeCourseSchema).max(20).refine(unique((c: GradeCourse) => c.id), 'Ders kimlikleri tekrarlanamaz.'),
});
export type Gradebook = z.infer<typeof gradebookSchema>;
