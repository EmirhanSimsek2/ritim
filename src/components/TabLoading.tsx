import { LoaderCircle } from 'lucide-react';
import '../tab-loading.css';

const TEXT = {
  defaultLabel: 'Bölüm yükleniyor…',
};

type Props = {
  label?: string;
};

export default function TabLoading({ label = TEXT.defaultLabel }: Props) {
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
      <p>{label}</p>
    </section>
  );
}
