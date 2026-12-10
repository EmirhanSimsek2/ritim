import type tr from './tr.ts';
import shell from './en/shell.ts';
import today from './en/today.ts';
import todayForms from './en/today-forms.ts';
import habitsGoals from './en/habits-goals.ts';
import academics from './en/academics.ts';
import settings from './en/settings.ts';
import inventory from './en/inventory.ts';
import projects from './en/projects.ts';
import notes from './en/notes.ts';

// İngilizce sözlük: ./en/<alan>.ts modüllerini birleştirir. `satisfies`: tr.ts'teki anahtar kümesi zorunlu.
const en = {
  ...shell,
  ...today,
  ...todayForms,
  ...habitsGoals,
  ...academics,
  ...settings,
  ...inventory,
  ...projects,
  ...notes,
} as const satisfies Record<keyof typeof tr, string>;

export default en;
