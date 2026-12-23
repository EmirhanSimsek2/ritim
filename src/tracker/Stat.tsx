import type { ReactNode } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';

/** `expanded` marks a box that opens content below it; without it the box opens a form. */
export type StatAction = { onClick: () => void; expanded?: boolean; controls?: string };

export default function Stat({
  icon,
  label,
  value,
  note,
  color,
  action,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  note: string;
  color: string;
  /** Makes the whole box a button. Leave it out when unavailable: a disabled button would fade the value. */
  action?: StatAction;
}) {
  const Chevron = action?.expanded === undefined ? ChevronRight : ChevronDown;
  const content = (
    <>
      <div>
        <span className="stat-label">{label}</span>
        <span className="stat-icon">{icon}</span>
      </div>
      <strong>
        {value}
        {action && <Chevron size={16} aria-hidden="true" />}
      </strong>
      <p title={note}>{note}</p>
    </>
  );
  return action ? (
    <button
      type="button"
      className={'stat-card stat-action ' + color}
      aria-expanded={action.expanded}
      aria-controls={action.controls}
      onClick={action.onClick}
    >
      {content}
    </button>
  ) : (
    <article className={'stat-card ' + color}>{content}</article>
  );
}
