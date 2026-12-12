import { useMemo } from 'react';
import { ArrowRight, Check, Lock, X } from 'lucide-react';
import { useT } from '../i18n/index.ts';
import { courseStatus, normCode, prereqGraph, type AcademicCourse } from '../lib/academic';
import { STATUS_KEYS } from './CurriculumTable';

/** Prerequisite links both ways: course ← prerequisites, and which unfinished courses block which others. */
export default function PrereqPanel({ courses }: { courses: readonly AcademicCourse[] }) {
  const t = useT();
  const graph = useMemo(() => prereqGraph(courses), [courses]);
  const byCode = useMemo(() => {
    const map = new Map<string, AcademicCourse>();
    for (const c of courses) {
      map.set(normCode(c.code), c);
      if (c.takenAs) map.set(normCode(c.takenAs), c);
    }
    return map;
  }, [courses]);
  const withPrereqs = courses.filter((c) => c.prereqs.length > 0);
  const blockers = courses
    .map((c) => ({ course: c, status: courseStatus(c), blocks: graph.get(normCode(c.code))?.blocks ?? [] }))
    .filter((b) => b.blocks.length > 0 && b.status !== 'passed');

  return (
    <section className="card academic-prereqs" data-testid="academic-prereqs">
      <div className="card-heading">
        <div>
          <h2>{t('acad.prereqTitle')}</h2>
          <p>{t('acad.prereqHelp')}</p>
        </div>
      </div>
      {withPrereqs.length === 0 ? (
        <p className="helper">{t('acad.prereqEmpty')}</p>
      ) : (
        <ul className="academic-prereq-list">
          {withPrereqs.map((c) => {
            const missing = graph.get(normCode(c.code))?.missing ?? [];
            return (
              <li key={c.id} data-locked={missing.length && courseStatus(c) !== 'passed' ? '1' : '0'}>
                <strong>
                  {missing.length > 0 && courseStatus(c) !== 'passed' && <Lock size={13} aria-label={t('acad.locked')} />} {c.code}
                </strong>
                <span className="academic-prereq-arrow">←</span>
                {c.prereqs.map((code) => {
                  const ok = !missing.includes(code);
                  return (
                    <span key={code} className="academic-chip" data-ok={ok ? '1' : '0'}>
                      {ok ? <Check size={12} aria-hidden="true" /> : <X size={12} aria-hidden="true" />} {code}
                      <span className="sr-only">
                        {' '}
                        {ok ? t('acad.prereqMet') : t('acad.prereqMissing')}
                      </span>
                    </span>
                  );
                })}
              </li>
            );
          })}
        </ul>
      )}
      {blockers.length > 0 && (
        <>
          <h3>{t('acad.blockingTitle')}</h3>
          <ul className="academic-prereq-list" data-testid="academic-blocking">
            {blockers.map(({ course, status, blocks }) => (
              <li key={course.id} data-locked="1">
                <strong>{course.code}</strong>
                <span className="academic-status" data-status={status}>
                  {t(STATUS_KEYS[status])}
                </span>
                <ArrowRight size={14} aria-label={t('acad.blocks')} />
                {blocks.map((code) => (
                  <span key={code} className="academic-chip" data-ok="0">
                    {code}
                    {byCode.get(normCode(code))?.name ? ` · ${byCode.get(normCode(code))!.name}` : ''}
                  </span>
                ))}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
