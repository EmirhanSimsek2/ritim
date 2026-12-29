// The place of an exam or class, read from the suggestion's own text. Nothing is stored: when the text names no room
// the card says so. Assignment names ("Lab 3") and course codes ("EE201") must not look like rooms.

const CODE = "(?:[A-Z]\\d{3}|[A-Z]\\d[A-Z]\\d{2}|[A-Z]-\\d{2,4})";
// "B204", "F0A33", "B-204"
const ROOM_CODE = new RegExp(`(?<![\\p{L}\\p{N}-])${CODE}(?![\\p{L}\\p{N}-])`, 'u');
// "Amfi 2", "Derslik 104", "Room 12"
const NAMED_ROOM = /(?<!\p{L})(?:derslik|salon|amfi|room|classroom|lecture hall|hall)\s*(?:no\s*)?[:.]?\s*\d{1,4}[A-Z]?(?![\p{L}\p{N}])/iu;

// AGÜ's BA building ("in BA09", "my office (BA 130)"). "BA 201" alone is a course code, so the words before it decide.
const BA_ROOM = /(?<=(?<!\p{L})(?:in|at|room|office|salon|derslik)\s+\(?|\()BA\s?\d{2,3}(?![\p{L}\p{N}])/u;

export function placeFromText(...texts: string[]): string | null {
  for (const text of texts) {
    const match = ROOM_CODE.exec(text) ?? BA_ROOM.exec(text) ?? NAMED_ROOM.exec(text);
    if (match) return match[0].replace(/\s+/g, ' ');
  }
  return null;
}
