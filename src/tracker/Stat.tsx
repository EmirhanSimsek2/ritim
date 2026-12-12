import type { ReactNode } from 'react';

export default function Stat({
  icon,
  label,
  value,
  note,
  color,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  note: string;
  color: string;
}) {
  return (
    <article className={'stat-card ' + color}>
      <div>
        <span className="stat-label">{label}</span>
        <span className="stat-icon">{icon}</span>
      </div>
      <strong>{value}</strong>
      <p title={note}>{note}</p>
    </article>
  );
}
