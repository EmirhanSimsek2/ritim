import { LoaderCircle } from 'lucide-react';
import { useT } from '../i18n/index.ts';
import '../tab-loading.css';

type Props = {
  label?: string;
};

export default function TabLoading({ label }: Props) {
  const t = useT();
  return (
    <section
      className="card tab-loading"
      role="status"
      aria-live="polite"
      data-testid="tab-loading"
    >
      <span className="tab-loading-icon" aria-hidden="true">
        <LoaderCircle size={20} className="spin" />
      </span>
      <p>{label ?? t('tabLoading.default')}</p>
    </section>
  );
}
