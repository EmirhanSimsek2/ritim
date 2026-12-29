// v3.1 Paket 4: öneri kartı aksiyonları ve sessiz durma uyarısı. Ağır mail-suggestions.ts'ten (regex, AI
// ayrıştırıcı, Apps Script şablonu) ayrı tutulur ki ilk açılış paketine (Tracker) yalnızca bu küçük kısım girsin.
import { hasCourseOnDays, type ScheduleSlot } from './academics.ts';
import { shiftDate } from './model.ts';
import type { TimeBlock } from './timeline.ts';
import type { MailSuggestion } from './mail-suggestions.ts';

/** Ayarlar ve Bildirim Merkezi: etkin anahtar bu süreden uzun süredir hiç istek almadıysa uyarı. */
export const MAIL_SILENT_WARN_MS = 48 * 60 * 60 * 1000;
export function isMailSyncSilent(lastUsedAt: number | null, createdAt: number, now = Date.now()): boolean {
  const since = lastUsedAt ?? createdAt;
  return now - since > MAIL_SILENT_WARN_MS;
}

/**
 * The script can run and find nothing for days when the Zimbra → Gmail forward stops, the Gmail filter breaks or the
 * mails land in Spam. A week without one real mail is worth a look; null = not known yet, no warning.
 */
export const MAIL_QUIET_WARN_MS = 7 * 24 * 60 * 60 * 1000;
export function isMailQuiet(lastMailAt: number | null | undefined, now = Date.now()): boolean {
  return typeof lastMailAt === 'number' && now - lastMailAt > MAIL_QUIET_WARN_MS;
}

/** v3.1 Paket 4: öneri kartındaki ek aksiyonların uygunluğu (saf; arayüz ve testler aynı kuralı kullanır). */
export function mailSuggestionActions(
  suggestion: Pick<MailSuggestion, 'kind' | 'courseId'>,
  slots: readonly { courseId: string }[],
): { crossWeek: boolean; openProject: boolean; addToPlan: boolean } {
  return {
    crossWeek:
      suggestion.kind === 'cancellation' &&
      Boolean(suggestion.courseId) &&
      slots.some((slot) => slot.courseId === suggestion.courseId),
    openProject: suggestion.kind === 'deadline',
    addToPlan: suggestion.kind === 'deadline',
  };
}

/** Where a push about one suggestion leads: the Courses page at that card (read by `suggestionFromSearch`). */
export const suggestionUrl = (id: string) => `/?bolum=dersler&oneri=${encodeURIComponent(id)}`;

export type SuggestionAction = 'add-exam' | 'update-exam' | 'add-note' | 'add-to-plan' | 'open-project' | 'cross-day' | 'cross-week';

/**
 * The buttons of a card, the main one first: exams go to the exam list, a cancellation crosses out that day, a deadline
 * goes to the plan. Crossing a whole week is offered only when the message names no day. `listed`: the exam is in the
 * list already, so that entry is updated; adding a separate one moves to the end.
 */
export function suggestionButtons(
  suggestion: Pick<MailSuggestion, 'kind' | 'courseId' | 'startDate' | 'endDate'>,
  slots: readonly Pick<ScheduleSlot, 'id' | 'courseId' | 'weekday'>[],
  listed = false,
): SuggestionAction[] {
  const actions = kindButtons(suggestion, slots);
  return listed ? [...actions.map((a) => (a === 'add-exam' ? 'update-exam' : a)), 'add-exam'] : actions;
}

function kindButtons(
  suggestion: Pick<MailSuggestion, 'kind' | 'courseId' | 'startDate' | 'endDate'>,
  slots: readonly Pick<ScheduleSlot, 'id' | 'courseId' | 'weekday'>[],
): SuggestionAction[] {
  const { kind, courseId, startDate, endDate } = suggestion;
  if (kind === 'exam') return ['add-exam', 'add-note'];
  if (kind === 'deadline') return ['add-to-plan', 'add-exam', 'open-project', 'add-note'];
  if (kind === 'cancellation' && courseId) {
    if (startDate && hasCourseOnDays(slots, courseId, startDate, endDate ?? startDate)) {
      return ['cross-day', 'add-note', 'add-exam'];
    }
    if (!startDate && mailSuggestionActions(suggestion, slots).crossWeek) return ['add-note', 'cross-week', 'add-exam'];
  }
  return ['add-note', 'add-exam'];
}

/** The last day the suggestion talks about has passed; one without a date never counts as past. */
export function isPastSuggestion(suggestion: Pick<MailSuggestion, 'startDate' | 'endDate'>, today: string): boolean {
  const last = [suggestion.startDate, suggestion.endDate].filter(Boolean).sort().at(-1);
  return Boolean(last && last < today);
}

/** Days offered for "Add to plan": today, tomorrow and the day before the due date, never one after it. */
export function planDayChoices(today: string, due: string | null): string[] {
  const days = [today, shiftDate(today, 1)];
  if (due && due >= today) {
    const before = shiftDate(due, -1);
    if (before > days[1]) days.push(before);
    return days.filter((day) => day <= due);
  }
  return days;
}

/** Son tarih önerisinden seçilen günün Gün Planına esnek 45 dk blok (Projeler'deki "plana ekle" ile aynı biçim). */
export function buildMailPlanBlock(
  suggestion: Pick<MailSuggestion, 'title' | 'summary' | 'courseId'>,
  id: string,
  options: { validCourseIds?: readonly string[]; fallbackActivity?: string } = {},
): TimeBlock {
  const isCourse =
    Boolean(suggestion.courseId) && (!options.validCourseIds || options.validCourseIds.includes(suggestion.courseId!));
  const title = suggestion.title.length > 100 ? suggestion.title.slice(0, 99).trimEnd() + '…' : suggestion.title;
  return {
    id,
    lane: 'activity',
    title,
    start: 0,
    end: 45,
    flexible: true,
    category: isCourse ? 'study' : 'personal',
    subject: isCourse ? suggestion.courseId! : (options.fallbackActivity ?? 'Kişisel proje'),
    status: 'planned',
    approximate: false,
    notes: suggestion.summary.slice(0, 1000),
  };
}

