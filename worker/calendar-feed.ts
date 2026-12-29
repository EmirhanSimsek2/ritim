import { resolveCourses } from '../src/lib/academics.ts';
import { buildCalendarFeed } from '../src/lib/calendar-feed.ts';
import { authenticateDeviceToken, readConfig, type DevicesEnv } from './devices.ts';
import { fail } from './http.ts';

// `GET /api/calendar/<token>.ics`: calendar apps cannot send an Authorization header, so the key is in the address. It
// is a device key with the `calendar-read` scope only: it opens nothing else, is stored hashed and can be revoked in
// Settings. Keep the address out of logs.
const FEED_ROUTE = /^\/api\/calendar\/([a-f0-9]{64})\.ics$/;

export const isCalendarFeedPath = (path: string): boolean => path.startsWith('/api/calendar/');

export async function calendarFeedRequest(request: Request, path: string, env: DevicesEnv): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return fail(405, 'method_not_allowed', 'Bu işlem desteklenmiyor.');
  const auth = await authenticateDeviceToken(request, env, 'calendar-read', 'cal', FEED_ROUTE.exec(path)?.[1] ?? '');
  if (!auth.ok) return fail(auth.status, auth.code, auth.error, auth.status === 429 ? { 'Retry-After': '900' } : {});
  const now = Date.now();
  const config = await readConfig(env);
  const body = buildCalendarFeed(config.exams ?? [], resolveCourses(config), now);
  await env.DB.prepare('UPDATE device_tokens SET last_used_at=? WHERE id=?').bind(now, auth.deviceId).run();
  return new Response(request.method === 'HEAD' ? null : body, {
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'inline; filename="ritim.ics"',
      'Cache-Control': 'no-store, private',
      'X-Content-Type-Options': 'nosniff',
      'X-Robots-Tag': 'noindex',
    },
  });
}
