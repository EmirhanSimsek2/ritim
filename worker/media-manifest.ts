// GET /api/backup/media-manifest — R2 medya yedeği için salt-okunur liste.
// D1 ve `wrangler d1 export` R2 nesnelerini kapsamaz; yerel betik (`npm run backup:media`) bu listeyi alıp
// dosyaları mevcut oturumlu uçlardan (`/api/media/:id`, `/api/course-photos/:id/file`) indirir.
// Burada R2'ye hiç gidilmez: yalnızca iki D1 okuması (tek batch). İndirmeler R2 B sınıfı bütçe kilidinden geçer.
export interface MediaManifestEnv {
  DB: D1Database;
}

export const MEDIA_MANIFEST_PATH = '/api/backup/media-manifest';
export const MEDIA_MANIFEST_VERSION = 1;

type MediaRow = { id: string; note_id: string; kind: string; mime: string; bytes: number; created_at: number };
type PhotoRow = {
  id: string;
  course_id: string;
  term_id: string;
  week: number;
  taken_date: string;
  mime: string;
  bytes: number;
  caption: string;
  created_at: number;
};

const sum = (rows: { bytes: number }[]) => rows.reduce((total, row) => total + Number(row.bytes || 0), 0);

export async function mediaManifestRequest(request: Request, env: MediaManifestEnv): Promise<Response | null> {
  if (request.method !== 'GET') return null;
  const [mediaResult, photoResult] = await env.DB.batch([
    env.DB.prepare('SELECT id,note_id,kind,mime,bytes,created_at FROM media ORDER BY created_at,id'),
    env.DB.prepare(
      'SELECT id,course_id,term_id,week,taken_date,mime,bytes,caption,created_at FROM course_photos ORDER BY created_at,id',
    ),
  ]);
  const mediaRows = (mediaResult.results ?? []) as MediaRow[];
  const photoRows = (photoResult.results ?? []) as PhotoRow[];
  return Response.json(
    {
      version: MEDIA_MANIFEST_VERSION,
      generatedAt: Date.now(),
      media: mediaRows.map((row) => ({
        id: row.id,
        noteId: row.note_id,
        kind: row.kind,
        mime: row.mime,
        bytes: row.bytes,
        createdAt: row.created_at,
        path: `/api/media/${encodeURIComponent(row.id)}`,
      })),
      coursePhotos: photoRows.map((row) => ({
        id: row.id,
        courseId: row.course_id,
        termId: row.term_id,
        week: row.week,
        takenDate: row.taken_date,
        mime: row.mime,
        bytes: row.bytes,
        caption: row.caption,
        createdAt: row.created_at,
        path: `/api/course-photos/${encodeURIComponent(row.id)}/file`,
      })),
      totals: {
        media: { count: mediaRows.length, bytes: sum(mediaRows) },
        coursePhotos: { count: photoRows.length, bytes: sum(photoRows) },
      },
    },
    { headers: { 'Cache-Control': 'no-store, private', 'X-Content-Type-Options': 'nosniff' } },
  );
}
