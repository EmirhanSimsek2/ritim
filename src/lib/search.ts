const TR_MAP: Record<string, string> = {
  ç: 'c',
  ğ: 'g',
  ı: 'i',
  ö: 'o',
  ş: 's',
  ü: 'u',
};

// Turkish-aware folding: "İŞLEMCİ" and "islemci" become the same string.
export function foldTr(s: string): string {
  return s
    .toLocaleLowerCase('tr')
    .replace(/[çğıöşü]/g, (ch) => TR_MAP[ch])
    .normalize('NFD')
    .replace(/\p{M}/gu, '') // also removes the dot of "i̇" (i + U+0307)
    .replace(/\s+/g, ' ')
    .trim();
}

// Edit distance ≤ 1 (one substitution, insertion or deletion) in O(n).
function withinOneEdit(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (i === a.length && i === b.length) return true;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
  const [long, short] = a.length > b.length ? [a, b] : [b, a];
  return long.slice(i + 1) === short.slice(i);
}

const FUZZY_MIN_LENGTH = 4;

export type SearchableNote = {
  title?: string;
  text?: string;
  tags?: readonly string[];
  bom?: readonly { part: string; note: string }[];
  links?: readonly { label: string }[];
  media?: readonly { transcript?: string; summary?: readonly string[] }[];
};

export function noteSearchText(note: SearchableNote): string {
  return foldTr(
    [
      note.title,
      note.text,
      ...(note.tags ?? []),
      ...(note.bom ?? []).flatMap((item) => [item.part, item.note]),
      ...(note.links ?? []).map((link) => link.label),
      ...(note.media ?? []).flatMap((m) => [m.transcript, ...(m.summary ?? [])]),
    ]
      .filter((part): part is string => typeof part === 'string' && part !== '')
      .join(' '),
  );
}

// Every query word must appear. Words of ≥4 letters may also match a word of the
// note (or its same-length prefix) with a single-letter difference: "seme" → "Şema".
export function matchesQuery(note: SearchableNote, q: string): boolean {
  const words = foldTr(q).split(' ').filter(Boolean);
  if (words.length === 0) return true;
  const haystack = noteSearchText(note);
  let tokens: string[] | null = null;
  return words.every((word) => {
    if (haystack.includes(word)) return true;
    if (word.length < FUZZY_MIN_LENGTH) return false;
    tokens ??= haystack.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    return tokens.some(
      (token) => withinOneEdit(word, token) || withinOneEdit(word, token.slice(0, word.length)),
    );
  });
}
