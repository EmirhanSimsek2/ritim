import type { Day } from './model.ts';

export function clearReadingDay<T extends Day>(day: T): T {
  return { ...day, pages: null, book: '' };
}

/**
 * Collects unique non-empty book titles from `days` in most-recent-first order,
 * and returns the most recently logged book up to `referenceDate` (falling back
 * to the latest book overall) for pre-filling new reading logs.
 */
export function extractRecentBooks(
  days: Record<string, Day>,
  referenceDate?: string,
): { lastBook: string; books: string[] } {
  const dated = Object.entries(days)
    .map(([date, day]) => ({ date, book: day.book.trim() }))
    .filter((entry) => entry.book.length > 0)
    .sort((a, b) => b.date.localeCompare(a.date));

  const seen = new Set<string>();
  const books: string[] = [];
  for (const entry of dated) {
    const key = entry.book.toLocaleLowerCase('tr');
    if (seen.has(key)) continue;
    seen.add(key);
    books.push(entry.book);
  }

  const upToRef = referenceDate
    ? dated.find((entry) => entry.date <= referenceDate)?.book
    : undefined;
  const lastBook = upToRef ?? books[0] ?? '';
  return { lastBook, books };
}
