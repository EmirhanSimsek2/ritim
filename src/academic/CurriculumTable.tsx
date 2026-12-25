import { Fragment, useMemo, useState } from 'react';
import { ChevronDown, Lock, Pencil } from 'lucide-react';
import { useT, type MessageKey } from '../i18n/index.ts';
import {
  courseStatus,
  groupBySemester,
  isDropped,
  latestAttempt,
  latestGraded,
  normCode,
  prereqGraph,
  type Academic,
  type AcademicCourse,
  type CourseStatus,
} from '../lib/academic';
import { usePhoneViewport } from '../lib/device';
import AcademicCourseEditor from './AcademicCourseEditor';
import DropCourseControl from './DropCourseControl';
import { currentSemesterKey, semesterKey } from './current-semester';
import { useFormatNumber } from './format';

type Props = {
  academic: Academic;
  disabled: boolean;
  onSave: (course: AcademicCourse) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
  onDrop: (id: string) => Promise<boolean>;
  onUndoDrop: (id: string) => Promise<boolean>;
};

export const STATUS_KEYS: Record<CourseStatus, MessageKey> = {
  passed: 'acad.status.passed',
  taking: 'acad.status.taking',
  failed: 'acad.status.failed',
  notTaken: 'acad.status.notTaken',
};

export function semesterLabel(t: ReturnType<typeof useT>, year: number | null, season: 'fall' | 'spring' | null) {
  if (year === null || season === null) return t('acad.semesterOther');
  return t(season === 'fall' ? 'acad.semesterFall' : 'acad.semesterSpring', { year });
}

/**
 * Curriculum per semester (1st year fall → 4th year spring); rows open an inline editor. From 761px up only the
 * current semester starts open; phones list every semester.
 */
export default function CurriculumTable({ academic, disabled, onSave, onDelete, onDrop, onUndoDrop }: Props) {
  const t = useT();
  const fmt = useFormatNumber();
  const [editing, setEditing] = useState<string | null>(null);
  const graph = useMemo(() => prereqGraph(academic.courses), [academic.courses]);
  const semesters = useMemo(() => groupBySemester(academic.courses), [academic.courses]);
  const phone = usePhoneViewport();
  // Fixed at mount: saving a course must not close the semester it is in.
  const [initialKey] = useState(() => currentSemesterKey(semesters));
  const [toggled, setToggled] = useState<Record<string, boolean>>({});

  return (
    <section className={`card academic-curriculum ${phone ? '' : 'is-compact'}`} data-testid="academic-curriculum">
      <div className="card-heading">
        <div>
          <h2>{t('acad.curriculumTitle')}</h2>
          <p>{t('acad.curriculumHelp')}</p>
        </div>
      </div>
      {semesters.map((sem) => {
        const credits = sem.courses.reduce((sum, c) => sum + (c.credit ?? 0), 0);
        const ects = sem.courses.reduce((sum, c) => sum + (c.ects ?? 0), 0);
        const key = semesterKey(sem);
        const title = semesterLabel(t, sem.year, sem.season);
        const totals = t('acad.semesterTotals', { credits: fmt(credits), ects: fmt(ects) });
        const table = (
          <div className="table-scroll">
            <table className="academic-table">
              <thead>
                <tr>
                  <th scope="col">{t('acad.colCode')}</th>
                  <th scope="col">{t('acad.colName')}</th>
                  <th scope="col">{t('acad.colType')}</th>
                  <th scope="col">{t('acad.colCredit')}</th>
                  <th scope="col">{t('acad.colEcts')}</th>
                  <th scope="col">{t('acad.colStatus')}</th>
                  <th scope="col">{t('acad.colGrade')}</th>
                  <th scope="col">{t('acad.colTerm')}</th>
                  <th scope="col">
                    <span className="sr-only">{t('acad.colActions')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {sem.courses.map((course) => {
                  const status = courseStatus(course);
                  const missing = graph.get(normCode(course.code))?.missing ?? [];
                  const locked = missing.length > 0 && status !== 'passed';
                  const graded = latestGraded(course);
                  return (
                    <Fragment key={course.id}>
                      <tr data-status={status} data-course={course.code} data-locked={locked ? '1' : '0'}>
                        <th scope="row">
                          {course.code}
                          {course.takenAs && <small className="academic-taken">{t('acad.takenAs', { code: course.takenAs })}</small>}
                        </th>
                        <td>
                          {course.name}
                          {locked && (
                            <small className="academic-lock">
                              <Lock size={12} aria-hidden="true" /> {t('acad.lockedBy', { codes: missing.join(', ') })}
                            </small>
                          )}
                          {course.note && <small className="academic-row-note">{course.note}</small>}
                          {(isDropped(course) || latestAttempt(course)?.grade === null) && (
                            <DropCourseControl
                              code={course.code}
                              dropped={isDropped(course)}
                              disabled={disabled}
                              onDrop={() => onDrop(course.id)}
                              onUndo={() => onUndoDrop(course.id)}
                            />
                          )}
                        </td>
                        <td>{course.required ? 'Z' : 'S'}</td>
                        <td>{fmt(course.credit)}</td>
                        <td>{fmt(course.ects)}</td>
                        <td>
                          <span className="academic-status" data-status={status}>
                            {isDropped(course) ? t('acad.status.dropped') : t(STATUS_KEYS[status])}
                          </span>
                        </td>
                        <td>
                          {status === 'taking' && graded ? t('acad.previousGrade', { grade: graded.grade! }) : (graded?.grade ?? '—')}
                        </td>
                        <td>{latestAttempt(course)?.term ?? '—'}</td>
                        <td>
                          <button
                            type="button"
                            className="icon-button"
                            aria-label={t('acad.editCourse', { code: course.code })}
                            disabled={disabled}
                            onClick={() => setEditing(editing === course.id ? null : course.id)}
                          >
                            <Pencil size={14} />
                          </button>
                        </td>
                      </tr>
                      {editing === course.id && (
                        <tr className="academic-edit-row">
                          <td colSpan={9}>
                            <AcademicCourseEditor
                              course={course}
                              existingIds={academic.courses.map((c) => c.id)}
                              disabled={disabled}
                              onCancel={() => setEditing(null)}
                              onSave={async (next) => {
                                if (await onSave(next)) setEditing(null);
                              }}
                              onDelete={async () => {
                                if (await onDelete(course.id)) setEditing(null);
                              }}
                            />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        );
        if (phone)
          return (
            <div className="academic-semester" key={key}>
              <h3>
                {title}
                <small>{totals}</small>
              </h3>
              {table}
            </div>
          );
        const passed = sem.courses.filter((c) => courseStatus(c) === 'passed').length;
        const taking = sem.courses.filter((c) => courseStatus(c) === 'taking').length;
        return (
          <details
            className="academic-semester"
            key={key}
            data-semester={key}
            open={toggled[key] ?? key === initialKey}
            onToggle={(e) => {
              const { open } = e.currentTarget;
              setToggled((prev) => ({ ...prev, [key]: open }));
            }}
          >
            <summary>
              <ChevronDown size={16} aria-hidden="true" />
              <h3>{title}</h3>
              <small>
                {t('acad.semesterProgress', { passed, total: sem.courses.length })}
                {taking > 0 && ` · ${t('acad.semesterTaking', { count: taking })}`} · {totals}
              </small>
            </summary>
            {table}
          </details>
        );
      })}
    </section>
  );
}
