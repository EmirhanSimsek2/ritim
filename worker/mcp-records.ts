import { resolveCourses } from '../src/lib/academics.ts';
import { isPaused, reviseSchedule } from '../src/lib/habits.ts';
import { inventoryItemSchema, type InventoryItem } from '../src/lib/inventory.ts';
import {
  blankDay,
  dateSchema,
  daySchema,
  entrySchema,
  getSleepError,
  habitSchema,
  inferSleepDate,
  learningSchema,
  today,
  type Entry,
  type Habit,
} from '../src/lib/model.ts';
import {
  isTrashed,
  NOTE_KINDS,
  NOTE_PRIORITIES,
  NOTE_STAGES,
  noteText,
  parseInlineTags,
  storedNoteSchema,
  type Note,
} from '../src/lib/notes.ts';
import { changeNoteKind, parseSpaceSelection } from '../src/notes/detail.ts';
import { guardedDayWrite, guardedRowWrite } from './day-write.ts';
import { loadMeta, registerMcpTool, textResult } from './mcp.ts';
import {
  check,
  CONFLICT,
  editConfig,
  editVersionedRow,
  idArg,
  pastOrToday,
  pickArgs,
  requireChange,
} from './mcp-edit.ts';

// MCP tools that change existing notes, inventory items, sessions, day records and habits. Only the sent fields change;
// deleting is in worker/mcp-delete.ts.

export const NOTE_MISSING = 'Bu kimlikle bir not yok; search_notes ile kontrol et.';
export const ITEM_MISSING = 'Bu kimlikle bir parça yok; list_inventory ile kontrol et.';
const MAX_NOTE_TAGS = 30;

type DocNode = { type?: unknown; marks?: unknown; content?: unknown };
const children = (node: unknown): DocNode[] => {
  const content = (node as DocNode | null)?.content;
  return Array.isArray(content) ? content : [];
};

/** Plain paragraphs only: rewriting such a document from text loses nothing. */
function isPlainDoc(doc: unknown): boolean {
  return children(doc).every(
    (block) =>
      block?.type === 'paragraph' &&
      children(block).every(
        (node) => node?.type === 'hardBreak' || (node?.type === 'text' && !(Array.isArray(node.marks) && node.marks.length)),
      ),
  );
}

const paragraphs = (text: string) =>
  text.split(/\r?\n/).map((line) => (line ? { type: 'paragraph', content: [{ type: 'text', text: line }] } : { type: 'paragraph' }));

registerMcpTool({
  name: 'update_note',
  description:
    'Change an existing note; only the fields you send change. Prefer appendText to add something: it keeps the formatting. text replaces the whole body as plain paragraphs; when the note has formatting (headings, lists, images, code) that is refused unless replaceFormatted is true, which needs the user\'s OK. trashed: false restores a note from the trash; to move one there use delete_record with type "note".',
  scope: 'mcp-append',
  inputSchema: {
    type: 'object',
    properties: {
      noteId: { type: 'string', description: 'Note id from search_notes' },
      title: { type: 'string' },
      appendText: { type: 'string', description: 'Added as new paragraphs at the end' },
      text: { type: 'string', description: 'New full body (read get_note first)' },
      replaceFormatted: { type: 'boolean' },
      tags: { type: 'array', items: { type: 'string' }, description: 'Replaces all tags (lower case, without #)' },
      space: { type: 'string', description: '"course:<courseId>", "project:<spaceId>", "inbox" or "none"' },
      kind: { type: 'string', enum: [...NOTE_KINDS] },
      stage: { type: 'string', enum: [...NOTE_STAGES], description: 'Only for kind "idea"' },
      priority: { type: ['string', 'null'], enum: [...NOTE_PRIORITIES, null] },
      pinned: { type: 'boolean' },
      archived: { type: 'boolean' },
      trashed: { type: 'boolean', enum: [false] },
    },
    required: ['noteId'],
  },
  handler: async (args, env) => {
    const id = idArg(args, 'noteId', 'search_notes');
    const plain = pickArgs(args, ['title', 'tags', 'stage', 'pinned', 'archived'], ['priority']);
    const special = pickArgs(args, ['appendText', 'text', 'space', 'kind', 'trashed']);
    requireChange({ ...plain, ...special });
    for (const key of ['appendText', 'text', 'space'])
      if (special[key] !== undefined && typeof special[key] !== 'string') throw Error(`${key} metin olmalı.`);
    if (special.text !== undefined && special.appendText !== undefined) throw Error('text ve appendText birlikte gönderilemez.');
    if (special.trashed !== undefined && special.trashed !== false)
      throw Error('Çöpe taşımak için delete_record (type "note") kullan.');
    let space: Pick<Note, 'space' | 'inbox'> | undefined;
    if (special.space !== undefined) {
      const { config } = await loadMeta(env);
      const parsed = parseSpaceSelection(special.space as string, config.projectSpaces, resolveCourses(config));
      if (!parsed.ok) throw Error(parsed.error);
      space = parsed.value;
    }
    const note = await editVersionedRow<Note>(env, 'notes', id, NOTE_MISSING, (current) => {
      if (isTrashed(current) && special.trashed !== false)
        throw Error('Bu not çöp kutusunda; önce trashed: false ile geri al.');
      const next: Note = { ...current, ...space };
      if (special.kind !== undefined) Object.assign(next, changeNoteKind(current, special.kind as Note['kind']));
      if (special.trashed === false) next.trashedAt = null;
      const added = (special.text ?? special.appendText) as string | undefined;
      if (added !== undefined) {
        if (special.text !== undefined && !isPlainDoc(current.doc) && args.replaceFormatted !== true)
          throw Error('Bu notta biçimlendirme var ve metni değiştirmek onu siler. appendText kullan ya da kullanıcı onaylarsa replaceFormatted: true gönder.');
        next.doc = {
          type: 'doc',
          content: [...(special.text === undefined ? children(current.doc) : []), ...paragraphs(added)],
        };
        next.text = noteText(next.doc);
        next.tags = [...new Set([...current.tags, ...parseInlineTags(added)])].slice(0, MAX_NOTE_TAGS);
      }
      return check(storedNoteSchema, { ...next, ...plain });
    });
    const { doc: _doc, drawing: _drawing, media: _media, ...view } = note;
    return textResult({ ok: true, note: { ...view, text: view.text.slice(0, 2000) } });
  },
});

registerMcpTool({
  name: 'update_inventory_item',
  description:
    'Change an inventory item; only the fields you send change. For parts used or bought send quantityDelta (e.g. -2) instead of quantity. To remove an item use delete_record with type "inventory_item".',
  scope: 'mcp-append',
  inputSchema: {
    type: 'object',
    properties: {
      itemId: { type: 'string', description: 'Item id from list_inventory' },
      name: { type: 'string' },
      spec: { type: 'string' },
      category: { type: 'string' },
      quantity: { type: 'number', description: 'New total' },
      quantityDelta: { type: 'number', description: 'Added to the current quantity' },
      minQuantity: { type: 'number', description: 'Low stock threshold; 0 turns the warning off' },
      reusable: { type: 'boolean' },
    },
    required: ['itemId'],
  },
  handler: async (args, env) => {
    const id = idArg(args, 'itemId', 'list_inventory');
    const { quantityDelta: delta, ...changes } = pickArgs(args, [
      'name', 'spec', 'category', 'quantity', 'quantityDelta', 'minQuantity', 'reusable',
    ]);
    if (delta === undefined) requireChange(changes);
    else if (typeof delta !== 'number' || changes.quantity !== undefined)
      throw Error('quantityDelta bir sayı olmalı ve quantity ile birlikte gönderilemez.');
    const item = await editVersionedRow<InventoryItem>(env, 'inventory', id, ITEM_MISSING, (current) => {
      const quantity = current.quantity + Number(delta ?? 0);
      if (quantity < 0) throw Error(`Stokta yalnızca ${current.quantity} adet var.`);
      return check(inventoryItemSchema, { ...current, quantity, ...changes });
    });
    return textResult({ ok: true, item });
  },
});

registerMcpTool({
  name: 'update_daily_entry',
  description:
    'Correct a study or activity entry of any past day; only the fields you send change. To remove one use delete_record with type "daily_entry".',
  scope: 'mcp-append',
  inputSchema: {
    type: 'object',
    properties: {
      entryId: { type: 'string', description: 'Entry id from get_daily_records' },
      date: { type: 'string', description: 'YYYY-MM-DD, today or earlier' },
      subject: { type: 'string' },
      minutes: { type: ['number', 'null'], description: 'null = unknown (activity entries only)' },
      topic: { type: 'string' },
      method: { type: 'string' },
      focus: { type: ['number', 'null'], description: '1-5' },
      result: { type: 'string' },
      obstacle: { type: 'string' },
      attempted: { type: ['number', 'null'], description: 'Questions attempted' },
      correct: { type: ['number', 'null'], description: 'Questions correct' },
    },
    required: ['entryId'],
  },
  handler: async (args, env) => {
    const id = idArg(args, 'entryId', 'get_daily_records');
    const { minutes, ...changes } = pickArgs(
      args,
      ['date', 'subject', 'topic', 'method', 'result', 'obstacle'],
      ['minutes', 'focus', 'attempted', 'correct'],
    );
    if (minutes === undefined) requireChange(changes);
    else {
      if (minutes !== null && typeof minutes !== 'number') throw Error('minutes bir sayı olmalı.');
      changes.seconds = minutes === null ? null : Math.round(minutes * 60);
    }
    if (changes.date !== undefined) changes.date = pastOrToday(changes.date);
    const saved = await guardedRowWrite(env.DB, 'tracker_entries', id, (raw) => {
      if (!raw) throw Error('Bu kimlikle bir kayıt yok; get_daily_records ile kontrol et.');
      const entry = check(entrySchema, { ...(raw as Entry), ...changes });
      return { write: entry, result: { ok: true, entry, previous: raw } };
    });
    if (!saved.ok) throw Error(CONFLICT);
    return textResult(saved.result);
  },
});

registerMcpTool({
  name: 'update_day',
  description:
    'Fill in or correct the record of today or any past day: sleep times and rating, reading, mood, energy, day note, learnings. Only the fields you send change. note REPLACES the day note (use append_day_note to add to it). To remove a learning use delete_record with type "learning".',
  scope: 'mcp-append',
  inputSchema: {
    type: 'object',
    properties: {
      date: { type: 'string', description: 'YYYY-MM-DD; the day of waking up for sleep (defaults to today)' },
      bedtime: { type: 'string', description: 'HH:mm; empty string clears it' },
      wake: { type: 'string', description: 'HH:mm; empty string clears it' },
      sleepDate: { type: 'string', description: 'Day of going to bed; worked out from the times when omitted' },
      sleepQuality: { type: ['number', 'null'], description: '1 bad, 2 okay, 3 good' },
      sleepTrouble: { type: 'boolean', description: 'Had trouble falling asleep' },
      pages: { type: ['number', 'null'] },
      book: { type: 'string' },
      amMood: { type: ['number', 'null'], description: 'Morning mood 1-5' },
      pmMood: { type: ['number', 'null'], description: 'Evening mood 1-5' },
      amEnergy: { type: ['number', 'null'], description: 'Morning energy 1-5' },
      pmEnergy: { type: ['number', 'null'], description: 'Evening energy 1-5' },
      note: { type: 'string', description: 'New day note (max 2000 characters)' },
      addLearnings: {
        type: 'array',
        items: {
          type: 'object',
          properties: { text: { type: 'string' }, tag: { type: 'string', description: 'Course id or a free tag' } },
          required: ['text'],
        },
      },
    },
  },
  handler: async (args, env) => {
    const date = pastOrToday(args.date);
    const { note, addLearnings, ...changes } = pickArgs(
      args,
      ['bedtime', 'wake', 'sleepDate', 'sleepTrouble', 'book', 'note', 'addLearnings'],
      ['sleepQuality', 'pages', 'amMood', 'pmMood', 'amEnergy', 'pmEnergy'],
    );
    requireChange({ ...changes, ...pickArgs(args, ['note', 'addLearnings']) });
    if (note !== undefined) changes.notes = note;
    if (changes.sleepQuality === null) changes.sleepQuality = undefined;
    if (addLearnings !== undefined && !Array.isArray(addLearnings)) throw Error('addLearnings bir liste olmalı.');
    const learnings = ((addLearnings ?? []) as Record<string, unknown>[]).map((item) =>
      check(learningSchema, { ...pickArgs(item ?? {}, ['text', 'tag']), id: crypto.randomUUID() }),
    );
    const saved = await guardedDayWrite(env.DB, date, (existing) => {
      const previous = existing ?? blankDay();
      const next = { ...previous, ...changes, learnings: [...previous.learnings, ...learnings] };
      if ((changes.bedtime !== undefined || changes.wake !== undefined) && changes.sleepDate === undefined)
        next.sleepDate = inferSleepDate(next.bedtime, next.wake, date);
      const day = check(daySchema, next);
      const sleepError = getSleepError(day, date);
      if (sleepError) throw Error(sleepError);
      const { blocks: _b, planMoves: _m, progressSessions: _p, ...view } = day;
      const before = Object.fromEntries(Object.keys(changes).map((key) => [key, previous[key as keyof typeof previous] ?? null]));
      return { write: day, result: { ok: true, date, day: view, previous: before } };
    });
    if (!saved.ok) throw Error(CONFLICT);
    return textResult(saved.result);
  },
});

const HABIT_TEXT = ['name', 'area', 'why', 'identity', 'cue', 'place', 'smallStep', 'environment', 'reward'];

registerMcpTool({
  name: 'save_habit',
  description:
    'Create a habit (omit habitId; name, smallStep and weekdays are required) or change one (send habitId from list_habits; only the sent fields change). New weekdays apply from today on, so past statistics stay correct. paused: true / false pauses or resumes it.',
  scope: 'mcp-append',
  inputSchema: {
    type: 'object',
    properties: {
      habitId: { type: 'string' },
      ...Object.fromEntries(HABIT_TEXT.map((key) => [key, { type: 'string' }])),
      kind: { type: 'string', enum: ['build', 'break'], description: 'New habits only (default build)' },
      weekdays: { type: 'array', items: { type: 'number' }, description: '0=Sunday … 6=Saturday' },
      startsOn: { type: 'string', description: 'YYYY-MM-DD, new habits only (default today)' },
      paused: { type: 'boolean' },
    },
  },
  handler: async (args, env) => {
    const changes = pickArgs(args, HABIT_TEXT);
    const { weekdays, kind, startsOn, paused } = pickArgs(args, ['weekdays', 'kind', 'startsOn', 'paused']);
    requireChange({ ...changes, ...pickArgs(args, ['weekdays', 'paused']) });
    if (weekdays !== undefined && !Array.isArray(weekdays)) throw Error('weekdays bir gün listesi olmalı (0=Pazar … 6=Cumartesi).');
    if (args.habitId && (kind !== undefined || startsOn !== undefined))
      throw Error('kind ve startsOn yalnızca yeni alışkanlıkta verilebilir.');
    const now = today();
    return textResult(
      await editConfig(env, (config) => {
        const previous = args.habitId ? config.habits.find((h) => h.id === args.habitId) : undefined;
        if (args.habitId && !previous) throw Error('Bu kimlikle bir alışkanlık yok; list_habits ile kontrol et.');
        if (!previous && !weekdays) throw Error('Yeni alışkanlık için weekdays gerekli.');
        const base = previous ?? {
          id: crypto.randomUUID(), name: '', kind: kind ?? 'build', area: '', why: '', identity: '', cue: '', place: '',
          smallStep: '', environment: '', reward: '', pauses: [],
          schedules: [{ from: check(dateSchema, startsOn ?? now), days: weekdays }],
        };
        const next = { ...base, ...changes } as Habit;
        if (previous && weekdays) {
          const first = previous.schedules[0].from;
          next.schedules = reviseSchedule(previous, first > now ? first : now, weekdays as number[]);
        }
        if (paused === true && !isPaused(next, now)) next.pauses = [...next.pauses, { from: now, to: null }];
        if (paused === false) next.pauses = next.pauses.map((p) => (p.to === null ? { ...p, to: now } : p));
        const habit = check(habitSchema, next);
        return {
          patch: { habits: previous ? config.habits.map((h) => (h.id === habit.id ? habit : h)) : [...config.habits, habit] },
          result: { ok: true, ...(previous ? {} : { created: true }), habit },
        };
      }),
    );
  },
});
