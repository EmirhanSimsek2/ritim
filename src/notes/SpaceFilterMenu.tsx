import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Check, ChevronDown, SlidersHorizontal } from 'lucide-react';
import type { Course, ProjectSpace } from '../lib/model';
import { listSpaces, resolveSpace, type ResolvedSpace } from './filter';
import { useT } from '../i18n/index.ts';

type Props = {
  projectSpaces: readonly ProjectSpace[];
  courses?: readonly Course[];
  spaceCounts: Record<string, number>;
  selectedSpaceKey: string | null;
  initialOpen?: boolean;
  onSelectSpace: (spaceKey: string | null) => void;
  onManageSpaces: () => void;
};

function resolveByKey(
  spaceKey: string | null,
  projectSpaces: readonly ProjectSpace[],
  courses?: readonly Course[],
): ResolvedSpace | null {
  if (!spaceKey) return null;
  const [type, ...rest] = spaceKey.split(':');
  const id = rest.join(':');
  if ((type !== 'course' && type !== 'project') || !id) return null;
  return resolveSpace({ type, id }, projectSpaces, courses);
}

export default function SpaceFilterMenu({
  projectSpaces,
  courses,
  spaceCounts,
  selectedSpaceKey,
  initialOpen = false,
  onSelectSpace,
  onManageSpaces,
}: Props) {
  const t = useT();
  const TEXT = {
    filterLabel: t('spaceFilter.label'),
    allSpaces: t('spaceFilter.all'),
    coursesGroup: t('spaceFilter.courses'),
    projectsGroup: t('spaceFilter.projects'),
    manageSpaces: t('spaceFilter.manage'),
  };
  const [open, setOpen] = useState(initialOpen);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const spaces = listSpaces(projectSpaces, courses);
  const activeSpace = resolveByKey(selectedSpaceKey, projectSpaces, courses);

  useEffect(() => {
    if (!open) return;
    // Açılışta odak menüye taşınır: seçili öğe, yoksa ilk öğe (ok tuşu gezinmesi çalışsın).
    const target =
      menuRef.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]:not([disabled])') ??
      menuRef.current?.querySelector<HTMLButtonElement>(
        '[role="menuitemradio"]:not([disabled]), [role="menuitem"]:not([disabled])',
      );
    target?.focus();
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  function handleMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>(
        '[role="menuitemradio"]:not([disabled]), [role="menuitem"]:not([disabled])',
      ) ?? [],
    );
    if (items.length === 0) return;
    const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      items[(currentIndex + 1 + items.length) % items.length]?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      items[(currentIndex - 1 + items.length) % items.length]?.focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      items[0]?.focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      items[items.length - 1]?.focus();
    }
  }

  function pick(spaceKey: string | null) {
    onSelectSpace(spaceKey);
    setOpen(false);
    triggerRef.current?.focus();
  }

  function handleManage() {
    setOpen(false);
    onManageSpaces();
  }

  return (
    <div className="notes-space-dropdown" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className={`notes-filter-trigger ${activeSpace ? 'is-active' : ''}`}
        data-testid="space-filter-trigger"
        aria-label={activeSpace ? `${TEXT.filterLabel}: ${activeSpace.name}` : TEXT.filterLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        {activeSpace && (
          <i className="notes-space-dot" style={{ background: activeSpace.color }} />
        )}
        <span className="notes-filter-trigger-label">
          {activeSpace ? activeSpace.name : TEXT.allSpaces}
        </span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>

      {open && (
        <div
          ref={menuRef}
          className="notes-space-menu"
          role="menu"
          aria-label={TEXT.filterLabel}
          data-testid="space-filter-menu"
          onKeyDown={handleMenuKeyDown}
        >
          <button
            type="button"
            role="menuitemradio"
            aria-checked={selectedSpaceKey === null}
            className={`notes-space-menu-item ${selectedSpaceKey === null ? 'selected' : ''}`}
            data-space-option="all"
            onClick={() => pick(null)}
          >
            <span className="notes-space-menu-main">
              <span>{TEXT.allSpaces}</span>
            </span>
            {selectedSpaceKey === null && <Check size={14} aria-hidden="true" />}
          </button>

          <div className="notes-space-menu-group">
            <span className="notes-space-menu-heading">{TEXT.coursesGroup}</span>
            {spaces.courses.map((space) => {
              const selected = selectedSpaceKey === space.key;
              const count = spaceCounts[space.key] ?? 0;
              return (
                <button
                  key={space.key}
                  type="button"
                  role="menuitemradio"
                  aria-checked={selected}
                  className={`notes-space-menu-item ${selected ? 'selected' : ''}`}
                  data-space-option={space.key}
                  onClick={() => pick(selected ? null : space.key)}
                >
                  <span className="notes-space-menu-main">
                    <i className="notes-space-dot" style={{ background: space.color }} />
                    <span className="notes-space-menu-name">{space.name}</span>
                  </span>
                  <span className="notes-space-menu-end">
                    {count > 0 && <span className="notes-space-menu-count">{count}</span>}
                    {selected && <Check size={14} aria-hidden="true" />}
                  </span>
                </button>
              );
            })}
          </div>

          {spaces.projects.length > 0 && (
            <div className="notes-space-menu-group">
              <span className="notes-space-menu-heading">{TEXT.projectsGroup}</span>
              {spaces.projects.map((space) => {
                const selected = selectedSpaceKey === space.key;
                const count = spaceCounts[space.key] ?? 0;
                return (
                  <button
                    key={space.key}
                    type="button"
                    role="menuitemradio"
                    aria-checked={selected}
                    className={`notes-space-menu-item ${selected ? 'selected' : ''}`}
                    data-space-option={space.key}
                    onClick={() => pick(selected ? null : space.key)}
                  >
                    <span className="notes-space-menu-main">
                      <i className="notes-space-dot" style={{ background: space.color }} />
                      <span className="notes-space-menu-name">{space.name}</span>
                    </span>
                    <span className="notes-space-menu-end">
                      {count > 0 && <span className="notes-space-menu-count">{count}</span>}
                      {selected && <Check size={14} aria-hidden="true" />}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          <div className="notes-space-menu-divider" role="separator" />
          <button
            type="button"
            role="menuitem"
            className="notes-space-menu-item notes-space-menu-manage"
            data-testid="manage-spaces-btn"
            onClick={handleManage}
          >
            <span className="notes-space-menu-main">
              <SlidersHorizontal size={14} aria-hidden="true" />
              <span>{TEXT.manageSpaces}</span>
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
