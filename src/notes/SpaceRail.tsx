import { LayoutGrid, Plus } from 'lucide-react';
import type { CSSProperties } from 'react';
import type { ProjectSpace } from '../lib/model';
import { listSpaces, type ResolvedSpace } from './filter';
import { useT } from '../i18n/index.ts';

type Props = {
  projectSpaces: readonly ProjectSpace[];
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
  spaceCounts,
  selectedSpaceKey,
  onSelectSpace,
  onManageSpaces,
}: Props) {
  const t = useT();
  const spaces = listSpaces(projectSpaces);
  const allActive = selectedSpaceKey === null;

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
        {count > 0 && <span className="notes-rail-badge" aria-hidden="true">{count > 99 ? '99+' : count}</span>}
      </button>
    );
  }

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
          <div className="notes-rail-group" aria-label={t('spaceFilter.courses')}>
            {spaces.courses.map(renderSpaceButton)}
          </div>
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
