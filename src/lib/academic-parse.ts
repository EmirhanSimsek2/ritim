import {
  LETTER_GRADES,
  type Academic,
  type AcademicCourse,
  type AcademicSeason,
  type AcademicSummary,
  type CourseAttempt,
  type LetterGrade,
} from './academic-schema.ts';
import { courseIdFor, normCode } from './academic.ts';

// Paste importer for AGÜ texts: the "Öğrenci Müfredat Durum Formu" (curriculum slots, Z/S, credit, ECTS, latest
// attempt) and the undergraduate transcript (full attempt history, CGPA). Only course rows and the summary
// numbers are extracted; personal identity lines (ID number, student number, name, birth date, contact) are
// dropped before parsing and long digit runs are blanked, so nothing personal can reach the stored data.
// Preparatory (PREP / İngilizce hazırlık) courses are always dropped.

export type ParsedAttempt = CourseAttempt;

export type ParsedCourse = {
  code: string;
  name: string;
  required?: boolean;
  credit?: number;
  ects?: number;
  year?: number | null;
  season?: AcademicSeason | null;
  /** Code actually taken for this curriculum slot (form only). */
  takenAs?: string;
  attempts: ParsedAttempt[];
  /** True when the attempts are the full history (transcript), false for the form's latest attempt only. */
  fullHistory: boolean;
};

export type ParseResult = {
  courses: ParsedCourse[];
  summary: Partial<AcademicSummary>;
  droppedPersonal: number;
  droppedPrep: number;
};

const GRADE_SET = new Set<string>(LETTER_GRADES);
// Longest first so "A-" wins over "A" when splitting glued tokens.
const GRADE_PREFIXES = [...LETTER_GRADES].sort((a, b) => b.length - a.length);
const SEASON_TR: Record<string, string> = {
  fall: 'Güz',
  güz: 'Güz',
  g: 'Güz',
  spring: 'Bahar',
  bahar: 'Bahar',
  b: 'Bahar',
  summer: 'Yaz',
  yaz: 'Yaz',
  y: 'Yaz',
};

const PERSONAL_LINE =
  /(kimlik|\bID\s*Number\b|öğrenci\s*no|student\s*id|adı\s*soyadı|\bsurname\b|^name\b|doğum|birth|e-?posta|e-?mail|\btel\b|telefon|phone|adres|address|baba\s*adı|anne\s*adı|uyruk|nationality)/i;
const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/g;
const LONG_DIGITS = /\d{9,}/g;
const PREP_CODE = /^(PREP|ANSUM)/;
const PREP_TEXT = /(HAZIRLIK|PREPARATORY|Prep_Exemption)/i;

const CODE = String.raw`[A-Z]{2,12}(?:\s?\d{1,5}[A-Z]*)?`;
const NUM = String.raw`\d+(?:[.,]\d+)?`;
const GRADE = String.raw`(?:A-|A|B\+|B-|B|C\+|C-|C|D\+|D|F|NA|S|U|EX|W|I)`;

const FORM_HEADER = /^(\d)\.\s*Sınıf\s+(Güz|Bahar)\b/i;
const FORM_ROW = new RegExp(
  String.raw`^(${CODE})\s+(.+?)\s+([ZS])\s+(${NUM})\s+(${NUM})(?:\s+(\d{2}-\d{2})(IMG|G|B|Y)\s+(${CODE})\s+(.+?)\s+([ZS])\s+(${NUM})\s+(${NUM})(?:\s+(${GRADE}))?)?$`,
);
const OUTSIDE_HEADER = /Müfredat\s+Dışı/i;
const OUTSIDE_ROW = new RegExp(
  String.raw`^(\d{4})-(\d{4})\s+(Güz|Bahar|Yaz)\s+(${CODE})\s+(.+?)\s+\d+\+\d+\s+(${NUM})\s+(${NUM})\s+\d\s+([ZS])\s+.*?\s(${GRADE})$`,
);
const TRANSCRIPT_TERM = /^(\d{4})\s*[/-]\s*(\d{4})\s+(Fall|Spring|Summer|Güz|Bahar|Yaz)$/i;
const TRANSCRIPT_ROW = new RegExp(
  String.raw`^(${CODE})\s+(.+?)\s+(${NUM})\s+(${NUM})(?:\s+(${GRADE})(?:\s+(?:--|${NUM})){0,2})?(?:\s+R\s*/.*)?$`,
);

const num = (s: string) => Number(s.replace(',', '.'));
const titleCase = (s: string) =>
  s
    .toLocaleLowerCase('en')
    .replace(/(^|[\s(/-])(\p{L})/gu, (_, pre: string, ch: string) => pre + ch.toLocaleUpperCase('en'))
    .replace(/\b(Ii|Iii|Iv|Vi|Agu|Hdl)\b/g, (w) => w.toUpperCase());

export function termLabel(startYear: string, season: string): string {
  const y = startYear.slice(-2);
  const next = String((Number(y) + 1) % 100).padStart(2, '0');
  return `${y}-${next} ${SEASON_TR[season.toLocaleLowerCase('tr')] ?? season}`;
}

function termFromShort(short: string, letter: string): string {
  return `${short} ${SEASON_TR[letter.toLowerCase()] ?? letter}`;
}

/** Sort key for "25-26 Güz" style labels (Güz < Bahar < Yaz); unknown labels keep their order. */
export function termOrder(label: string): number {
  const m = /^(\d{2})-\d{2}\s+(Güz|Bahar|Yaz)$/.exec(label);
  if (!m) return Number.MAX_SAFE_INTEGER;
  return Number(m[1]) * 10 + ['Güz', 'Bahar', 'Yaz'].indexOf(m[2]);
}

function cleanName(name: string): string {
  return titleCase(name.replace(LONG_DIGITS, '').replace(/\(\d\)$/, '').trim()).slice(0, 120);
}

/**
 * Splits rows that a PDF copy glued together, e.g. "… Z 3 4 AMATH161 CALCULUS …" (grade A + next code). A token is
 * split only when it is a known code, or a grade letter followed by a known code (or the "Ders Kodu" header).
 */
function splitGlued(line: string, known: ReadonlySet<string>): string[] {
  const re = /\s[ZS]\s\d+(?:,\d+)?\s\d+\s(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) {
    const token = m[1];
    const at = m.index + m[0].length - token.length;
    if (/^\d{2}-\d{2}/.test(token)) continue;
    if (known.has(token) && at > 0) return [line.slice(0, at).trim(), ...splitGlued(line.slice(at), known)];
    for (const g of GRADE_PREFIXES) {
      const rest = token.slice(g.length);
      if (token.startsWith(g) && rest && (known.has(rest) || rest === 'Ders')) {
        return [line.slice(0, at + g.length).trim(), ...splitGlued(line.slice(at + g.length), known)];
      }
    }
  }
  return [line];
}

const isPrepLike = (c: ParsedCourse) =>
  PREP_CODE.test(c.code) ||
  (/^[A-Z]+(100|200)$/.test(c.code) && c.attempts.length > 0 && c.attempts.every((a) => a.grade && ['S', 'U', 'NA', 'EX'].includes(a.grade)));

export function parseAcademicText(text: string, knownCodes: Iterable<string> = []): ParseResult {
  const known = new Set([...knownCodes].map(normCode));
  const summary: Partial<AcademicSummary> = {};
  let droppedPersonal = 0;
  let droppedPrep = 0;
  const form = new Map<string, ParsedCourse>();
  const transcript = new Map<string, ParsedCourse>();
  const outside = new Map<string, ParsedCourse>();
  let formYear: number | null = null;
  let formSeason: AcademicSeason | null = null;
  let mode: 'none' | 'form' | 'outside' | 'transcript' | 'skip' = 'none';
  let term = '';
  const ratios: [number, number][] = [];

  const rawLines = text.replace(/\r/g, '').split('\n');
  const lines: string[] = [];
  for (const raw of rawLines) {
    const line = raw.replace(/\s+/g, ' ').trim();
    if (!line) continue;
    if (PERSONAL_LINE.test(line)) {
      droppedPersonal++;
      continue;
    }
    lines.push(...splitGlued(line.replace(EMAIL, '').replace(LONG_DIGITS, ''), known));
  }

  for (const line of lines) {
    // Summary numbers (form: "Genel Not Ortalaması : 2,50", value-only ": 20 / 30"; transcript: "CGPA … TOTAL GR …").
    const total = /CGPA\s*:\s*([0-4][.,]\d{1,2})\s+TOTAL GR\s*:\s*[\d.,]+\s+TOTAL ECTS\s*:\s*(\d+)\s+ACHIEVED ECTS\s*:\s*(\d+)/i.exec(line);
    if (total) {
      summary.gpa = num(total[1]);
      summary.gpaEcts = Number(total[2]);
      summary.earnedEcts ??= Number(total[3]);
      continue;
    }
    const gpaLabel = /Genel\s+Not\s+Ortalaması\s*:\s*([0-4][.,]\d{1,2})/i.exec(line);
    if (gpaLabel) summary.gpa ??= num(gpaLabel[1]);
    const creditLabel = /Başarılan\s+Kredi\s*\/\s*Toplam\s+Kredi\s*:\s*([\d.,]+)\s*\/\s*([\d.,]+)/i.exec(line);
    if (creditLabel) [summary.earnedCredits, summary.totalCredits] = [num(creditLabel[1]), num(creditLabel[2])];
    const ectsLabel = /Başarılan\s+AKTS\s*\/\s*Toplam\s+AKTS\s*:\s*([\d.,]+)\s*\/\s*([\d.,]+)/i.exec(line);
    if (ectsLabel) [summary.earnedEcts, summary.totalEcts] = [num(ectsLabel[1]), num(ectsLabel[2])];
    if (gpaLabel || creditLabel || ectsLabel) continue;
    const valueGpa = /^:\s*([0-4],\d{2})$/.exec(line);
    if (valueGpa) {
      summary.gpa ??= num(valueGpa[1]);
      continue;
    }
    const valueRatio = /^:\s*(\d+(?:,\d+)?)\s*\/\s*(\d+(?:,\d+)?)$/.exec(line);
    if (valueRatio) {
      ratios.push([num(valueRatio[1]), num(valueRatio[2])]);
      continue;
    }
    const dateTr = /^:\s*(\d{2})\.(\d{2})\.(\d{4})\b/.exec(line);
    if (dateTr) {
      summary.asOf ??= `${dateTr[3]}-${dateTr[2]}-${dateTr[1]}`;
      continue;
    }
    const dateEn = /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\w*\s+(\d{1,2}),\s+(\d{4})$/.exec(line);
    if (dateEn) {
      const month = 'JanFebMarAprMayJunJulAugSepOctNovDec'.indexOf(dateEn[1]) / 3 + 1;
      summary.asOf ??= `${dateEn[3]}-${String(month).padStart(2, '0')}-${dateEn[2].padStart(2, '0')}`;
      continue;
    }

    const header = FORM_HEADER.exec(line);
    if (header) {
      const year = Number(header[1]);
      mode = year >= 1 && year <= 4 ? 'form' : 'skip';
      formYear = year;
      formSeason = /güz/i.test(header[2]) ? 'fall' : 'spring';
      continue;
    }
    if (OUTSIDE_HEADER.test(line)) {
      mode = 'outside';
      continue;
    }
    const termHeader = TRANSCRIPT_TERM.exec(line);
    if (termHeader) {
      mode = 'transcript';
      term = termLabel(termHeader[1], termHeader[3]);
      continue;
    }
    if (PREP_TEXT.test(line)) {
      // "2025_Prep_Exemption" block header or a preparatory row.
      if (!/\d/.test(line.replace(/Prep_Exemption/i, '')) || /^\d{4}_Prep/i.test(line)) mode = 'skip';
      else droppedPrep++;
      continue;
    }

    if (mode === 'skip') {
      if (FORM_ROW.test(line) || TRANSCRIPT_ROW.test(line)) droppedPrep++;
      continue;
    }

    if (mode === 'form') {
      const r = FORM_ROW.exec(line);
      if (!r) continue;
      const code = normCode(r[1]);
      if (PREP_CODE.test(code)) {
        droppedPrep++;
        continue;
      }
      const takenCode = r[8] ? normCode(r[8]) : '';
      const attempts: ParsedAttempt[] =
        r[6] && r[7] !== 'IMG' ? [{ term: termFromShort(r[6], r[7]), grade: (r[13] as LetterGrade | undefined) ?? null }] : [];
      form.set(code, {
        code,
        name: cleanName(r[2]),
        required: r[3] === 'Z',
        credit: num(r[4]),
        ects: num(r[5]),
        year: formYear,
        season: formSeason,
        takenAs: takenCode && takenCode !== code ? takenCode : '',
        attempts,
        fullHistory: false,
      });
      continue;
    }

    if (mode === 'outside') {
      const r = OUTSIDE_ROW.exec(line);
      if (!r) continue;
      const code = normCode(r[4]);
      if (PREP_CODE.test(code)) {
        droppedPrep++;
        continue;
      }
      const prev = outside.get(code);
      outside.set(code, {
        code,
        name: cleanName(r[5]),
        required: r[8] === 'Z',
        credit: num(r[6]),
        ects: num(r[7]),
        year: null,
        season: null,
        attempts: [...(prev?.attempts ?? []), { term: termLabel(r[1], r[3]), grade: r[9] as LetterGrade }],
        fullHistory: true,
      });
      continue;
    }

    if (mode === 'transcript') {
      if (/^CGPA\b/i.test(line)) continue;
      const r = TRANSCRIPT_ROW.exec(line);
      if (!r) continue;
      const credit = num(r[3]);
      const ects = num(r[4]);
      if (credit > 30 || ects > 60) continue;
      const code = normCode(r[1]);
      if (PREP_CODE.test(code)) {
        droppedPrep++;
        continue;
      }
      const grade = r[5] && GRADE_SET.has(r[5]) ? (r[5] as LetterGrade) : null;
      const prev = transcript.get(code);
      const attempts = (prev?.attempts ?? []).filter((a) => a.term !== term);
      transcript.set(code, {
        code,
        name: cleanName(r[2]),
        credit,
        ects,
        attempts: [...attempts, { term, grade }],
        fullHistory: true,
      });
    }
  }

  if (ratios[0]) [summary.earnedCredits, summary.totalCredits] = [summary.earnedCredits ?? ratios[0][0], summary.totalCredits ?? ratios[0][1]];
  if (ratios[1]) [summary.earnedEcts, summary.totalEcts] = [summary.earnedEcts ?? ratios[1][0], summary.totalEcts ?? ratios[1][1]];

  const courses: ParsedCourse[] = [...form.values()];
  for (const c of [...transcript.values(), ...outside.values()]) {
    const formHit = courses.find((f) => f.code === c.code || f.takenAs === c.code);
    if (formHit) {
      // The transcript has the full history; it wins over the form's latest-attempt-only view.
      formHit.attempts = c.attempts;
      formHit.fullHistory = true;
      continue;
    }
    if (!known.has(c.code) && isPrepLike(c)) {
      droppedPrep++;
      continue;
    }
    courses.push(c);
  }
  for (const c of courses) c.attempts.sort((a, b) => termOrder(a.term) - termOrder(b.term));
  return { courses, summary, droppedPersonal, droppedPrep };
}

/** Curriculum slot a taken code belongs to: exact code / takenAs, "GLB1XX" wildcards, or "TURK02" ← TURK102. */
export function matchSlot(code: string, courses: readonly AcademicCourse[]): AcademicCourse | null {
  const c = normCode(code);
  const exact = courses.find((s) => normCode(s.code) === c || (s.takenAs && normCode(s.takenAs) === c));
  if (exact) return exact;
  for (const slot of courses) {
    const s = normCode(slot.code);
    if (slot.takenAs) continue;
    const wild = /^([A-Z]+\d*)(X+)$/.exec(s);
    if (wild && new RegExp(`^${wild[1]}\\d{${wild[2].length}}$`).test(c)) return slot;
    const short = /^([A-Z]+)(\d{2})$/.exec(s);
    if (short && new RegExp(`^${short[1]}\\d${short[2]}$`).test(c)) return slot;
  }
  return null;
}

export type ImportChange = {
  code: string;
  kind: 'update' | 'add';
  /** Readable before → after for the attempts (e.g. "25-26 Güz F → 26-27 Güz …"). */
  attempts: { before: CourseAttempt[]; after: CourseAttempt[] };
  takenAs: string;
  fieldsChanged: boolean;
};

export type MergeResult = { next: Academic; changes: ImportChange[] };

const sameAttempts = (a: CourseAttempt[], b: CourseAttempt[]) =>
  a.length === b.length && a.every((x, i) => x.term === b[i].term && x.grade === b[i].grade);

/**
 * Merges parsed rows into the current academic data by curriculum slot. Full histories (transcript) replace a
 * course's attempts; a latest-attempt-only row (form) only adds or fills that term. Summary numbers found in the
 * text replace the entered ones. Courses outside the curriculum are added under "other" only when `addUnmatched`.
 */
export function mergeParsed(current: Academic, parsed: ParseResult, addUnmatched = true): MergeResult {
  const courses = current.courses.map((c) => ({ ...c, attempts: [...c.attempts] }));
  const changes: ImportChange[] = [];
  for (const p of parsed.courses) {
    // Curriculum-form rows carry their semester; transcript and "outside the curriculum" rows are matched to a slot.
    const formRow = typeof p.year === 'number';
    let slot = formRow ? (courses.find((c) => normCode(c.code) === p.code) ?? null) : matchSlot(p.code, courses);
    let kind: ImportChange['kind'] = 'update';
    if (!slot) {
      if (!formRow && !addUnmatched) continue;
      slot = {
        id: courseIdFor(p.code, courses.map((c) => c.id)),
        code: p.code,
        name: p.name,
        required: p.required ?? true,
        credit: p.credit ?? null,
        ects: p.ects ?? null,
        year: p.year ?? null,
        season: p.season ?? null,
        takenAs: '',
        attempts: [],
        prereqs: [],
        note: '',
      };
      courses.push(slot);
      kind = 'add';
    }
    const before = slot.attempts;
    let fieldsChanged = false;
    const set = <K extends keyof AcademicCourse>(key: K, value: AcademicCourse[K] | undefined) => {
      if (value === undefined || slot![key] === value) return;
      slot![key] = value;
      fieldsChanged = true;
    };
    if (formRow) {
      if (!slot.name) set('name', p.name);
      set('required', p.required);
      set('credit', p.credit);
      set('ects', p.ects);
      set('year', p.year);
      set('season', p.season);
      set('takenAs', p.takenAs);
    } else {
      if (!slot.name) set('name', p.name);
      if (slot.credit === null) set('credit', p.credit);
      if (slot.ects === null) set('ects', p.ects);
      if (normCode(slot.code) !== p.code && !slot.takenAs) set('takenAs', p.code);
    }
    let after: CourseAttempt[];
    if (p.fullHistory) {
      // The transcript may still list a course left this term as in progress, or not at all.
      const left = before.filter((a) => a.dropped);
      const isLeft = (a: CourseAttempt) => left.some((x) => x.term === a.term) && (a.grade === null || a.grade === 'F');
      after = p.attempts.map((a) => (isLeft(a) ? { ...a, grade: 'F' as const, dropped: true } : a));
      after.push(...left.filter((x) => !after.some((a) => a.term === x.term)));
      after.sort((x, y) => termOrder(x.term) - termOrder(y.term));
    }
    else {
      after = [...before];
      for (const a of p.attempts) {
        const i = after.findIndex((x) => x.term === a.term);
        if (i < 0) after.push(a);
        else if (after[i].grade === null && a.grade !== null) after[i] = a;
      }
      after.sort((x, y) => termOrder(x.term) - termOrder(y.term));
    }
    after = after.slice(-10);
    slot.attempts = after;
    if (kind === 'add' || fieldsChanged || !sameAttempts(before, after)) {
      changes.push({ code: slot.code, kind, attempts: { before, after }, takenAs: slot.takenAs, fieldsChanged });
    }
  }
  const s = parsed.summary;
  const summary = {
    ...current.summary,
    ...Object.fromEntries(Object.entries(s).filter(([, v]) => v !== undefined)),
  };
  return { next: { ...current, summary, courses }, changes };
}
