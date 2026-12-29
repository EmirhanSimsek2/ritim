import { Fragment, type ReactNode } from 'react';
import { ArrowRight, CalendarDays } from 'lucide-react';
import Empty from '../components/Empty';
import { activeTerm } from '../lib/academics';
import { droppedCourseFilter } from '../lib/course-filter';
import { examSortDate } from '../lib/exams';
import { formatDate, today, type Exam, type TrackerState } from '../lib/model';
import { collectExtraDeadlines, withoutListedExams, type ExtraDeadline } from '../lib/upcoming-deadlines';
import { useTrackerFormat, type ResolvedCourses } from './shared';
import { useCanvasCourses } from './useCanvasCourses';

const PHONE_ROWS = 3;
const WIDE_PROJECTS = 2;
const WIDE_CANVAS = 3;

/** My day: the next exams, Canvas assignments and project deadlines. Phones show the nearest three of all of them. */
export default function HorizonCard({
  demo,
  readOnly,
  state,
  courses,
  upcoming,
  phone,
  examCard,
  onNavigate,
  onOpenProject,
}: {
  demo: boolean;
  readOnly: boolean;
  state: TrackerState;
  courses: ResolvedCourses;
  /** Exams that are not over yet, nearest first, undated ones last. */
  upcoming: Exam[];
  phone: boolean;
  examCard: (exam: Exam) => ReactNode;
  onNavigate: (tab: string) => void;
  onOpenProject: (projectId: string | null) => void;
}) {
  const { t, intl } = useTrackerFormat();
  const canvasCourses = useCanvasCourses({ demo, readOnly });
  const deadlines = withoutListedExams(
    collectExtraDeadlines({
      projects: state.projects ?? [],
      canvasCourses,
      courses,
      isLeft: droppedCourseFilter(state.academic?.courses),
      todayDate: today(),
    }),
    state.exams,
  );
  // Each kind has its own limit, so a week full of assignments does not hide the projects.
  const wideDeadlines = [
    ...deadlines.filter((item) => item.kind === 'project').slice(0, WIDE_PROJECTS),
    ...deadlines.filter((item) => item.kind === 'canvas').slice(0, WIDE_CANVAS),
  ].sort((a, b) => a.date.localeCompare(b.date));
  const deadlineRow = (item: ExtraDeadline) => (
    <div className="exam" key={item.id} data-testid="today-extra-deadline">
      <span className="exam-date">
        <strong>{new Date(item.date + 'T12:00Z').getUTCDate()}</strong>
        <small>
          {new Date(item.date + 'T12:00Z').toLocaleDateString(intl, { month: 'short' })}
        </small>
      </span>
      <div>
        <strong>{item.title}</strong>
        <p>
          {t(item.kind === 'project' ? 'courses.deadlineProject' : 'courses.deadlineCanvas')}
          {item.subtitle ? ` · ${item.subtitle}` : ''}
        </p>
        <small>{[formatDate(item.date, false, intl), item.time].filter(Boolean).join(' · ')}</small>
      </div>
      {item.kind === 'project' && (
        <button
          type="button"
          className="icon-button"
          aria-label={t('courses.openProject')}
          onClick={() => onOpenProject(item.projectId)}
        >
          <ArrowRight size={15} />
        </button>
      )}
    </div>
  );
  // Stable sort: exams stay ahead of deadlines on the same day.
  const nearest = () => {
    const weekOneStart = activeTerm(state).weekOneStart;
    return [
      ...upcoming.map((exam) => ({
        key: `exam:${exam.id}`,
        date: examSortDate(exam, weekOneStart) ?? '9999-12-31',
        row: examCard(exam),
      })),
      ...deadlines.map((item) => ({ key: item.id, date: item.date, row: deadlineRow(item) })),
    ]
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(0, PHONE_ROWS)
      .map(({ key, row }) => <Fragment key={key}>{row}</Fragment>);
  };
  return (
    <section className="card horizon-card">
      <div className="card-heading">
        <div>
          <h2>{t('today.horizonTitle')}</h2>
        </div>
        <CalendarDays size={20} />
      </div>
      {phone ? (
        nearest()
      ) : (
        <>
          {upcoming.slice(0, 3).map(examCard)}
          {wideDeadlines.map(deadlineRow)}
        </>
      )}
      {!upcoming.length && deadlines.length === 0 && <Empty>{t('today.noExams')}</Empty>}
      <button
        className="text-button card-link"
        onClick={() => onNavigate('courses')}
      >
        {t('today.openCalendar')} <ArrowRight size={16} />
      </button>
    </section>
  );
}
