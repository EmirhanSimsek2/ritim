import { z } from 'zod';
import { groundedSummary, groundingFacts, namesADay, numbersBacked, statesHour, type SourceMessage } from './ai-grounding.ts';
import { clockSchema, MAIL_SUGGESTION_KINDS, MAIL_SUGGESTION_URGENCIES, type ExtractedMailSuggestion } from './mail-suggestions.ts';
import { dateSchema } from './model.ts';
import { extractDatesFromText, extractTimesFromText } from './text-dates.ts';

// Stage 2: reads the AI's JSON answer and keeps only what the message itself says.

const aiResponseSchema = z.object({
  relevant: z.boolean().default(true),
  kind: z.enum(MAIL_SUGGESTION_KINDS).optional(),
  urgency: z.enum(MAIL_SUGGESTION_URGENCIES).optional(),
  courseId: z.string().max(100).nullable().optional(),
  title: z.string().max(160).optional(),
  // Sentences with their source; a malformed one must not throw away the whole answer.
  facts: z.unknown().optional(),
  startDate: z.string().nullable().optional(),
  endDate: z.string().nullable().optional(),
  // Any text: a malformed time must not throw away the whole answer.
  startTime: z.unknown().optional(),
});

const aiFactSchema = z.object({ quote: z.string().max(1_000), tr: z.string().max(600) });

function extractJsonObject(text: string): unknown | null {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return null;
  }
}

function normalizeOptionalDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  return dateSchema.safeParse(trimmed).success ? trimmed : null;
}

/**
 * Workers AI JSON çıktısını doğrular; bozuksa kural tabanlı `fallback`'a döner.
 * AI `relevant: false` derse `null` döner (gürültülü mail elenir).
 * What the message does not say is dropped (`ai-grounding.ts`): sentences without a quote, added advice, guessed
 * dates, times and numbers. If no sentence is left, the card shows the message's own words (`fallback.summary`).
 */
export function parseAiSuggestionJson(
  rawText: string,
  fallback: ExtractedMailSuggestion,
  validCourseIds: ReadonlySet<string>,
  message: SourceMessage,
): ExtractedMailSuggestion | null {
  const raw = extractJsonObject(rawText);
  if (!raw) return fallback;
  const parsed = aiResponseSchema.safeParse(raw);
  if (!parsed.success) return fallback;
  const data = parsed.data;
  if (data.relevant === false) return null;

  // "No lecture this week" names no day: a date given for it is a guess.
  const dated = namesADay(message.text);
  const datesIn = (text: string) => extractDatesFromText(text, message.referenceDate);
  const messageDates = datesIn(message.text);
  const kind = data.kind ?? fallback.kind;
  // An explicit null is an answer ("no date here"), a missing field is not. Only an exam or a deadline in a message
  // with one single upcoming date still takes it: losing that card would be worse than showing the date.
  const onlyDate =
    (kind === 'exam' || kind === 'deadline') && messageDates.filter((d) => d >= message.referenceDate).length === 1;
  const startDate =
    data.startDate === null && !onlyDate
      ? null
      : ((dated ? normalizeOptionalDate(data.startDate) : null) ?? fallback.startDate);
  const rawEnd = dated ? normalizeOptionalDate(data.endDate) : null;
  const endGuess = data.endDate === null || startDate !== fallback.startDate ? null : fallback.endDate;
  const end = rawEnd && startDate && rawEnd >= startDate ? rawEnd : endGuess;
  // One day is not a range.
  const endDate = end === startDate ? null : end;
  const courseId =
    data.courseId === null
      ? null
      : data.courseId && validCourseIds.has(data.courseId)
        ? data.courseId
        : fallback.courseId;

  const aiTime = clockSchema.safeParse(typeof data.startTime === 'string' ? data.startTime.trim() : null);
  const startTime = !startDate
    ? null
    : aiTime.success && aiTime.data && statesHour(message.text, aiTime.data)
      ? aiTime.data
      : fallback.startTime;

  const backed = groundingFacts(
    message,
    [...messageDates, startDate, endDate].filter((d): d is string => d !== null),
    [...extractTimesFromText(message.text), startTime].filter((t): t is string => t !== null),
    courseId,
  );
  const aiFacts = (Array.isArray(data.facts) ? data.facts : []).flatMap((f) => {
    const fact = aiFactSchema.safeParse(f);
    return fact.success ? [fact.data] : [];
  });
  const title = data.title?.trim().slice(0, 160);

  return {
    kind,
    urgency: data.urgency ?? fallback.urgency,
    courseId,
    title: title && numbersBacked(title, backed, datesIn(title)) ? title : fallback.title,
    summary: groundedSummary(aiFacts, message, backed, datesIn, 400) || fallback.summary,
    startDate,
    endDate,
    startTime,
  };
}
