import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import worker from '../worker/index.ts';
import { digest } from '../worker/crypto.ts';
import { DEFAULT_COURSES } from '../src/lib/academics.ts';
import { buildCalendarFeed, foldLine } from '../src/lib/calendar-feed.ts';
import { initialState } from '../src/lib/model.ts';
import { loadComponent } from './helpers/load-tsx.mjs';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';

const ORIGIN = 'https://ritim.example';
const NOW = Date.UTC(2026, 11, 29, 18, 0);
const exam = (patch) => ({ id: 'e1', course: 'de', label: 'Final', start: '2027-01-06', end: '', note: '', source: '', ...patch });
const unfold = (ics) => ics.replace(/\r\n /g, '');
const events = (exams) =>
  unfold(buildCalendarFeed(exams, DEFAULT_COURSES, NOW)).split('BEGIN:VEVENT').slice(1).map((e) => e.trim().split('\r\n'));

test('feed: a timed exam is written in UTC and lasts one hour; a day without a time is all-day', () => {
  const [timed, day] = events([exam({ time: '09:15', note: 'B204 salonunda' }), exam({ id: 'e2', label: 'Quiz 4' })]);
  assert.ok(timed.includes('DTSTART:20270106T061500Z') && timed.includes('DTEND:20270106T071500Z'));
  assert.ok(timed.includes('LOCATION:B204'));
  assert.ok(timed.some((l) => /^DESCRIPTION:Bitiş saati bilinmiyor\\; 1 saat/.test(l)));
  assert.ok(timed.includes('UID:exam-e1@ritim'));
  assert.ok(day.includes('DTSTART;VALUE=DATE:20270106') && day.includes('DTEND;VALUE=DATE:20270107'));
  assert.ok(!day.some((l) => /^(LOCATION|DESCRIPTION)/.test(l)));
});

test('feed: an open exam range covers its days until the day is known; an assignment is due on its last day', () => {
  const range = exam({ id: 'r', label: 'Final haftası', start: '2027-01-04', end: '2027-01-08', time: '10:00' });
  const [open] = events([range]);
  assert.ok(open.includes('DTSTART;VALUE=DATE:20270104') && open.includes('DTEND;VALUE=DATE:20270109'));
  assert.equal(events([range, exam({})]).length, 1, 'the exact day replaces the range');
  const [due] = events([exam({ label: 'Proje raporu', start: '2026-12-25', end: '2027-01-01', time: '23:59' })]);
  assert.ok(due.includes('DTSTART:20270101T205900Z') && !due.some((l) => l.startsWith('DTEND')));
  assert.ok(due.some((l) => /^SUMMARY:.*Proje raporu \(son teslim\)$/.test(l)));
  assert.equal(events([exam({ start: '' })]).length, 0, 'no date, no event');
});

test('feed: notes stay private, text cannot add lines, long lines are folded at 75 bytes', () => {
  const label = `Quiz; 1, 2\nEND:VEVENT ${'ğüşiöç'.repeat(20)}`;
  const ics = buildCalendarFeed([exam({ label, note: 'gizli not', source: 'gizli kaynak' })], DEFAULT_COURSES, NOW);
  assert.doesNotMatch(ics, /gizli/);
  assert.equal((ics.match(/^END:VEVENT\r$/gm) ?? []).length, 1);
  assert.match(unfold(ics), /Quiz\\; 1\\, 2 END:VEVENT/);
  for (const line of ics.split('\r\n')) assert.ok(new TextEncoder().encode(line).length <= 75, line);
  assert.equal(foldLine('ğ'.repeat(100)).replace(/\r\n /g, ''), 'ğ'.repeat(100));
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n') && ics.endsWith('END:VCALENDAR\r\n'));
});

async function setup() {
  const db = sqliteD1({ maxQueries: 50 });
  await db.DB.prepare("INSERT INTO sessions(token_hash,expires_at) VALUES(?,?)").bind(await digest('a'.repeat(64)), Date.now() + 3_600_000).run();
  const config = { ...initialState(), exams: [exam({ time: '09:15' })] };
  await db.DB.prepare("INSERT OR REPLACE INTO tracker_meta(id,revision,config) VALUES('owner',1,?)").bind(JSON.stringify(config)).run();
  const env = { DB: db.DB, LOGIN_KEY_HASH: '' };
  const call = (path, { method = 'GET', headers = {}, body } = {}) =>
    worker.fetch(new Request(ORIGIN + path, { method, headers: { origin: ORIGIN, ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) }), env);
  const cookie = `ritim_session=${'a'.repeat(64)}`;
  const pair = async (scopes) => (await call('/api/devices', { method: 'POST', headers: { cookie }, body: { name: 'Takvim', scopes } })).json();
  return { ...db, env, call, cookie, pair };
}

test('GET /api/calendar/<key>.ics: works without a session, only with a calendar key, until it is removed', async () => {
  const t = await setup();
  try {
    const { token, device } = await t.pair(['calendar-read']);
    const res = await t.call(`/api/calendar/${token}.ics`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /^text\/calendar/);
    assert.match(res.headers.get('cache-control'), /no-store/);
    assert.match(await res.text(), /DTSTART:20270106T061500Z/);
    const { devices } = await (await t.call('/api/devices', { headers: { cookie: t.cookie } })).json();
    assert.ok(devices[0].lastUsedAt > 0, 'the settings card shows when it was read');
    const head = await t.call(`/api/calendar/${token}.ics`, { method: 'HEAD' });
    assert.deepEqual([head.status, await head.text()], [200, '']);
    assert.equal((await t.call(`/api/calendar/${token}.ics`, { method: 'POST' })).status, 405);

    // The calendar key opens nothing else, and other keys do not open the calendar.
    const bearer = { authorization: `Bearer ${token}` };
    assert.equal((await t.call('/api/state', { headers: bearer })).status, 401);
    assert.equal((await t.call('/api/quick-notes/spaces', { headers: bearer })).status, 403);
    assert.equal((await t.call('/api/mail-ingest', { method: 'POST', headers: bearer, body: { emails: [] } })).status, 403);
    const other = await t.pair(['mcp-read']);
    assert.equal((await t.call(`/api/calendar/${other.token}.ics`)).status, 403);
    assert.equal((await t.call('/api/calendar/x.ics', { headers: bearer })).status, 401, 'the header is not read here');

    await t.call(`/api/devices/${device.id}`, { method: 'DELETE', headers: { cookie: t.cookie } });
    assert.equal((await t.call(`/api/calendar/${token}.ics`)).status, 401);
  } finally {
    t.sqlite.close();
  }
});

test('calendar feed: guessing is rate limited and an error log never holds the key', async () => {
  const t = await setup();
  const logged = [];
  const { error } = console;
  try {
    const { token } = await t.pair(['calendar-read']);
    for (let i = 0; i < 21; i += 1) await t.call(`/api/calendar/${'b'.repeat(64)}.ics`);
    assert.equal((await t.call(`/api/calendar/${'b'.repeat(64)}.ics`)).status, 429);

    console.error = (...args) => logged.push(JSON.stringify(args));
    const broken = { ...t.env, DB: { prepare: () => { throw Error('down'); } } };
    const res = await worker.fetch(new Request(`${ORIGIN}/api/calendar/${token}.ics`), broken);
    assert.equal(res.status, 503);
    assert.equal(logged.length, 1);
    assert.doesNotMatch(logged[0], new RegExp(token));
  } finally {
    console.error = error;
    t.sqlite.close();
  }
});

test('settings card: says who can read the link; the preview cannot create one', () => {
  const { default: Card } = loadComponent('../src/components/CalendarFeedSettings.tsx', import.meta.url);
  const html = renderToStaticMarkup(createElement(Card, { demo: false, readOnly: false }));
  assert.match(html, /Bağlantıyı bilen herkes/);
  assert.match(html, /Bağlantı oluştur/);
  assert.match(renderToStaticMarkup(createElement(Card, { demo: false, readOnly: true })), /<button[^>]*disabled/);
  assert.doesNotMatch(renderToStaticMarkup(createElement(Card, { demo: true, readOnly: false })), /<button/);
});
