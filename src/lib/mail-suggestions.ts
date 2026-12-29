import { z } from 'zod';
import { dateSchema } from './model.ts';

// Shape and limits of mail / Canvas suggestions, shared by the Worker and the app. The steps have their own files:
// `mail-text.ts` (body, duplicates), `text-dates.ts`, `mail-prefilter.ts` (rules), `mail-ai.ts` (AI answer) and
// `apps-script.ts` (the Gmail script).

export const MAIL_SUGGESTION_KINDS = ['exam', 'deadline', 'cancellation', 'announcement'] as const;
export type MailSuggestionKind = (typeof MAIL_SUGGESTION_KINDS)[number];

export const MAIL_SUGGESTION_URGENCIES = ['high', 'normal'] as const;
export type MailSuggestionUrgency = (typeof MAIL_SUGGESTION_URGENCIES)[number];

export const MAIL_SUGGESTION_STATUSES = ['pending', 'accepted', 'dismissed'] as const;
export type MailSuggestionStatus = (typeof MAIL_SUGGESTION_STATUSES)[number];

export const SUGGESTION_SOURCES = ['mail', 'canvas'] as const;
export type SuggestionSource = (typeof SUGGESTION_SOURCES)[number];

export const MAX_MAIL_BATCH = 10;
/** POST /api/mail-ingest gövde sınırı (worker) — Apps Script bunun altında kalacak şekilde keser. */
export const MAX_MAIL_INGEST_BYTES = 80_000;
/** Apps Script'te mail başına bayt tavanı: MAX_MAIL_BATCH × bu değer + JSON zarfı < MAX_MAIL_INGEST_BYTES. */
export const MAX_SCRIPT_ITEM_BYTES = 7_000;

/** Clock time "HH:mm" (Europe/Istanbul), same format as `Exam.time`. */
export const clockSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const mailSuggestionSchema = z.object({
  id: z.string().min(1).max(100),
  kind: z.enum(MAIL_SUGGESTION_KINDS),
  urgency: z.enum(MAIL_SUGGESTION_URGENCIES),
  courseId: z.string().min(1).max(100).nullable(),
  title: z.string().trim().min(1).max(160),
  summary: z.string().trim().max(400),
  startDate: dateSchema.nullable(),
  endDate: dateSchema.nullable(),
  /** Start (exam, class) or due time on `startDate`; null when the message gives none. */
  startTime: clockSchema.nullable().default(null),
  sender: z.string().trim().max(200),
  subject: z.string().trim().max(300),
  receivedAt: z.number().int().min(0),
  status: z.enum(MAIL_SUGGESTION_STATUSES),
  createdAt: z.number().int().min(0),
  resolvedAt: z.number().int().min(0).nullable(),
  /** Where the suggestion came from: an AGÜ mail (Apps Script) or a Canvas announcement (cron scan). */
  source: z.enum(SUGGESTION_SOURCES).default('mail'),
  /** Canvas announcement URL for `source: 'canvas'`. */
  link: z.string().max(500).nullable().default(null),
});
export type MailSuggestion = z.infer<typeof mailSuggestionSchema>;

const receivedAtSchema = z
  .union([z.number(), z.string()])
  .optional()
  .transform((val) => {
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) return Math.trunc(val);
    if (typeof val === 'string' && val.trim()) {
      const parsed = Date.parse(val);
      if (Number.isFinite(parsed) && parsed > 0) return Math.trunc(parsed);
    }
    return Date.now();
  });

export const MAX_MAIL_ATTACHMENTS = 15;
export const MAX_ATTACHMENT_NAME_CHARS = 120;

// v3.1 Paket 4: ek dosya adları (ör. "Vize_Programi.pdf") sinyal sayılır. Eski Apps Script bu alanı göndermez;
// fazla uzun/çok sayıda ad partiyi reddetmek yerine kırpılır (400 → betik partiyi atlar, mail kaybolurdu).
const attachmentsSchema = z
  .array(z.string())
  .optional()
  .transform((list) =>
    (list ?? [])
      .map((name) => name.trim().slice(0, MAX_ATTACHMENT_NAME_CHARS))
      .filter(Boolean)
      .slice(0, MAX_MAIL_ATTACHMENTS),
  );

export const mailIngestItemSchema = z.object({
  messageId: z.string().trim().min(1).max(200),
  sender: z.string().trim().max(300).default(''),
  subject: z.string().trim().max(500).default(''),
  body: z.string().max(12_000).default(''),
  attachments: attachmentsSchema,
  receivedAt: receivedAtSchema,
});
export type MailIngestItem = z.infer<typeof mailIngestItemSchema>;

// Boş `emails` listesi = nabız (yeni mail yok ama betik çalışıyor): yalnızca "Son bağlantı" zamanı güncellenir.
export const mailIngestPayloadSchema = z.union([
  z.object({ emails: z.array(mailIngestItemSchema).max(MAX_MAIL_BATCH) }),
  mailIngestItemSchema.transform((item) => ({ emails: [item] })),
]);

export { MAIL_SILENT_WARN_MS, buildMailPlanBlock, isMailSyncSilent, mailSuggestionActions } from './mail-actions.ts';

export type ExtractedMailSuggestion = {
  kind: MailSuggestionKind;
  urgency: MailSuggestionUrgency;
  courseId: string | null;
  title: string;
  summary: string;
  startDate: string | null;
  endDate: string | null;
  startTime: string | null;
};

/** Tarihi tamamen geçmiş bir öneri (AI "high" dese bile) acil sayılmaz ve push tetiklemez. */
export function clampPastUrgency(
  suggestion: ExtractedMailSuggestion,
  referenceDate: string,
): ExtractedMailSuggestion {
  const lastDate = suggestion.endDate ?? suggestion.startDate;
  if (suggestion.urgency === 'high' && lastDate && lastDate < referenceDate) {
    return { ...suggestion, urgency: 'normal' };
  }
  return suggestion;
}
