import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from 'react';
import { Check, ChevronDown, ChevronRight, GraduationCap, Inbox } from 'lucide-react';
import type { Note } from '../lib/notes';
import type { ResolvedSpace } from '../notes/filter';
import { useT } from '../i18n/index.ts';

// Kıvılcım alan seçici (masaüstü Kıvılcım ile aynı akış): seçili alan hapı + açılır menü,
// tek dokunuşluk proje çipleri. Hafif tutulur: QuickCapture ilk açılış paketindedir.

type Props = {
  value: Note['space'];
  projects: readonly ResolvedSpace[];
  courses: readonly ResolvedSpace[];
  selected: ResolvedSpace | null;
  coursesOpen: boolean;
  disabled?: boolean;
  onChange: (space: Note['space']) => void;
  onCoursesOpenChange: (open: boolean) => void;
};

const toSpace = (item: ResolvedSpace): Note['space'] => ({ type: item.type, id: item.id });

const dotStyle = (color: string) => ({ '--space-color': color }) as CSSProperties;

export default function QuickSpacePicker({
  value,
  projects,
  courses,
  selected,
  coursesOpen,
  disabled = false,
  onChange,
  onCoursesOpenChange,
}: Props) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const pillRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const selectedKey = value ? `${value.type}:${value.id}` : null;
  // Ders seçimi grubu yalnızca seçim anında açar (QuickCapture); kullanıcı sonra menüden daraltabilir.
  const coursesExpanded = coursesOpen;
  const selectedName = selected?.name ?? t('quick.spaceInbox');

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (target && wrapRef.current && !wrapRef.current.contains(target)) setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    // Açılınca seçili (yoksa ilk) öğeye odaklan.
    const items = menuItems();
    (items.find((item) => item.getAttribute('aria-checked') === 'true') ?? items[0])?.focus();
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open]);

  function menuItems(): HTMLButtonElement[] {
    return Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]') ?? [],
    );
  }

  function choose(space: Note['space']) {
    onChange(space);
    setOpen(false);
    pillRef.current?.focus();
  }

  function handleMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      // Yalnızca menüyü kapatır; diyaloğun Esc kapatması (useDialogTrap, document) tetiklenmez.
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      pillRef.current?.focus();
      return;
    }
    if (event.key === 'Tab') {
      setOpen(false);
      return;
    }
    const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    const items = menuItems();
    if (items.length === 0) return;
    event.preventDefault();
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    let next = 0;
    if (event.key === 'End') next = items.length - 1;
    else if (event.key === 'ArrowDown') next = index === -1 ? 0 : (index + 1) % items.length;
    else if (event.key === 'ArrowUp')
      next = index === -1 ? items.length - 1 : (index - 1 + items.length) % items.length;
    items[next]?.focus();
  }

  function option(item: ResolvedSpace) {
    const checked = selectedKey === item.key;
    return (
      <button
        key={item.key}
        type="button"
        role="menuitemradio"
        aria-checked={checked}
        className="quick-space-option"
        data-space-key={item.key}
        onClick={() => choose(toSpace(item))}
      >
        <i className="quick-space-dot" style={dotStyle(item.color)} aria-hidden="true" />
        <span className="quick-space-option-name">{item.name}</span>
        <small>{item.code}</small>
        {checked && <Check size={14} aria-hidden="true" />}
      </button>
    );
  }

  return (
    // Menü, diyaloğun kaydırma kırpmasına takılmasın diye çubuğun altına akış içinde açılır.
    <div className="quick-space-bar" data-testid="quick-space-bar" ref={wrapRef}>
      <div className="quick-space-picker">
        <button
          ref={pillRef}
          type="button"
          className="quick-space-pill"
          data-testid="quick-space-pill"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls="quick-space-menu"
          aria-label={t('quick.spacePickerLabel', { space: selectedName })}
          title={t('quick.spaceCycleHint')}
          disabled={disabled}
          onClick={() => setOpen((current) => !current)}
        >
          {selected ? (
            <i className="quick-space-dot" style={dotStyle(selected.color)} aria-hidden="true" />
          ) : (
            <Inbox size={14} aria-hidden="true" />
          )}
          <span className="quick-space-pill-name">{selectedName}</span>
          <ChevronDown size={14} aria-hidden="true" />
        </button>
      </div>
      {projects.length > 0 && (
        <div
          className="quick-space-chips"
          role="group"
          aria-label={t('quick.spaceChipsLabel')}
          data-testid="quick-space-chips"
        >
          {projects.map((item) => {
            const pressed = selectedKey === item.key;
            return (
              <button
                key={item.key}
                type="button"
                className="quick-space-chip"
                aria-pressed={pressed}
                aria-label={t('quick.spaceChipAria', { space: item.name })}
                title={item.name}
                data-space-key={item.key}
                disabled={disabled}
                // Seçili çipe tekrar basmak Gelen Kutusu'na döndürür.
                onClick={() => {
                  setOpen(false);
                  onChange(pressed ? null : toSpace(item));
                }}
              >
                <i className="quick-space-dot" style={dotStyle(item.color)} aria-hidden="true" />
                <span>{item.code}</span>
              </button>
            );
          })}
        </div>
      )}
      {open && (
        <div
          id="quick-space-menu"
          ref={menuRef}
          className="quick-space-menu"
          role="menu"
          aria-label={t('quick.spaceMenuLabel')}
          onKeyDown={handleMenuKeyDown}
        >
          <button
            type="button"
            role="menuitemradio"
            aria-checked={value === null}
            className="quick-space-option"
            data-space-key="inbox"
            onClick={() => choose(null)}
          >
            <Inbox size={14} aria-hidden="true" />
            <span className="quick-space-option-name">{t('quick.spaceInbox')}</span>
            {value === null && <Check size={14} aria-hidden="true" />}
          </button>
          {projects.length > 0 && (
            <div role="group" aria-label={t('quick.spaceProjects')} className="quick-space-group">
              <span className="quick-space-group-label" aria-hidden="true">
                {t('quick.spaceProjects')}
              </span>
              {projects.map(option)}
            </div>
          )}
          {courses.length > 0 && (
            <div role="group" aria-label={t('quick.spaceCourses')} className="quick-space-group">
              <button
                type="button"
                role="menuitem"
                aria-expanded={coursesExpanded}
                className="quick-space-option quick-space-courses-toggle"
                data-testid="quick-space-courses-toggle"
                onClick={() => onCoursesOpenChange(!coursesExpanded)}
              >
                <GraduationCap size={14} aria-hidden="true" />
                <span className="quick-space-option-name">{t('quick.spaceCourses')}</span>
                {coursesExpanded ? (
                  <ChevronDown size={14} aria-hidden="true" />
                ) : (
                  <ChevronRight size={14} aria-hidden="true" />
                )}
              </button>
              {coursesExpanded && courses.map(option)}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Ctrl+Tab döngüsü: Gelen Kutusu → proje alanları → (açıksa/seçiliyse) dersler. */
export function cycleQuickSpace(
  value: Note['space'],
  projects: readonly ResolvedSpace[],
  courses: readonly ResolvedSpace[],
  includeCourses: boolean,
  backwards: boolean,
): Note['space'] {
  const order: Note['space'][] = [
    null,
    ...projects.map(toSpace),
    ...(includeCourses ? courses.map(toSpace) : []),
  ];
  const key = value ? `${value.type}:${value.id}` : null;
  const index = order.findIndex((space) => (space ? `${space.type}:${space.id}` : null) === key);
  const delta = backwards ? -1 : 1;
  const next = index === -1 ? (backwards ? order.length - 1 : 1 % order.length) : index + delta;
  return order[(next + order.length) % order.length];
}
