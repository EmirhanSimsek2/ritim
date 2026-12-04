import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';

type Props = {
  title: string;
  count?: number;
  testId?: string;
  defaultOpen?: boolean;
  children: ReactNode;
};

// §9.1: Ekler/Çizim/Ses yalnızca içerik varken görünür; yerel <details> klavye ve ekran okuyucuyla katlanır.
export default function CollapsibleSection({
  title,
  count,
  testId,
  defaultOpen = true,
  children,
}: Props) {
  return (
    <details className="note-section" open={defaultOpen} data-testid={testId}>
      <summary className="note-section-summary">
        <ChevronRight size={14} className="note-section-chevron" aria-hidden="true" />
        <span className="note-section-title">{title}</span>
        {typeof count === 'number' && count > 0 && <span className="notes-count">{count}</span>}
      </summary>
      <div className="note-section-body">{children}</div>
    </details>
  );
}
