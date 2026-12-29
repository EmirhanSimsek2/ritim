// v3.1 Paket 4: öneri kartı aksiyonları ve sessiz durma uyarısı. Ağır mail-suggestions.ts'ten (regex, AI
// ayrıştırıcı, Apps Script şablonu) ayrı tutulur ki ilk açılış paketine (Tracker) yalnızca bu küçük kısım girsin.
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

/** Son tarih önerisinden bugünkü Gün Planına esnek 45 dk blok (Projeler'deki "plana ekle" ile aynı biçim). */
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

