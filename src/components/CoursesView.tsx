import { BookOpen, Plus, ArrowRight } from 'lucide-react';
import { COURSES } from '../lib/model';
import { localizedDuration } from '../lib/display';
import type { ReactNode } from 'react';
import type { TrackerState, Exam } from '../lib/model';
import { useT } from '../i18n/index.ts';

type Props = {
  state: TrackerState;
  exams: Exam[];
  examCard: (exam: Exam) => ReactNode;
  readOnly?: boolean;
  onAddExam: () => void;
  onStudyCourse: (id: string) => void;
};

export default function CoursesView({ state, exams, examCard, readOnly = false, onAddExam, onStudyCourse }: Props) {
  const t = useT();
  const duration = (seconds: number) => localizedDuration(seconds, t);
  return (
    <>
      <div className="course-grid">
        {COURSES.map((c) => {
          const es = state.entries.filter((e) => e.kind === 'study' && e.subject === c.id);
          return (
            <section className="card course-card" key={c.id}>
              <span
                className="course-symbol"
                style={{ background: c.color + '1a', color: c.color }}
              >
                <BookOpen size={23} />
              </span>
              <small>{c.code}</small>
              <h2>{c.name}</h2>
              <div>
                <strong>{duration(es.reduce((a, e) => a + (e.seconds ?? 0), 0))}</strong>
                <span>{t('courses.sessions', { count: es.length })}</span>
              </div>
              <button
                className="text-button"
                onClick={() => {
                  onStudyCourse(c.id);
                }}
              >
                {t('courses.study')} <ArrowRight size={16} />
              </button>
            </section>
          );
        })}
      </div>
      <section className="card">
        <div className="card-heading">
          <div>
            <h2>{t('courses.calTitle')}</h2>
            <p>{t('courses.calSub')}</p>
          </div>
          <button className="button secondary" disabled={readOnly} onClick={onAddExam}>
            <Plus size={16} />
            {t('courses.addDate')}
          </button>
        </div>
        <div className="calendar-list">
          {exams.map((e) => (
            <div className="calendar-item" key={e.id}>
              {examCard(e)}
              <div className="exam-detail">
                <p>{e.note}</p>
                <small>{t('courses.source', { source: e.source })}</small>
                {!e.start && <span className="pill">{t('courses.noExactDay')}</span>}
                {e.end && e.end !== e.start && (
                  <span className="pill">{t('courses.dateRange')}</span>
                )}
              </div>
            </div>
          ))}
        </div>
        <p className="helper">{t('courses.helper')}</p>
      </section>
    </>
  );
}
