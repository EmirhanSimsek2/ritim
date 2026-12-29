import { shiftDate, type Course } from './model.ts';
import { foldTr } from './search.ts';

// Workers AI likes to round off a card with things the message never said ("be ready for the exam", "29 Aralık'ta ders
// yok" for "no lecture this week"). It must therefore quote the message for every sentence, and these pure helpers
// drop whatever the message does not back. They cannot prove a translation right; they catch added advice, dates,
// times and numbers, and sentences without a source.

export type SourceMessage = {
  /** Subject, attachment names and cleaned body: everything the AI was shown. */
  text: string;
  /** Day the message was sent (YYYY-MM-DD). */
  referenceDate: string;
  courses: readonly Course[];
};

export type GroundingFacts = {
  /** Dates written in the message or accepted for the card. */
  dates: ReadonlySet<string>;
  /** Digit runs the card may contain. */
  numbers: ReadonlySet<string>;
};

export type AiFact = { quote: string; tr: string };

const MIN_QUOTE_KEY = 8;
const MAX_FACTS = 3;

const MONTH =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|ocak|subat|mart|nisan|mayis|haziran|temmuz|agustos|eylul|ekim|kasim|aralik)';
const DAY_CUE_RE = new RegExp(
  [
    '\\b(?:today|tonight|tomorrow|this (?:morning|afternoon|evening)|(?:mon|tues|wednes|thurs|fri|satur|sun)days?)\\b',
    '\\b(?:bugun|yarin|bu (?:sabah|aksam)|pazartesi|sali|carsamba|persembe|cuma|cumartesi|pazar)(?:\\b|(?=[a-z]{1,4}\\b))',
    `\\b\\d{1,2}(?:st|nd|rd|th|\\.)?\\s*(?:of\\s+)?${MONTH}`,
    `\\b${MONTH}\\.?\\s*\\d{1,2}\\b`,
    '\\b\\d{1,2}\\s?[./-]\\s?(?:0?[1-9]|1[0-2])\\b',
    '\\b\\d{4}-\\d{2}-\\d{2}\\b',
  ].join('|'),
);

/** Does the text name a day at all? "this week" does not, so a date the AI gives for it is a guess. */
export function namesADay(text: string): boolean {
  return DAY_CUE_RE.test(foldTr(text));
}

const digitRuns = (text: string) => (text.match(/\d+/g) ?? []).map((n) => String(Number(n)));

/** The hour (24 or 12-hour form) must stand in the text as a clock time ("at 3", "15.00", "3 pm"), not in "Quiz-4". */
export function statesHour(text: string, time: string): boolean {
  const hour = Number(time.slice(0, 2));
  const h = `0?(?:${hour}|${hour % 12 || 12})`;
  return new RegExp(
    `\\b(?:at|by|from|until|saat\\w*)\\s+${h}\\b|(?<![\\d.:/-])${h}(?:[:.][0-5]\\d(?![\\d.])|\\s?(?:[ap]\\.?m\\b|o.?clock))`,
  ).test(foldTr(text));
}

/** `dates`: written in the message or accepted for the card; `times`: "HH:mm" likewise. */
export function groundingFacts(
  message: SourceMessage,
  dates: readonly string[],
  times: readonly string[],
  courseId: string | null,
): GroundingFacts {
  const folded = foldTr(message.text);
  const all = new Set(dates);
  if (/\b(?:today|tonight|bugun)/.test(folded)) all.add(message.referenceDate);
  if (/\b(?:tomorrow|yarin)/.test(folded)) all.add(shiftDate(message.referenceDate, 1));
  const course = message.courses.find((c) => c.id === courseId);
  const numbers = new Set(digitRuns([message.text, course?.code, course?.name, ...all, ...times].join(' ')));
  return { dates: all, numbers };
}

/** No number and no date in `text` beyond what the message (or the card's own date and time) gives. */
export function numbersBacked(text: string, facts: GroundingFacts, datesInText: readonly string[]): boolean {
  return digitRuns(text).every((n) => facts.numbers.has(n)) && datesInText.every((d) => facts.dates.has(d));
}

// Folded Turkish: "-malı/-meli", "gerekmektedir", "unutmayın", "hazır olun", "getiriniz", "yükleyin".
const ADVICE_RE =
  /(?:mali|meli)(?:dir|dirlar|dirler|siniz|sin|yiz|lar|ler)?\b|\bgerek(?:mekte|iyor|ir|li|ecek)|\b(?:unutma|zorunlu|lazim|lutfen|tavsiye|oneril|onerir)|\bhazir(?:lik\w*)? ol|(?:iniz|unuz)[.!]?$|\b(?!yarin|bugun)[a-z]{3,}(?:in|un)[.!]?$/;
const DIRECTIVE_RE =
  /\b(?:please|must|should|shall|need|needs|needed|required?|requires|mandatory|compulsory|obligatory|(?:have|has) to|expected to|recommend(?:ed)?|advised?|suggest(?:ed)?|make sure|be sure|ensure|remember|don.?t forget|do not|due|deadline|submissions?|son (?:tarih|gun)|teslim)\b|(?:^|[.;:,!]\s*|\b(?:and|then)\s+)(?:be|bring|submit|upload|send|check|review|read|prepare|study|solve|register|fill|attend|join|come|use|download|contact)\b/;

/** Advice or an order in the Turkish sentence needs one in the quote. */
export function addsAdvice(tr: string, quote: string): boolean {
  const foldedQuote = foldTr(quote).trim();
  return ADVICE_RE.test(foldTr(tr).trim()) && !DIRECTIVE_RE.test(foldedQuote) && !ADVICE_RE.test(foldedQuote);
}

/** Only the first sentence: a second one has no quote of its own. "Dr. Ayşe", "8. hafta" and "14.00" do not end one. */
function firstSentence(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  const end = /(?<!(?<!\p{L})(?:\p{L}{1,2}|prof|doç|öğr|gör|arş|Prof|Doç|Öğr|Gör|Arş))(?<!\d)[.!?](?=\s+\p{Lu})/u.exec(flat);
  const sentence = end ? flat.slice(0, end.index + 1) : flat;
  return sentence.charAt(0).toLocaleUpperCase('tr') + sentence.slice(1);
}

const textKey = (text: string) => foldTr(text).replace(/[^\p{L}\p{N}]+/gu, '');

/**
 * The Turkish sentences whose quote really stands in the message (each part of it used once), without added advice,
 * dates or numbers. Empty when nothing holds: the caller then shows the message's own words.
 */
export function groundedSummary(
  aiFacts: readonly AiFact[],
  message: SourceMessage,
  facts: GroundingFacts,
  datesIn: (text: string) => readonly string[],
  maxChars: number,
): string {
  const source = textKey(message.text);
  const used: [number, number][] = [];
  let summary = '';
  for (const fact of aiFacts.slice(0, MAX_FACTS)) {
    const key = textKey(fact.quote);
    const start = key.length >= MIN_QUOTE_KEY ? source.indexOf(key) : -1;
    if (start < 0 || used.some(([from, to]) => start < to && start + key.length > from)) continue;
    const sentence = firstSentence(fact.tr);
    if (!sentence || addsAdvice(sentence, fact.quote) || !numbersBacked(sentence, facts, datesIn(sentence))) continue;
    const next = [summary, /[.!?…]$/.test(sentence) ? sentence : `${sentence}.`].filter(Boolean).join(' ');
    if (next.length > maxChars) continue;
    used.push([start, start + key.length]);
    summary = next;
  }
  return summary;
}
