import { useState, type RefObject } from 'react';
import { useLocalizeText, useT } from '../i18n/index.ts';
import { activeCourses } from '../lib/academics';
import { updateLearnings, type LearningAction } from '../lib/learnings';
import { addMilestoneCompletion, matchingGoalsForProject } from '../lib/milestone-goals';
import { blankDay, today, type ProjectSpace } from '../lib/model';
import type { ProjectSpaceAction } from '../lib/project-spaces';
import { buildProjectPlanBlock, markProjectStepDone, upsertProject, type Project } from '../lib/projects';
import { blocksSchema } from '../lib/timeline';
import type { LatestRef, Notify, SaveState } from './types';

type ProjectActionsInput = {
  isOffline: boolean;
  date: string;
  isFutureDay: boolean;
  busy: RefObject<boolean>;
  latest: LatestRef;
  save: SaveState;
  setError: Notify;
  setToast: Notify;
};

export type MilestoneBridgeItem = { projectId: string; projectName: string; goalId: string; goalTitle: string };

/**
 * Günlük öğrenmeler, not alanları (project-spaces tembel yüklenir) ve projeler: adım tamamlama, bugünkü plana
 * ekleme ve v3.1 Paket 3 kilometre taşı köprüsü (tamamlanan proje → eşleşen çıktı hedefine onaylı sayım).
 */
export function useProjectActions({
  isOffline,
  date,
  isFutureDay,
  busy,
  latest,
  save,
  setError,
  setToast,
}: ProjectActionsInput) {
  const t = useT();
  const lt = useLocalizeText();
  const [milestoneBridge, setMilestoneBridge] = useState<MilestoneBridgeItem[]>([]);
  async function saveProjectsWithBridge(next: Project[], message: string) {
    return saveProjectStateWithBridge({ projects: next }, message);
  }
  // Proje + not alanı birlikte (oluştur & bağla): tek atomik save, kilometre taşı köprüsü korunur.
  async function saveProjectsAndSpaces(projects: Project[], projectSpaces: ProjectSpace[], message: string) {
    return saveProjectStateWithBridge({ projects, projectSpaces }, message);
  }
  async function saveProjectStateWithBridge(
    patch: { projects: Project[]; projectSpaces?: ProjectSpace[] },
    message: string,
  ) {
    const next = patch.projects;
    const before = latest.current.data!.projects ?? [];
    const ok = await save({ ...latest.current.data!, ...patch }, message);
    if (ok) {
      const goals = latest.current.data?.milestoneGoals;
      const queue = next
        .filter((p) => p.status === 'done' && before.find((old) => old.id === p.id)?.status !== 'done')
        .flatMap((p) =>
          matchingGoalsForProject(goals, p).map((g) => ({
            projectId: p.id,
            projectName: p.name,
            goalId: g.id,
            goalTitle: g.title,
          })),
        );
      if (queue.length) setMilestoneBridge(queue);
    }
    return ok;
  }
  async function acceptMilestoneBridge() {
    const item = milestoneBridge[0];
    if (!item) return;
    const current = latest.current.data!;
    const goals = addMilestoneCompletion(current.milestoneGoals ?? [], item.goalId, {
      id: crypto.randomUUID(),
      date: today(),
      note: item.projectName.slice(0, 80),
      projectId: item.projectId,
    });
    const ok = await save({ ...current, milestoneGoals: goals }, t('milestone.bridgeToast', { goal: item.goalTitle }));
    if (ok) setMilestoneBridge((queue) => queue.slice(1));
  }
  function skipMilestoneBridge() {
    setMilestoneBridge((queue) => queue.slice(1));
  }
  async function changeLearning(action: LearningAction) {
    if (busy.current || isFutureDay || isOffline) return false;
    try {
      const current = latest.current.data!;
      return await save(
        updateLearnings(current, date, action),
        action.type === 'remove' ? t('trk.learningRemoved') : t('trk.learningSaved'),
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('trk.learningFailed'));
      return false;
    }
  }
  async function changeProjectSpace(action: ProjectSpaceAction) {
    if (busy.current || isOffline) return false;
    try {
      // §0.8: project-spaces ilk pakete statik olarak girmez.
      const { updateProjectSpaces } = await import('../lib/project-spaces');
      if (busy.current) return false;
      const current = latest.current.data!;
      const next = updateProjectSpaces(current, action);
      const message =
        action.type !== 'archive' && action.createProject
          ? t('trk.spaceProjectCreated')
          : action.type === 'create'
          ? t('trk.spaceCreated')
          : action.type === 'archive'
            ? action.archived
              ? t('trk.spaceArchived')
              : t('trk.spaceUnarchived')
            : t('trk.spaceUpdated');
      return await save(next, message);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('trk.spaceFailed'));
      return false;
    }
  }
  async function completeProjectStep(project: Project, stepId: string) {
    if (busy.current || isOffline) return false;
    const current = latest.current.data!;
    const currentProjects = current.projects ?? [];
    const live = currentProjects.find((p) => p.id === project.id);
    if (!live) return false;
    const updated = markProjectStepDone(live, stepId, Date.now());
    if (updated === live) return true;
    return save({ ...current, projects: upsertProject(currentProjects, updated) }, t('proj.toastStepDone'));
  }
  async function addProjectToTodayPlan(project: Project) {
    if (busy.current || isOffline) return false;
    const current = latest.current.data!;
    const targetDate = today();
    const targetDay = current.days[targetDate] ?? blankDay();
    const blockId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `pb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const block = buildProjectPlanBlock(project, blockId, {
      validCourseIds: activeCourses(current).map((c) => c.id),
      fallbackActivity: current.activities.includes('Kişisel proje') ? 'Kişisel proje' : current.activities[0],
    });
    const parsed = blocksSchema.safeParse([...(targetDay.blocks ?? []), block]);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setToast(issue?.code === 'too_big' ? t('proj.planFull') : lt(issue?.message ?? t('proj.planFull')));
      return false;
    }
    return save(
      { ...current, days: { ...current.days, [targetDate]: { ...targetDay, blocks: parsed.data } } },
      t('proj.toastAddedToPlan', { name: project.name }),
    );
  }
  async function addTaskToTodayPlan(rawTitle: string, courseId?: string | null) {
    const title = rawTitle.trim().slice(0, 120);
    if (!title || busy.current || isOffline) return false;
    const current = latest.current.data!;
    const targetDate = today();
    const targetDay = current.days[targetDate] ?? blankDay();
    const blockId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `nt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const validCourses = activeCourses(current).map((c) => c.id);
    const validCourse = courseId && validCourses.includes(courseId) ? courseId : null;
    const fallbackActivity = current.activities.includes('Kişisel proje')
      ? 'Kişisel proje'
      : (current.activities[0] ?? 'Kişisel proje');
    const block = {
      id: blockId,
      lane: 'activity' as const,
      title,
      category: validCourse ? ('study' as const) : ('personal' as const),
      subject: validCourse ?? fallbackActivity,
      start: 0,
      end: 45,
      flexible: true,
      status: 'planned' as const,
      approximate: false,
      notes: '',
    };
    const parsed = blocksSchema.safeParse([...(targetDay.blocks ?? []), block]);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setToast(issue?.code === 'too_big' ? t('proj.planFull') : lt(issue?.message ?? t('proj.planFull')));
      return false;
    }
    return save(
      { ...current, days: { ...current.days, [targetDate]: { ...targetDay, blocks: parsed.data } } },
      t('notes.toastTaskPlanned', { title }),
    );
  }
  return {
    milestoneBridge,
    acceptMilestoneBridge,
    skipMilestoneBridge,
    saveProjectsWithBridge,
    saveProjectsAndSpaces,
    changeLearning,
    changeProjectSpace,
    completeProjectStep,
    addProjectToTodayPlan,
    addTaskToTodayPlan,
  };
}
