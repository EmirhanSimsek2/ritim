import { CanvasError, createCanvasClient, htmlToText, localTime, type CanvasEnv } from './canvas-client.ts';
import { classifyFile, fileMeta, type CanvasFile } from './canvas-files.ts';
import { fail } from './http.ts';
import { parseCanvasId } from './mcp-canvas-files.ts';
import { registerMcpTool, textResult } from './mcp.ts';

// `GET /api/canvas-file/<expiry>-<fileId>-<courseId>-<signature>`: the original bytes of one Canvas file. The MCP client
// downloads it from a shell, where it cannot send its OAuth token, so the address carries its own short-lived permission.
// - The signature covers the file and the expiry: a link opens that one file only, for LINK_TTL_MS.
// - Its key is derived from CANVAS_TOKEN (no extra secret); replacing the token also ends every open link.
// - Neither the token nor Canvas's own download URL leaves the Worker. Keep the address out of logs.
export const CANVAS_FILE_ROUTE = '/api/canvas-file/';
export const LINK_TTL_MS = 5 * 60_000;
export const MAX_ORIGINAL_BYTES = 100 * 1024 * 1024;

const LINK_RE = /^\/api\/canvas-file\/(\d{13})-(\d{1,15})-(\d{1,15})-([a-f0-9]{64})$/;
const NO_COURSE = 0;
const encoder = new TextEncoder();

const linkKey = (token: string) =>
  crypto.subtle.importKey(
    'raw',
    encoder.encode(`ritim:canvas-file-link:${token}`),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );

const linkMessage = (expires: number, fileId: number, courseId: number) =>
  encoder.encode(`${expires}-${fileId}-${courseId}`);

const toHex = (bytes: ArrayBuffer) =>
  Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');

const fromHex = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], (pair) => parseInt(pair, 16));

const fileName = (meta: CanvasFile) => meta.display_name || meta.filename || `file-${meta.id}`;
const fileType = (meta: CanvasFile) => meta['content-type'] ?? meta.content_type ?? null;

function assertDownloadable(meta: CanvasFile): string {
  if (meta.locked_for_user || meta.hidden_for_user) {
    const reason = htmlToText(meta.lock_explanation, 600);
    throw new CanvasError(reason ? `Bu dosya kilitli: ${reason}` : 'Bu dosya erişime kilitli veya gizli.');
  }
  if (typeof meta.size === 'number' && meta.size > MAX_ORIGINAL_BYTES) {
    const sizeMb = (meta.size / (1024 * 1024)).toFixed(1);
    throw new CanvasError(`Dosya çok büyük (${sizeMb} MB); üst sınır ${MAX_ORIGINAL_BYTES / (1024 * 1024)} MB.`);
  }
  if (!meta.url) throw new CanvasError('Dosya için indirme adresi bulunamadı.');
  return meta.url;
}

/** RFC 5987 header value; characters that are unsafe in a file name become `_`. */
function attachment(name: string): string {
  const safe = name.replace(/[^\p{L}\p{N} ._-]/gu, '_').slice(0, 150);
  return `attachment; filename*=UTF-8''${encodeURIComponent(safe)}`;
}

export async function canvasFileRequest(request: Request, path: string, env: CanvasEnv): Promise<Response> {
  if (request.method !== 'GET') return fail(405, 'method_not_allowed', 'Bu işlem desteklenmiyor.', { Allow: 'GET' });
  const [, expiresText, fileText, courseText, signature] = LINK_RE.exec(path) ?? [];
  const token = env.CANVAS_TOKEN?.trim();
  const expires = Number(expiresText);
  const fileId = Number(fileText);
  const courseId = Number(courseText);
  if (
    !signature ||
    !token ||
    !(await crypto.subtle.verify('HMAC', await linkKey(token), fromHex(signature), linkMessage(expires, fileId, courseId))) ||
    expires <= Date.now()
  )
    return fail(404, 'not_found', 'Bağlantı geçersiz ya da süresi dolmuş; get_canvas_file_link ile yenisini iste.');

  try {
    const canvas = createCanvasClient(env);
    const meta = await fileMeta(canvas, fileId, courseId === NO_COURSE ? null : courseId);
    const file = await canvas.openDownload(assertDownloadable(meta));
    const servedType = file.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if (servedType === 'text/html' && classifyFile(fileName(meta), fileType(meta)) !== 'html') {
      await file.body?.cancel();
      throw new CanvasError('Canvas dosya yerine HTML sayfası döndürdü (yetki veya oturum hatası olabilir).');
    }
    // Passed through unread: buffering a large file would not fit the Workers Free CPU limit. Always a plain download,
    // so an HTML course file can never run as a page of this app.
    return new Response(file.body, {
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': attachment(fileName(meta)),
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cache-Control': 'no-store, private',
        'X-Content-Type-Options': 'nosniff',
        'X-Robots-Tag': 'noindex',
      },
    });
  } catch (cause) {
    if (cause instanceof CanvasError) return fail(502, 'server_unavailable', cause.message);
    throw cause;
  }
}

registerMcpTool({
  name: 'get_canvas_file_link',
  description:
    'Get a short-lived link (5 minutes, this one file only, read-only) to the ORIGINAL bytes of any Canvas course file: PDF, slides, images, ZIP, anything up to 100 MB. Use it when formulas, figures or layout matter, because read_canvas_file returns only text. Download it from the shell without a browser, e.g. curl -fsS -o "<name>" "<url>", check that the size equals sizeBytes, then open the local file (a PDF shows its pages with formulas and figures). Needs network access to the host of the url; if the environment blocks it, tell the user instead of retrying. Do not repeat the link in your reply unless the user asks for it.',
  scope: 'mcp-read',
  inputSchema: {
    type: 'object',
    properties: {
      fileId: { type: 'number', description: 'Canvas file id from list_canvas_files (required)' },
      courseId: { type: 'number', description: 'Canvas course id (optional, recommended)' },
    },
    required: ['fileId'],
  },
  handler: async (args, env, origin) => {
    const fileId = parseCanvasId(args.fileId, 'fileId', true);
    const courseId = parseCanvasId(args.courseId, 'courseId', false);
    const canvas = createCanvasClient(env); // throws when CANVAS_TOKEN is missing
    const meta = await fileMeta(canvas, fileId, courseId);
    assertDownloadable(meta);

    const expires = Date.now() + LINK_TTL_MS;
    const message = linkMessage(expires, fileId, courseId ?? NO_COURSE);
    const signature = toHex(await crypto.subtle.sign('HMAC', await linkKey(env.CANVAS_TOKEN!.trim()), message));
    return textResult({
      fileId,
      courseId,
      name: fileName(meta),
      contentType: fileType(meta),
      sizeBytes: meta.size ?? null,
      updated: localTime(meta.updated_at ?? meta.modified_at ?? meta.created_at),
      url: `${origin}${CANVAS_FILE_ROUTE}${expires}-${fileId}-${courseId ?? NO_COURSE}-${signature}`,
      expiresInSeconds: LINK_TTL_MS / 1000,
    });
  },
});
