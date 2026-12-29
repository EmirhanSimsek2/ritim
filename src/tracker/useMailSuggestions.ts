import { useCallback, useEffect, useRef, useState } from 'react';
import { INTL_LOCALES, useLocale, useLocalizeText, useT } from '../i18n/index.ts';
import { activeCourses, skipCourseSlotsForWeek, skipCourseSlotsOnDays } from '../lib/academics';
import { fetchJson } from '../lib/api';
import { listedExamFor, withSuggestion } from '../lib/listed-exam';
import { buildMailPlanBlock, isMailSyncSilent, isPastSuggestion } from '../lib/mail-actions';
import type { MailSuggestion } from '../lib/mail-suggestions';
import { resolveMailSuggestionRemote } from '../lib/mail-suggestions-api';
import { blankDay, dateSchema, formatDate, today, weekStart, type TrackerState } from '../lib/model';
import { buildQuickTextNote } from '../lib/notes';
import { createProject, projectsSchema, type Project } from '../lib/projects';
import { isBrowserOnline } from '../lib/state-cache';
import { blocksSchema } from '../lib/timeline';
import type { Modal } from './TrackerModal';
import type { LatestRef, Notify, SaveState } from './types';
import type { SaveQuickTextNote } from './useQuickCapture';

/** Coming back to the app reloads the list, but not on every quick window switch. */
const REFRESH_AFTER_MS = 15_000;

type MailSuggestionsInput = {
  demo: boolean;
  isOffline: boolean;
  /** Bildirim Merkezi açıkken "mail aktarımı sessiz" uyarısı için cihaz anahtarları okunur. */
  showNotifications: boolean;
  data: TrackerState | null;
  latest: LatestRef;
  save: SaveState;
  setError: Notify;
  setToast: Notify;
  setModal: (modal: Modal) => void;
  saveQuickTextNote: SaveQuickTextNote;
  /** Öneriden açılan proje Projeler sekmesinde seçili açılır. */
  onOpenProject: (projectId: string) => void;
};

export type ResolveMailSuggestion = (
  id: string,
  status: 'accepted' | 'dismissed',
  options?: { recordSaved?: boolean },
) => Promise<boolean>;

/** AGÜ Mail önerileri: yükleme, sessiz aktarım uyarısı ve öneri kartının aksiyonları. */
export function useMailSuggestions({
  demo,
  isOffline,
  showNotifications,
  data,
  latest,
  save,
  setError,
  setToast,
  setModal,
  saveQuickTextNote,
  onOpenProject,
}: MailSuggestionsInput) {
  const t = useT();
  const lt = useLocalizeText();
  const intl = INTL_LOCALES[useLocale().locale];
  const [mailSuggestions, setMailSuggestions] = useState<MailSuggestion[]>([]);
  const [mailBusyId, setMailBusyId] = useState<string | null>(null);
  // v3.1 Paket 4: son 14 günde çözülen öneriler (geri al) ve "mail aktarımı 2+ gündür sessiz" uyarısı.
  const [mailResolved, setMailResolved] = useState<MailSuggestion[]>([]);
  const [mailSilent, setMailSilent] = useState(false);
  // Günüm bandı yalnızca acil önerilerde görünür; sayı da yalnızca acilleri gösterir (toplamı değil).
  const urgentMailCount = mailSuggestions.filter((s) => s.urgency === 'high' && !isPastSuggestion(s, today())).length;
  const lastLoad = useRef(0);
  // Raised by every accept / dismiss / undo: a list requested before it is out of date and is dropped.
  const changes = useRef(0);
  // Saved from a card whose status could not be updated: must stay hidden after a reload of the list too.
  const savedIds = useRef(new Set<string>());
  const loadMailSuggestions = useCallback(async () => {
    if (demo || !isBrowserOnline()) return;
    lastLoad.current = Date.now();
    const startedAt = changes.current;
    try {
      const { response, data } = await fetchJson<{
        suggestions?: MailSuggestion[];
        recentResolved?: MailSuggestion[];
      }>('/api/mail-suggestions?includeResolved=1', { method: 'GET' }, '');
      if (startedAt !== changes.current) return;
      if (response.ok && Array.isArray(data.suggestions)) {
        setMailSuggestions(data.suggestions.filter((item) => !savedIds.current.has(item.id)));
        setMailResolved(Array.isArray(data.recentResolved) ? data.recentResolved : []);
      }
    } catch {
      // Ağ hatası ana akışı bloklamaz
    }
  }, [demo]);
  useEffect(() => {
    if (demo || isOffline) return;
    void loadMailSuggestions();
    // A push can bring the user back to an app that has been open for hours.
    const refresh = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastLoad.current > REFRESH_AFTER_MS) void loadMailSuggestions();
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [demo, isOffline, loadMailSuggestions]);
  // v3.1 Paket 4: etkin mail-ingest anahtarı 48 saattir hiç istek almadıysa Bildirim Merkezi uyarır.
  useEffect(() => {
    if (demo || isOffline || !showNotifications) return;
    let alive = true;
    void fetchJson<{ devices?: { scopes?: string[]; createdAt: number; lastUsedAt: number | null }[] }>(
      '/api/devices',
      { method: 'GET' },
      '',
    )
      .then(({ response, data }) => {
        if (!alive || !response.ok || !Array.isArray(data.devices)) return;
        const mailKeys = data.devices.filter((d) => d.scopes?.includes('mail-ingest'));
        setMailSilent(mailKeys.length > 0 && mailKeys.every((d) => isMailSyncSilent(d.lastUsedAt, d.createdAt)));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [demo, isOffline, showNotifications]);
  /**
   * `recordSaved`: öneriden sınav/not zaten kaydedildi. Durum güncellenemezse öneri bu oturumda yine de
   * gizlenir (ikinci kez eklenip kopya kayıt oluşmasın); sonraki açılışta görünürse kullanıcı yoksayabilir.
   */
  const resolveMailSuggestion: ResolveMailSuggestion = async (id, status, { recordSaved = false } = {}) => {
    if (demo || isOffline) return false;
    setMailBusyId(id);
    changes.current++;
    try {
      const result = await resolveMailSuggestionRemote(id, status, t('mail.errResolve'));
      if (!result.ok) {
        if (recordSaved) {
          savedIds.current.add(id);
          setMailSuggestions((prev) => prev.filter((item) => item.id !== id));
          setError(t('mail.errResolveSaved'));
        } else {
          setError(result.error);
        }
        return false;
      }
      setMailSuggestions((prev) => prev.filter((item) => item.id !== id));
      const resolvedItem = mailSuggestions.find((item) => item.id === id);
      if (resolvedItem) {
        setMailResolved((prev) =>
          [{ ...resolvedItem, status, resolvedAt: Date.now() }, ...prev.filter((item) => item.id !== id)].slice(0, 20),
        );
      }
      return true;
    } finally {
      changes.current++;
      setMailBusyId((prev) => (prev === id ? null : prev));
    }
  };
  // v3.1 Paket 4: geri al — öneri bekleyenlere döner; kabulde eklenen kayıt/çizim yerinde kalır.
  async function undoMailSuggestion(suggestion: MailSuggestion) {
    if (demo || isOffline || mailBusyId === suggestion.id) return;
    setMailBusyId(suggestion.id);
    changes.current++;
    try {
      const result = await resolveMailSuggestionRemote(suggestion.id, 'pending', t('mail.errResolve'));
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setMailResolved((prev) => prev.filter((item) => item.id !== suggestion.id));
      setMailSuggestions((prev) =>
        [...prev.filter((item) => item.id !== suggestion.id), { ...suggestion, status: 'pending' as const, resolvedAt: null }].sort(
          (a, b) => (a.urgency === b.urgency ? b.receivedAt - a.receivedAt : a.urgency === 'high' ? -1 : 1),
        ),
      );
      setToast(t('mail.toastUndone'));
    } finally {
      changes.current++;
      setMailBusyId((prev) => (prev === suggestion.id ? null : prev));
    }
  }
  /** Only the cancelled day(s): the course's other days of that week stay in the timetable. */
  async function crossDayFromMail(suggestion: MailSuggestion) {
    if (isOffline || !suggestion.courseId || !suggestion.startDate || mailBusyId === suggestion.id) return;
    const current = latest.current.data!;
    const { skips, count } = skipCourseSlotsOnDays(
      current.scheduleWeekSkips,
      current.scheduleSlots ?? [],
      suggestion.courseId,
      suggestion.startDate,
      suggestion.endDate ?? suggestion.startDate,
    );
    if (count === 0) return;
    const ok = await save(
      { ...current, scheduleWeekSkips: skips },
      t('mail.toastDayCrossed', { date: formatDate(suggestion.startDate, false, intl), count }),
    );
    if (ok) await resolveMailSuggestion(suggestion.id, 'accepted', { recordSaved: true });
  }
  /** For a cancellation that names no day. */
  async function crossWeekFromMail(suggestion: MailSuggestion) {
    if (isOffline || !suggestion.courseId || mailBusyId === suggestion.id) return;
    const current = latest.current.data!;
    const week = weekStart(suggestion.startDate ?? today());
    const { skips, count } = skipCourseSlotsForWeek(
      current.scheduleWeekSkips,
      current.scheduleSlots ?? [],
      suggestion.courseId,
      week,
    );
    if (count === 0) return;
    const ok = await save(
      { ...current, scheduleWeekSkips: skips },
      t('mail.toastWeekCrossed', { date: formatDate(week, false, intl), count }),
    );
    if (ok) await resolveMailSuggestion(suggestion.id, 'accepted', { recordSaved: true });
  }
  async function openProjectFromMail(suggestion: MailSuggestion) {
    if (isOffline || mailBusyId === suggestion.id) return;
    const current = latest.current.data!;
    const id = crypto.randomUUID();
    const validCourse = suggestion.courseId && activeCourses(current).some((c) => c.id === suggestion.courseId);
    const project: Project = {
      ...createProject(suggestion.title.slice(0, 60), Date.now(), id, { status: 'idea', kind: 'school' }),
      note: suggestion.summary.slice(0, 1000),
      ...(validCourse ? { courseId: suggestion.courseId! } : {}),
      ...(suggestion.startDate ? { dueDate: suggestion.startDate } : {}),
    };
    const parsed = projectsSchema.safeParse([...(current.projects ?? []), project]);
    if (!parsed.success) {
      setError(lt(parsed.error.issues[0]?.message ?? t('mail.errResolve')));
      return;
    }
    const ok = await save({ ...current, projects: parsed.data }, t('mail.toastProjectOpened'));
    if (!ok) return;
    await resolveMailSuggestion(suggestion.id, 'accepted', { recordSaved: true });
    onOpenProject(id);
  }
  async function addMailToPlan(suggestion: MailSuggestion, targetDate: string) {
    if (isOffline || mailBusyId === suggestion.id) return;
    if (!dateSchema.safeParse(targetDate).success || targetDate < today()) return;
    const current = latest.current.data!;
    const targetDay = current.days[targetDate] ?? blankDay();
    const block = buildMailPlanBlock(suggestion, crypto.randomUUID(), {
      validCourseIds: activeCourses(current).map((c) => c.id),
      fallbackActivity: current.activities.includes('Kişisel proje') ? 'Kişisel proje' : current.activities[0],
    });
    const parsed = blocksSchema.safeParse([...(targetDay.blocks ?? []), block]);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setError(issue?.code === 'too_big' ? t('proj.planFull') : lt(issue?.message ?? t('proj.planFull')));
      return;
    }
    const ok = await save(
      { ...current, days: { ...current.days, [targetDate]: { ...targetDay, blocks: parsed.data } } },
      t('mail.toastAddedToPlan', { date: formatDate(targetDate, false, intl) }),
    );
    if (ok) await resolveMailSuggestion(suggestion.id, 'accepted', { recordSaved: true });
  }
  function openExamFromMail(suggestion: MailSuggestion, focusTime = false) {
    if (isOffline) return;
    const noteParts = [
      suggestion.summary,
      [suggestion.sender, suggestion.subject].filter(Boolean).join(' · '),
    ].filter(Boolean);
    setError('');
    setModal({
      type: 'exam',
      draft: {
        course: suggestion.courseId ?? activeCourses(data!)[0]?.id ?? 'de',
        label: suggestion.title.slice(0, 200),
        start: suggestion.startDate ?? '',
        end: suggestion.endDate ?? '',
        time: suggestion.startTime ?? undefined,
        kind: suggestion.kind === 'deadline' ? 'assignment' : undefined,
        note: noteParts.join('\n').slice(0, 2000),
        source:
          suggestion.source === 'canvas'
            ? `Canvas${suggestion.link ? ` · ${suggestion.link}` : ''}`.slice(0, 500)
            : 'AGÜ Mail',
      },
      fromMailId: suggestion.id,
      focusTime,
    });
  }
  /** The exam is in the list already: that entry opens with what the message adds, nothing is added twice. */
  function updateExamFromMail(suggestion: MailSuggestion, focusTime = false) {
    if (isOffline) return;
    const listed = listedExamFor(suggestion, latest.current.data!.exams, today());
    if (!listed) return openExamFromMail(suggestion, focusTime);
    setError('');
    setModal({ type: 'exam', exam: withSuggestion(listed, suggestion), fromMailId: suggestion.id, focusTime });
  }
  async function saveNoteFromMail(suggestion: MailSuggestion) {
    if (isOffline || mailBusyId === suggestion.id) return;
    const lines = [
      suggestion.title,
      suggestion.startDate ? `${t('mail.noteDatePrefix')}: ${suggestion.startDate}${suggestion.endDate ? ` – ${suggestion.endDate}` : ''}` : '',
      suggestion.summary,
      [suggestion.sender, suggestion.subject].filter(Boolean).join(' · '),
    ].filter(Boolean);
    const note = buildQuickTextNote(lines.join('\n'), {
      space: suggestion.courseId ? { type: 'course', id: suggestion.courseId } : null,
    });
    if (!note) return;
    setMailBusyId(suggestion.id);
    try {
      const saved = await saveQuickTextNote(note);
      if (!saved.ok) {
        setError(saved.error || t('mail.errNote'));
        return;
      }
      await resolveMailSuggestion(suggestion.id, 'accepted', { recordSaved: true });
      setToast(t('mail.toastNoteAdded'));
    } finally {
      setMailBusyId((prev) => (prev === suggestion.id ? null : prev));
    }
  }
  async function dismissMailSuggestion(suggestion: MailSuggestion) {
    if (isOffline || mailBusyId === suggestion.id) return;
    if (await resolveMailSuggestion(suggestion.id, 'dismissed')) {
      setToast(t('mail.toastDismissed'));
    }
  }
  return {
    mailSuggestions,
    mailResolved,
    mailBusyId,
    mailSilent,
    urgentMailCount,
    resolveMailSuggestion,
    undoMailSuggestion,
    crossDayFromMail,
    crossWeekFromMail,
    openProjectFromMail,
    addMailToPlan,
    openExamFromMail,
    updateExamFromMail,
    saveNoteFromMail,
    dismissMailSuggestion,
  };
}
