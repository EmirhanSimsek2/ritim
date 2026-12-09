import { z } from 'zod';
import { PROJECT_KINDS, type Project } from './projects.ts';

/**
 * v3.1 Paket 3 — Çıktı / görev bazlı hedefler (ör. "Her ay en az 1 fiziksel ürün — PCB/perfboard").
 * Süre/sayfa hedeflerinden (`goals`, `goalHistory`) bağımsızdır ve onlara dokunmaz. Durum yapılandırmasında
 * (`state.milestoneGoals`) tutulur; tüm yapılandırma her kayıtta gönderildiğinden (Worker gövde sınırı 250 kB)
 * sınırlar en kötü durumda ~90 kB'ı aşmayacak şekilde seçildi (tests/milestone-goals.test.mjs ölçer).
 */

export const MILESTONE_PERIODS = ['weekly', 'monthly', 'term', 'once'] as const;
export type MilestonePeriod = (typeof MILESTONE_PERIODS)[number];

export const MAX_MILESTONE_GOALS = 30;
export const MAX_COMPLETIONS_PER_GOAL = 120;
export const MAX_TOTAL_COMPLETIONS = 200;
export const MAX_MILESTONE_TITLE = 80;
export const MAX_MILESTONE_UNIT = 20;
export const MAX_COMPLETION_NOTE = 80;
export const MAX_MILESTONE_TARGET = 100;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const milestoneDateSchema = z
  .string()
  .regex(DATE_RE, 'Geçerli bir tarih gir.')
  .refine((s) => {
    const d = new Date(s + 'T12:00:00Z');
    return Number.isFinite(d.valueOf()) && d.toISOString().slice(0, 10) === s;
  }, 'Geçerli bir tarih gir.');
const milestoneIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/, 'Geçersiz kimlik.');

export const milestoneCompletionSchema = z.object({
  id: milestoneIdSchema,
  date: milestoneDateSchema,
  note: z.string().trim().max(MAX_COMPLETION_NOTE, `Not en fazla ${MAX_COMPLETION_NOTE} karakter olabilir.`),
  projectId: z.string().min(1).max(100).optional(),
});

export const milestoneGoalSchema = z.object({
  id: milestoneIdSchema,
  title: z.string().trim().min(1, 'Hedef adı boş olamaz.').max(MAX_MILESTONE_TITLE),
  period: z.enum(MILESTONE_PERIODS),
  targetCount: z.number().int().min(1).max(MAX_MILESTONE_TARGET),
  unit: z.string().trim().min(1, 'Birim boş olamaz.').max(MAX_MILESTONE_UNIT),
  linkedProjectKind: z.enum(PROJECT_KINDS).optional(),
  completions: z
    .array(milestoneCompletionSchema)
    .max(MAX_COMPLETIONS_PER_GOAL, `Bir hedefte en fazla ${MAX_COMPLETIONS_PER_GOAL} kayıt olabilir.`)
    .refine((list) => new Set(list.map((c) => c.id)).size === list.length, 'Kayıt kimlikleri tekrarlanamaz.'),
  archived: z.boolean(),
  createdAt: z.number().finite().nonnegative(),
});

export const milestoneGoalsSchema = z
  .array(milestoneGoalSchema)
  .max(MAX_MILESTONE_GOALS, `En fazla ${MAX_MILESTONE_GOALS} çıktı hedefi olabilir.`)
  .refine((goals) => new Set(goals.map((g) => g.id)).size === goals.length, 'Hedef kimlikleri tekrarlanamaz.')
  .refine(
    (goals) => goals.reduce((sum, g) => sum + g.completions.length, 0) <= MAX_TOTAL_COMPLETIONS,
    `Tüm çıktı hedeflerinde en fazla ${MAX_TOTAL_COMPLETIONS} kayıt saklanabilir; eski kayıtları silebilirsin.`,
  );

export type MilestoneCompletion = z.infer<typeof milestoneCompletionSchema>;
export type MilestoneGoal = z.infer<typeof milestoneGoalSchema>;

/** Dönemlik hedef için gereken dönem bilgisi (academics.ts AcademicTerm'in alt kümesi). */
export type MilestoneTerm = { id: string; name: string; weekOneStart: string; totalWeeks: number; breakWeeks?: readonly number[] };

function addDays(date: string, days: number): string {
  const d = new Date(date + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Haftanın Pazartesi'si (ders programı `scheduleWeekSkips` ile aynı anahtar biçimi). */
export function mondayOf(date: string): string {
  const day = new Date(date + 'T12:00:00Z').getUTCDay(); // 0 = Pazar
  return addDays(date, day === 0 ? -6 : 1 - day);
}

export function termRange(term: MilestoneTerm): { start: string; end: string } {
  const weeks = term.totalWeeks + (term.breakWeeks?.length ?? 0);
  return { start: term.weekOneStart, end: addDays(term.weekOneStart, weeks * 7 - 1) };
}

/** Bir tarihin dönem anahtarı: aylık `2026-12`, haftalık Pazartesi tarihi, dönemlik `term:<id>`, tek seferlik `once`. */
export function periodKey(period: MilestonePeriod, date: string, term?: MilestoneTerm | null): string {
  if (period === 'monthly') return date.slice(0, 7);
  if (period === 'weekly') return mondayOf(date);
  if (period === 'term') {
    if (!term) return 'term:none';
    const { start, end } = termRange(term);
    return date >= start && date <= end ? `term:${term.id}` : 'term:outside';
  }
  return 'once';
}

export type MilestoneProgress = { done: number; target: number; met: boolean; completionsInPeriod: MilestoneCompletion[] };

export function milestoneProgress(goal: MilestoneGoal, date: string, term?: MilestoneTerm | null): MilestoneProgress {
  const key = periodKey(goal.period, date, term);
  const completionsInPeriod = goal.completions
    .filter((c) => periodKey(goal.period, c.date, term) === key)
    .sort((a, b) => b.date.localeCompare(a.date));
  const done = completionsInPeriod.length;
  return { done, target: goal.targetCount, met: done >= goal.targetCount, completionsInPeriod };
}

export type PeriodHistoryItem = { key: string; done: number; state: 'met' | 'partial' | 'empty'; current: boolean };

/**
 * Son `count` haftanın/ayın özeti (en eskiden bugüne). Dönemlik ve tek seferlik hedeflerde tek öğe döner.
 * Hedef oluşturulmadan önceki boş dönemler gösterilmez (geriye tarihli kayıt varsa gösterilir).
 */
export function recentPeriodHistory(
  goal: MilestoneGoal,
  date: string,
  count = 6,
  term?: MilestoneTerm | null,
): PeriodHistoryItem[] {
  const summarize = (key: string, current: boolean): PeriodHistoryItem => {
    const done = goal.completions.filter((c) => periodKey(goal.period, c.date, term) === key).length;
    return { key, done, current, state: done >= goal.targetCount ? 'met' : done > 0 ? 'partial' : 'empty' };
  };
  if (goal.period === 'term' || goal.period === 'once') return [summarize(periodKey(goal.period, date, term), true)];
  const createdKey = periodKey(goal.period, new Date(goal.createdAt).toISOString().slice(0, 10));
  const keys: string[] = [];
  if (goal.period === 'monthly') {
    const [y, m] = date.split('-').map(Number);
    for (let i = count - 1; i >= 0; i--) {
      const d = new Date(Date.UTC(y, m - 1 - i, 1));
      keys.push(d.toISOString().slice(0, 7));
    }
  } else {
    const monday = mondayOf(date);
    for (let i = count - 1; i >= 0; i--) keys.push(addDays(monday, -7 * i));
  }
  const current = periodKey(goal.period, date);
  return keys
    .map((k) => summarize(k, k === current))
    .filter((item) => item.key >= createdKey || item.current || item.done > 0);
}

/**
 * Tamamlanan projeyle eşleşen aktif hedefler (tür eşleşmesi). Aynı proje bir hedefte zaten kayıtlıysa
 * o hedef tekrar önerilmez (köprü idempotent).
 */
export function matchingGoalsForProject(
  goals: readonly MilestoneGoal[] | undefined,
  project: Pick<Project, 'id' | 'kind' | 'status'>,
): MilestoneGoal[] {
  if (!goals?.length || project.status !== 'done' || !project.kind) return [];
  return goals.filter(
    (g) => !g.archived && g.linkedProjectKind === project.kind && !g.completions.some((c) => c.projectId === project.id),
  );
}

export function addMilestoneCompletion(
  goals: readonly MilestoneGoal[],
  goalId: string,
  completion: MilestoneCompletion,
): MilestoneGoal[] {
  return goals.map((g) => {
    if (g.id !== goalId) return g;
    if (completion.projectId && g.completions.some((c) => c.projectId === completion.projectId)) return g;
    return { ...g, completions: [...g.completions, completion] };
  });
}

export function removeMilestoneCompletion(goals: readonly MilestoneGoal[], goalId: string, completionId: string): MilestoneGoal[] {
  return goals.map((g) => (g.id === goalId ? { ...g, completions: g.completions.filter((c) => c.id !== completionId) } : g));
}

/** Gelecek tarihli kayıt (Worker ve istemci aynı kuralı kullanır). */
export function hasFutureCompletion(goals: readonly MilestoneGoal[] | undefined, today: string): boolean {
  return (goals ?? []).some((g) => g.completions.some((c) => c.date > today));
}

/** Boş durumda tek tıkla eklenen örnek şablon. */
export function exampleMilestoneGoal(id: string, now: number): MilestoneGoal {
  return {
    id,
    title: 'Aylık 1 fiziksel ürün (PCB / perfboard)',
    period: 'monthly',
    targetCount: 1,
    unit: 'ürün',
    linkedProjectKind: 'hardware',
    completions: [],
    archived: false,
    createdAt: now,
  };
}
