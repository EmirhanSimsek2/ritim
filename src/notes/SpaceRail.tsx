import { useState, type CSSProperties } from 'react';
import { GraduationCap, LayoutGrid, Plus } from 'lucide-react';
import type { Course, ProjectSpace } from '../lib/model';
import { listSpaces, type ResolvedSpace } from './filter';
import { useT } from '../i18n/index.ts';

const RAIL_COURSES_KEY = 'ritim-rail-courses';

function readShowCourses(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(RAIL_COURSES_KEY) === '1';
  } catch {
    return false;
  }
}

function writeShowCourses(show: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(RAIL_COURSES_KEY, show ? '1' : '0');
    }
  } catch {
    // depolama kapalıysa bellek içi durum yeterlidir
  }
}

type Props = {
  projectSpaces: readonly ProjectSpace[];
  courses?: readonly Course[];
  spaceCounts: Record<string, number>;
  selectedSpaceKey: string | null;
  onSelectSpace: (spaceKey: string | null) => void;
  onManageSpaces: () => void;
};

function shortLabel(space: ResolvedSpace): string {
  const raw = (space.code || space.name || '').trim();
  if (!raw) return '•';
  // Örn. "EE 204" → "204", "MATH 103/105" → "103", "D1" → "D1", "SERA" → "SER"
  const compact = raw.replace(/\s+/g, '');
  if (compact.length <= 3) return compact.toUpperCase();
  const num = /\d{2,3}/.exec(raw);
  if (space.type === 'course' && num) return num[0];
  return compact.slice(0, 3).toUpperCase();
}

export default function SpaceRail({
  projectSpaces,
  courses,
  spaceCounts,
  selectedSpaceKey,
  onSelectSpace,
  onManageSpaces,
}: Props) {
  const t = useT();
  const [showCourses, setShowCourses] = useState<boolean>(readShowCourses);
  const spaces = listSpaces(projectSpaces, courses);
  const allActive = selectedSpaceKey === null;
  const activeCourse = selectedSpaceKey?.startsWith('course:')
    ? spaces.courses.find((c) => c.key === selectedSpaceKey) ?? null
    : null;

  function toggleCourses() {
    setShowCourses((prev) => {
      const next = !prev;
      writeShowCourses(next);
      return next;
    });
  }

  function renderSpaceButton(space: ResolvedSpace) {
    const selected = selectedSpaceKey === space.key;
    const count = spaceCounts[space.key] ?? 0;
    const label = count > 0 ? `${space.name} (${count})` : space.name;
    return (
      <button
        key={space.key}
        type="button"
        className={`notes-rail-btn ${selected ? 'is-active' : ''}`}
        style={{ '--space-color': space.color } as CSSProperties}
        data-rail-space={space.key}
        aria-label={label}
        aria-pressed={selected}
        title={label}
        onClick={() => onSelectSpace(selected ? null : space.key)}
      >
        <span className="notes-rail-orb" aria-hidden="true" />
        <span className="notes-rail-code" aria-hidden="true">
          {shortLabel(space)}
        </span>
        {count > 0 && (
          <span className="notes-rail-badge" aria-hidden="true">
            {count > 99 ? '99+' : count}
          </span>
        )}
      </button>
    );
  }

  const courseToggleLabel = showCourses ? t('spaceRail.hideCourses') : t('spaceRail.showCourses');

  return (
    <nav
      className="card notes-space-rail"
      aria-label={t('spaceRail.label')}
      data-testid="space-rail"
    >
      <button
        type="button"
        className={`notes-rail-btn notes-rail-all ${allActive ? 'is-active' : ''}`}
        data-rail-space="all"
        aria-label={t('spaceFilter.all')}
        aria-pressed={allActive}
        title={t('spaceFilter.all')}
        onClick={() => onSelectSpace(null)}
      >
        <LayoutGrid size={17} aria-hidden="true" />
      </button>

      {spaces.projects.length > 0 && (
        <>
          <span className="notes-rail-divider" role="separator" />
          <div className="notes-rail-group" aria-label={t('spaceFilter.projects')}>
            {spaces.projects.map(renderSpaceButton)}
          </div>
        </>
      )}

      {spaces.courses.length > 0 && (
        <>
          <span className="notes-rail-divider" role="separator" />
          <button
            type="button"
            className={`notes-rail-btn notes-rail-courses-toggle ${showCourses ? 'is-open' : ''} ${!showCourses && activeCourse ? 'is-active' : ''}`}
            style={activeCourse ? ({ '--space-color': activeCourse.color } as CSSProperties) : undefined}
            data-testid="rail-toggle-courses-btn"
            aria-label={courseToggleLabel}
            aria-expanded={showCourses}
            title={courseToggleLabel}
            onClick={toggleCourses}
          >
            <GraduationCap size={16} aria-hidden="true" />
            {!showCourses && activeCourse && (
              <span className="notes-rail-mini-dot" aria-hidden="true" />
            )}
          </button>
          {showCourses && (
            <div className="notes-rail-group" aria-label={t('spaceFilter.courses')}>
              {spaces.courses.map(renderSpaceButton)}
            </div>
          )}
        </>
      )}

      <span className="notes-rail-divider notes-rail-divider-end" role="separator" />
      <button
        type="button"
        className="notes-rail-btn notes-rail-manage"
        data-testid="rail-manage-spaces-btn"
        aria-label={t('spaceFilter.manage')}
        title={t('spaceFilter.manage')}
        onClick={onManageSpaces}
      >
        <Plus size={16} aria-hidden="true" />
      </button>
    </nav>
  );
}
