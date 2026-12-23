// Türkçe kaynak sözlük: alan modüllerini (./tr/<alan>.ts) birleştirir. Yeni metin ilgili alan dosyasına
// eklenir; aynı anahtar ./en/<alan>.ts içine de girer. Parametreler {ad} biçimindedir.
// Alan → anahtar önekleri:
//   shell         language, login, boundary, nav, shell, sync, demo, head, notice, save, trk, offline, swUpdate, tabLoading, quick, cmd, err, api
//   today         today, plan, focus, method, learning, review, insight
//   today-forms   score, dayForm, readingForm, activity, learn, entry, sleepForm, sleepNight, backlog, planRes
//   habits-goals  habit, goals, milestone, goalsForm
//   academics     courses, sched, term, photos, mail, notif, mailSet, grades, syl
//   academic-status acad, cal
//   settings      settings, appearance, mcp, push, sleepSync, theme, backup, syncFail, import, transcribeSet, desktopSet
//   inventory     inv, invForm, catMove, bulk, lowStock
//   projects      proj, homeProj, spaces, spaceFilter, spaceRail, studio
//   notes         voice, audio, notes, triage, noteEd, noteMeta, noteAtt, noteAudio, drawing, idea
import shell from './tr/shell.ts';
import today from './tr/today.ts';
import todayForms from './tr/today-forms.ts';
import habitsGoals from './tr/habits-goals.ts';
import academics from './tr/academics.ts';
import academicStatus from './tr/academic-status.ts';
import settings from './tr/settings.ts';
import inventory from './tr/inventory.ts';
import projects from './tr/projects.ts';
import notes from './tr/notes.ts';

const tr = {
  ...shell,
  ...today,
  ...todayForms,
  ...habitsGoals,
  ...academics,
  ...academicStatus,
  ...settings,
  ...inventory,
  ...projects,
  ...notes,
} as const;

export default tr;
