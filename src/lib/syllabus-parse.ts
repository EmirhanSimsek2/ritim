// Paste importer for weekly syllabus schedules (lazy, pure).
// Turns pasted PDF/Word/table/list text into `{ week, planned }[]`; the raw text is never stored.

import type { ParsedSyllabusWeek } from './syllabus.ts';

const MAX_WEEK = 20;
const MAX_PLANNED_CHARS = 400;

const SEPARATOR_LINE_RE = /^[\s|:\-–—_=+]+$/;

// Explicit week markers: "Week 3", "Wk 3", "W03", "W 3", "Hafta 3", "3. hafta", "3. Hafta:"
const EXPLICIT_PREFIX_RE = /^(?:(?:week|wk|hafta)\s*\.?\s*(\d{1,2})|w\s*0?(\d{1,2})|(\d{1,2})\s*\.\s*hafta)\b(?:\s*[:.\-–—)\t]\s*|\s+|$)(.*)$/i;

// Numeric list markers: "3 - Topic", "3 – Topic", "3) Topic", "3. Topic", "3: Topic"
// Negative lookaheads avoid matching decimals ("3.1 Section"), ranges ("2-3"), or times ("12:30").
const NUMERIC_PREFIX_RE = /^(\d{1,2})\s*(?:\.(?!\d)|:(?!\d)|\)|[-–—](?=\s))\s*(.*)$/;

// Exact week cell in a tab- or pipe-delimited table (also allows bare "3" or "03").
const TABLE_WEEK_CELL_RE = /^(?:(?:week|wk|hafta)\s*\.?\s*(\d{1,2})|w\s*0?(\d{1,2})|(\d{1,2})\s*\.\s*hafta|(\d{1,2})\s*[.)]?)$/i;

type LineMatch = { kind: 'week'; week: number; topic: string } | { kind: 'continuation'; text: string } | { kind: 'ignore' };

function capTopic(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, MAX_PLANNED_CHARS).trim();
}

function parseTableCells(cells: string[]): LineMatch | null {
  if (cells.length < 2) return null;
  const first = cells[0].trim();
  const rest = cells
    .slice(1)
    .map((c) => c.trim())
    .filter((c) => c.length > 0 && !SEPARATOR_LINE_RE.test(c))
    .join(' · ');
  const cellMatch = first.match(TABLE_WEEK_CELL_RE);
  if (cellMatch) {
    const week = Number(cellMatch[1] ?? cellMatch[2] ?? cellMatch[3] ?? cellMatch[4]);
    return { kind: 'week', week, topic: rest };
  }
  const explicit = first.match(EXPLICIT_PREFIX_RE);
  if (explicit) {
    const week = Number(explicit[1] ?? explicit[2] ?? explicit[3]);
    const head = (explicit[4] ?? '').trim();
    return { kind: 'week', week, topic: [head, rest].filter(Boolean).join(' · ') };
  }
  return null;
}

function parseLine(raw: string): LineMatch {
  const trimmed = raw.trim();
  if (!trimmed || SEPARATOR_LINE_RE.test(trimmed)) return { kind: 'ignore' };

  // Pipe-delimited table row (e.g. Markdown / Word copy): "| Week 3 | Topic | Notes |"
  if (trimmed.includes('|')) {
    const stripped = trimmed.replace(/^\|/, '').replace(/\|$/, '');
    const cells = stripped.split('|');
    const tableMatch = parseTableCells(cells);
    if (tableMatch) return tableMatch;
    const joined = cells
      .map((c) => c.trim())
      .filter((c) => c.length > 0 && !SEPARATOR_LINE_RE.test(c))
      .join(' · ');
    return joined ? { kind: 'continuation', text: joined } : { kind: 'ignore' };
  }

  // Tab-delimited table row (Word / Excel / PDF table copy): "3\tLaplace transforms"
  if (raw.includes('\t')) {
    const cells = raw.split('\t').map((c) => c.trim());
    // Drop leading empty cells produced by indented table rows.
    while (cells.length > 0 && cells[0] === '') cells.shift();
    const tableMatch = parseTableCells(cells);
    if (tableMatch) return tableMatch;
    const joined = cells.filter(Boolean).join(' · ');
    return joined ? { kind: 'continuation', text: joined } : { kind: 'ignore' };
  }

  const explicit = trimmed.match(EXPLICIT_PREFIX_RE);
  if (explicit) {
    const week = Number(explicit[1] ?? explicit[2] ?? explicit[3]);
    return { kind: 'week', week, topic: (explicit[4] ?? '').trim() };
  }

  const numeric = trimmed.match(NUMERIC_PREFIX_RE);
  if (numeric) {
    const week = Number(numeric[1]);
    return { kind: 'week', week, topic: (numeric[2] ?? '').trim() };
  }

  return { kind: 'continuation', text: trimmed };
}

/**
 * Parse pasted weekly syllabus text into `{ week, planned }[]`.
 * - Recognises English & Turkish week prefixes, numbered lists, and tab/pipe tables.
 * - Appends continuation lines to the previous valid week; drops junk lines before the first week.
 * - Ignores week numbers outside 1..20; merges duplicate weeks; caps each planned text at 400 chars.
 */
export function parseSyllabusWeeks(text: string): ParsedSyllabusWeek[] {
  const entries = new Map<number, string[]>();
  let currentWeek: number | null = null;
  let currentSegmentIndex = -1;

  for (const rawLine of text.split(/\r?\n/)) {
    const parsed = parseLine(rawLine);
    if (parsed.kind === 'ignore') continue;

    if (parsed.kind === 'week') {
      if (!Number.isInteger(parsed.week) || parsed.week < 1 || parsed.week > MAX_WEEK) {
        currentWeek = null;
        currentSegmentIndex = -1;
        continue;
      }
      currentWeek = parsed.week;
      const list = entries.get(currentWeek) ?? [];
      list.push(parsed.topic);
      entries.set(currentWeek, list);
      currentSegmentIndex = list.length - 1;
      continue;
    }

    // Continuation line: attach to the current active week (ignore header lines before week 1).
    if (currentWeek !== null && currentSegmentIndex >= 0) {
      const list = entries.get(currentWeek)!;
      const prev = list[currentSegmentIndex];
      list[currentSegmentIndex] = prev ? `${prev} ${parsed.text}` : parsed.text;
    }
  }

  const result: ParsedSyllabusWeek[] = [];
  for (const [week, parts] of [...entries.entries()].sort((a, b) => a[0] - b[0])) {
    const nonEmpty = parts.map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean);
    if (nonEmpty.length === 0) continue;
    result.push({
      week,
      planned: capTopic(nonEmpty.join('; ')),
    });
  }
  return result;
}
