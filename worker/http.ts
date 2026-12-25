// JSON replies and request bodies shared by the Worker routes.
const HEADERS = { 'Cache-Control': 'no-store, private', 'X-Content-Type-Options': 'nosniff' };

export const reply = (data: unknown, status = 200, extra: HeadersInit = {}) =>
  Response.json(data, { status, headers: { ...HEADERS, ...extra } });

/** Error reply. `code` is translated by the client, so it needs an `err.<code>` text in both languages. */
export const fail = (status: number, code: string, error: string, extra: HeadersInit = {}) =>
  reply({ error, code }, status, extra);

/** Reads the body as text; null when it is larger than `max` bytes. */
export async function readText(request: Request, max: number): Promise<string | null> {
  if (Number(request.headers.get('content-length') ?? 0) > max) return null;
  const text = await request.text();
  return new TextEncoder().encode(text).byteLength > max ? null : text;
}

/** Parses a JSON body. `index.ts` turns the thrown errors into 413 (`too_large`) and 400 (`invalid_request`). */
export async function readBody(request: Request, max: number) {
  const text = await readText(request, max);
  if (text === null) throw Error('İstek çok büyük.');
  return JSON.parse(text);
}

/** JSON object body, or null when it is missing, malformed or too large. */
export async function readJsonObject(request: Request, max: number): Promise<Record<string, unknown> | null> {
  const text = await readText(request, max);
  if (text === null) return null;
  try {
    const raw = JSON.parse(text);
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
