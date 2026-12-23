import { Repeat2 } from 'lucide-react';
import { resolveCourses } from '../lib/academics';
import type { TrackerState } from '../lib/model';
import { dueLearnings } from '../lib/learnings';
import { useT } from '../i18n/index.ts';
import { LearningText } from './LearningsCard';

/** Günüm: 1, 3, 7 ve 30 gün önce öğrenilenleri tekrar için gösterir (aralıklı tekrar). */
export default function LearningReviewCard({ state, date }: { state: TrackerState; date: string }) {
  const t = useT();
  const due = dueLearnings(state, date);
  if (due.length === 0) return null;
  const courses = resolveCourses(state);
  return (
    <section className="card learnings-card learning-review-card" data-testid="learning-review-card">
      <div className="card-heading">
        <div>
          <h2>{t('review.learnTitle')}</h2>
          <p>{t('review.learnHint')}</p>
        </div>
        <Repeat2 size={18} aria-hidden="true" />
      </div>
      {due.map(({ date: source, daysAgo, items }) => (
        <div className="learning-day" key={source} data-review-days={daysAgo}>
          <h3>{t(daysAgo === 1 ? 'review.learnYesterday' : 'review.learnDaysAgo', { count: daysAgo })}</h3>
          <ul className="learning-list">
            {items.map((item) => (
              <li key={item.id}>
                <LearningText item={item} courses={courses} />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
