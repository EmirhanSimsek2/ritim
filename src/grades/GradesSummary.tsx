import { Fragment, useId, useState, type ReactNode } from 'react';
import { AlertTriangle, ChevronDown } from 'lucide-react';
import { useT } from '../i18n/index.ts';
import type { CourseResult, GradeCourse } from '../lib/grades';
import { fmt, GradeRules } from './GradeCourseCard';

type Row = { course: GradeCourse; result: CourseResult };

/**
 * One row per course; the details open under the row. They mount on the first opening and then stay mounted while
 * closed, so a half-typed grade is not lost.
 */
export default function GradesSummary({ rows, details }: { rows: readonly Row[]; details: (row: Row) => ReactNode }) {
  const t = useT();
  const baseId = useId();
  const [open, setOpen] = useState<Record<string, boolean>>({});

  return (
    <section className="card grades-summary" data-testid="grades-summary">
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">{t('grades.colCourse')}</th>
              <th scope="col">{t('grades.colAverage')}</th>
              <th scope="col">{t('grades.colGraded')}</th>
              <th scope="col">{t('grades.rules')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const { course, result } = row;
              const expanded = open[course.id] ?? false;
              const bodyId = `${baseId}-${course.id}`;
              return (
                <Fragment key={course.id}>
                  <tr
                    className="grades-summary-row"
                    data-summary-course={course.id}
                    data-fail={result.rules.some((r) => r.status === 'fail') ? '1' : '0'}
                  >
                    <th scope="row">
                      <button
                        type="button"
                        className="grades-summary-toggle"
                        aria-expanded={expanded}
                        aria-controls={bodyId}
                        aria-label={t('grades.detailsAria', { code: course.code })}
                        onClick={() => setOpen({ ...open, [course.id]: !expanded })}
                      >
                        <ChevronDown size={16} aria-hidden="true" />
                        <span>
                          <strong>{course.code}</strong>
                          {course.name && <small>{course.name}</small>}
                        </span>
                      </button>
                      {course.unconfirmed && (
                        <span className="grade-badge warn">
                          <AlertTriangle size={12} aria-hidden="true" /> {t('grades.unconfirmed')}
                        </span>
                      )}
                    </th>
                    <td className="grades-summary-average" data-testid="grade-average">
                      {result.average === null ? <span>{t('grades.noGrades')}</span> : <b>{fmt(result.average)}</b>}
                    </td>
                    <td>
                      <span className="grades-summary-share">
                        <progress max={Math.max(result.totalWeight, 1)} value={result.gradedWeight} aria-hidden="true" />
                        {fmt(result.gradedWeight)} / {fmt(result.totalWeight)}
                      </span>
                    </td>
                    <td>{result.rules.length > 0 ? <GradeRules course={course} result={result} /> : '—'}</td>
                  </tr>
                  <tr className="grades-summary-details" id={bodyId} hidden={!expanded}>
                    <td colSpan={4}>{open[course.id] !== undefined && details(row)}</td>
                  </tr>
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
