import { useState, type FormEvent } from 'react';
import { CalendarPlus, Check, Plus, X } from 'lucide-react';
import { MAX_STEPS_PER_PROJECT, nextProjectStep, stepProgress, type Project } from '../lib/projects';
import { useT } from '../i18n/index.ts';

type Props = {
  project: Project;
  busy: boolean;
  onAddStep: (text: string) => Promise<boolean>;
  onToggleStep: (stepId: string) => void;
  onRemoveStep: (stepId: string) => void;
  onAddToPlan?: () => void;
};

export default function ProjectStepsSection({
  project,
  busy,
  onAddStep,
  onToggleStep,
  onRemoveStep,
  onAddToPlan,
}: Props) {
  const t = useT();
  const [text, setText] = useState('');
  const steps = project.steps ?? [];
  const next = nextProjectStep(project);
  const { done, total } = stepProgress(project);
  const atLimit = steps.length >= MAX_STEPS_PER_PROJECT;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const clean = text.trim();
    if (!clean || busy || atLimit) return;
    const ok = await onAddStep(clean);
    if (ok) setText('');
  }

  return (
    <div className="projects-steps-block" data-testid="project-steps-section">
      <div className="projects-section-head">
        <h3>
          {t('proj.stepsHeading')}
          {total > 0 && <span className="projects-parts-count">{t('proj.stepsProgress', { done, total })}</span>}
        </h3>
        {onAddToPlan && (project.status === 'active' || project.status === 'parked') && (
          <button
            type="button"
            className="text-button"
            data-testid="project-add-to-plan"
            disabled={busy}
            onClick={onAddToPlan}
          >
            <CalendarPlus size={14} aria-hidden="true" />
            {t('proj.addToPlan')}
          </button>
        )}
      </div>

      <form className="projects-step-form" onSubmit={(event) => void handleSubmit(event)}>
        <input
          className="projects-step-input"
          value={text}
          maxLength={160}
          placeholder={t('proj.stepPlaceholder')}
          aria-label={t('proj.stepPlaceholder')}
          disabled={busy || atLimit}
          onChange={(event) => setText(event.target.value)}
        />
        <button
          type="submit"
          className="button secondary"
          data-testid="project-add-step-btn"
          disabled={busy || atLimit || !text.trim()}
        >
          <Plus size={15} aria-hidden="true" />
          <span>{t('proj.addStep')}</span>
        </button>
      </form>
      {atLimit && (
        <p className="projects-steps-empty" data-testid="project-step-limit">
          {t('proj.stepLimitReached', { max: MAX_STEPS_PER_PROJECT })}
        </p>
      )}

      {steps.length === 0 ? (
        <p className="projects-steps-empty">{t('proj.emptySteps')}</p>
      ) : (
        <ul className="projects-steps-list">
          {steps.map((step) => {
            const isNext = next?.id === step.id;
            return (
              <li
                key={step.id}
                className={`projects-step-row ${step.done ? 'is-done' : ''} ${isNext ? 'is-next' : ''}`}
                data-step-id={step.id}
                data-step-next={isNext ? 'true' : undefined}
              >
                <button
                  type="button"
                  className="projects-step-check"
                  aria-pressed={step.done}
                  aria-label={t('proj.stepToggle', { text: step.text })}
                  disabled={busy}
                  onClick={() => onToggleStep(step.id)}
                >
                  {step.done && <Check size={13} aria-hidden="true" />}
                </button>
                <span className="projects-step-text">
                  {isNext && <span className="projects-next-pill">{t('proj.nextStepPrefix')}</span>}
                  <span>{step.text}</span>
                </span>
                <button
                  type="button"
                  className="icon-button projects-step-remove"
                  aria-label={t('proj.stepRemove', { text: step.text })}
                  disabled={busy}
                  onClick={() => onRemoveStep(step.id)}
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
