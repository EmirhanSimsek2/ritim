import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { useTrackerFormat } from './shared';

/** My day (phone): the less urgent cards behind one closed row that names what is inside. */
export default function TodayMore({ contents, children }: { contents: string[]; children: ReactNode }) {
  const { t } = useTrackerFormat();
  return (
    <details className="today-more" data-testid="today-more">
      <summary>
        <span>
          <strong>{t('today.more')}</strong>
          <small>{contents.join(' · ')}</small>
        </span>
        <ChevronDown size={18} aria-hidden="true" />
      </summary>
      {children}
    </details>
  );
}
