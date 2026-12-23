import {
  BookOpen,
  Boxes,
  CalendarRange,
  ChartNoAxesCombined,
  FolderKanban,
  GraduationCap,
  LayoutDashboard,
  NotebookPen,
  School,
  Settings,
  Sprout,
  Target,
  Timer,
} from 'lucide-react';
import type { MessageKey } from '../i18n/index.ts';

export type NavGroup = 'daily' | 'workshop' | 'system';
/** Seçili dile çevrilmiş gezinme öğesi (Tracker'daki NAV_ITEMS). */
export type NavItem = { id: string; label: string; icon: typeof LayoutDashboard; group: NavGroup };

// `label` Türkçe kaynak metindir; görünen etiket `key` ile seçili dile çevrilir (bkz. NAV_ITEMS bileşende).
export const NAV_DEFS: {
  id: string;
  label: string;
  key: MessageKey;
  icon: typeof LayoutDashboard;
  group: NavGroup;
}[] = [
  { id: 'today', label: 'Günüm', key: 'nav.today', icon: LayoutDashboard, group: 'daily' },
  { id: 'planner', label: 'Gün planı', key: 'nav.planner', icon: CalendarRange, group: 'daily' },
  { id: 'focus', label: 'Odaklan', key: 'nav.focus', icon: Timer, group: 'daily' },
  { id: 'habits', label: 'Alışkanlıklar', key: 'nav.habits', icon: Sprout, group: 'daily' },
  { id: 'review', label: 'Haftalık bakış', key: 'nav.review', icon: ChartNoAxesCombined, group: 'daily' },
  { id: 'courses', label: 'Dersler & takvim', key: 'nav.courses', icon: BookOpen, group: 'daily' },
  { id: 'grades', label: 'Not durumu', key: 'nav.grades', icon: GraduationCap, group: 'daily' },
  { id: 'academic', label: 'Akademik durum', key: 'nav.academic', icon: School, group: 'daily' },
  { id: 'goals', label: 'Hedeflerim', key: 'nav.goals', icon: Target, group: 'daily' },
  { id: 'notes', label: 'Notlar & Fikirler', key: 'nav.notes', icon: NotebookPen, group: 'workshop' },
  { id: 'inventory', label: 'Envanter', key: 'nav.inventory', icon: Boxes, group: 'workshop' },
  { id: 'projects', label: 'Projeler', key: 'nav.projects', icon: FolderKanban, group: 'workshop' },
  { id: 'settings', label: 'Hesap ve ayarlar', key: 'nav.settings', icon: Settings, group: 'system' },
];

export const HEAD_KEYS: Record<string, MessageKey> = {
  planner: 'head.planner',
  focus: 'head.focus',
  habits: 'head.habits',
  review: 'head.review',
  courses: 'head.courses',
  grades: 'head.grades',
  academic: 'head.academic',
  goals: 'head.goals',
  notes: 'head.notes',
  inventory: 'head.inventory',
  projects: 'head.projects',
  settings: 'head.settings',
};

// Gezinme çubuğunda ikincil sayılan, mobilde "Diğer" altına giren sekmeler.
export const SECONDARY_TABS = ['habits', 'review', 'courses', 'grades', 'academic', 'goals', 'inventory', 'projects', 'settings'];

/** One "Okul" item in the top menu; phones and the palette list these tabs separately. */
export const SCHOOL_TABS = ['courses', 'grades', 'academic'];

/** Short names for the phone bottom bar; `aria-label` and `title` keep the full name. */
export const SHORT_NAV_KEYS: Partial<Record<string, MessageKey>> = {
  planner: 'nav.plannerShort',
  focus: 'nav.focusShort',
  notes: 'nav.notesShort',
};
