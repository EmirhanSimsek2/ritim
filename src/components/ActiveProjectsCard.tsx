import { ArrowRight, CalendarPlus, Check, FolderKanban } from 'lucide-react';
import {
  activeProjects,
  daysUntilDate,
  nextProjectStep,
  resolveProjectWipLimit,
  type Project,
  type ProjectKind,
} from '../lib/projects';
import { today } from '../lib/model';
import { useT } from '../i18n/index.ts';
import '../active-projects.css';

type Props = {
  projects: readonly Project[];
  wipLimit?: number;
  todayDate?: string;
  readOnly?: boolean;
  saving?: boolean;
  onCompleteStep: (project: Project, stepId: string) => void;
  onAddToPlan: (project: Project) => void;
  onOpenProject: (projectId: string) => void;
  onOpenProjects: () => void;
};

export default function ActiveProjectsCard({
  projects = [],
  wipLimit,
  todayDate,
  readOnly = false,
  saving = false,
  onCompleteStep,
  onAddToPlan,
  onOpenProject,
  onOpenProjects,
}: Props) {
  const t = useT();
  const active = activeProjects(projects);
  if (active.length === 0) return null;

  const limit = resolveProjectWipLimit(wipLimit);
  const over = active.length > limit;
  const currentToday = todayDate ?? today();
  const busy = readOnly || saving;

  const kindLabel: Record<ProjectKind, string> = {
    school: t('proj.kindSchool'),
    hardware: t('proj.kindHardware'),
    software: t('proj.kindSoftware'),
    other: t('proj.kindOther'),
  };

  function duePill(dueDate: string): { label: string; tone: 'ok' | 'warn' } {
    const diff = daysUntilDate(dueDate, currentToday);
    if (diff < 0) return { label: t('proj.dueOverdue', { days: Math.abs(diff) }), tone: 'warn' };
    if (diff === 0) return { label: t('proj.dueToday'), tone: 'warn' };
    return { label: t('proj.dueInDays', { days: diff }), tone: diff <= 3 ? 'warn' : 'ok' };
  }

  return (
    <section className="card active-projects-card" data-testid="active-projects-card" aria-label={t('homeProj.title')}>
      <div className="active-projects-head">
        <span className="active-projects-icon" aria-hidden="true">
          <FolderKanban size={18} />
        </span>
        <div>
          <h2>{t('homeProj.title')}</h2>
          <p className={over ? 'is-over' : undefined}>
            {over
              ? t('homeProj.overLimit', { active: active.length, limit })
              : t('homeProj.summary', { active: active.length, limit })}
          </p>
        </div>
      </div>

      <ul className="active-projects-list">
        {active.map((project) => {
          const next = nextProjectStep(project);
          const due = project.dueDate ? duePill(project.dueDate) : null;
          return (
            <li key={project.id} className="active-projects-item" data-active-project={project.id}>
              <div className="active-projects-top">
                <button
                  type="button"
                  className="active-projects-name"
                  onClick={() => onOpenProject(project.id)}
                >
                  {project.name}
                </button>
                <span className="active-projects-pills">
                  {project.kind && <span className="active-projects-pill">{kindLabel[project.kind]}</span>}
                  {due && (
                    <span className="active-projects-pill" data-tone={due.tone}>
                      {due.label}
                    </span>
                  )}
                </span>
              </div>
              <div className="active-projects-row">
                {next ? (
                  <span className="active-projects-step">
                    <button
                      type="button"
                      className="active-projects-check"
                      data-complete-step={next.id}
                      aria-label={t('homeProj.completeStep', { text: next.text })}
                      title={t('homeProj.completeStep', { text: next.text })}
                      disabled={busy}
                      onClick={() => onCompleteStep(project, next.id)}
                    >
                      <Check size={13} aria-hidden="true" />
                    </button>
                    <span>{next.text}</span>
                  </span>
                ) : (
                  <span className="active-projects-step is-empty">{t('homeProj.noNextStep')}</span>
                )}
                <button
                  type="button"
                  className="text-button active-projects-plan"
                  data-plan-project={project.id}
                  disabled={busy}
                  onClick={() => onAddToPlan(project)}
                >
                  <CalendarPlus size={14} aria-hidden="true" />
                  {t('homeProj.planStep')}
                </button>
              </div>
            </li>
          );
        })}
      </ul>

      <button type="button" className="text-button" onClick={onOpenProjects}>
        {t('homeProj.openAll')} <ArrowRight size={15} aria-hidden="true" />
      </button>
    </section>
  );
}
