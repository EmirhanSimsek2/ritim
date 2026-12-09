// v3.1 Paket 3: çıktı / görev bazlı hedefler — şema ve sınırlar, dönem hesapları, Projeler köprüsü,
// Worker eski istemci + gelecek tarih koruması, Hedeflerim çizimi.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  MAX_COMPLETIONS_PER_GOAL,
  MAX_MILESTONE_GOALS,
  MAX_TOTAL_COMPLETIONS,
  addMilestoneCompletion,
  exampleMilestoneGoal,
  hasFutureCompletion,
  matchingGoalsForProject,
  milestoneGoalsSchema,
  milestoneProgress,
  mondayOf,
  periodKey,
  recentPeriodHistory,
  removeMilestoneCompletion,
} from '../src/lib/milestone-goals.ts';
import { initialState, stateSchema, today } from '../src/lib/model.ts';
import { getPatch } from '../src/lib/patch.ts';
import { demoState } from '../src/lib/demo.ts';
import worker from '../worker/index.ts';
import { digest } from '../worker/crypto.ts';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';
import { loadComponent } from './helpers/load-tsx.mjs';

const { default: GoalsView } = loadComponent('../src/components/GoalsView.tsx', import.meta.url);

const T0 = Date.UTC(2026, 6, 1, 9); // 2026-07-01
const goal = (over = {}) => ({ ...exampleMilestoneGoal('g1', T0), ...over });
const done = (id, date, extra = {}) => ({ id, date, note: '', ...extra });
const TERM = { id: 't1', name: '2026-27 Güz', weekOneStart: '2026-09-28', totalWeeks: 14, breakWeeks: [8] };

test('şema: örnek hedef geçerli; eski kayıtlarda alan yok (opsiyonel); bozuk/çok uzun değerler reddedilir', () => {
  assert.equal(milestoneGoalsSchema.safeParse([goal()]).success, true);
  assert.equal(stateSchema.safeParse(initialState()).success, true, 'milestoneGoals olmadan da geçerli');
  assert.equal(stateSchema.safeParse({ ...initialState(), milestoneGoals: [goal()] }).success, true);
  assert.equal(milestoneGoalsSchema.safeParse([goal({ title: '' })]).success, false);
  assert.equal(milestoneGoalsSchema.safeParse([goal({ targetCount: 0 })]).success, false);
  assert.equal(milestoneGoalsSchema.safeParse([goal({ period: 'daily' })]).success, false);
  assert.equal(milestoneGoalsSchema.safeParse([goal({ id: 'a b' })]).success, false);
  assert.equal(milestoneGoalsSchema.safeParse([goal({ completions: [done('c1', '2026-02-30')] })]).success, false);
  assert.equal(milestoneGoalsSchema.safeParse([goal({ completions: [{ ...done('c1', '2026-07-02'), note: 'x'.repeat(81) }] })]).success, false);
  assert.equal(milestoneGoalsSchema.safeParse([goal(), goal()]).success, false, 'kimlik tekrarı');
  assert.equal(
    milestoneGoalsSchema.safeParse([goal({ completions: [done('c1', '2026-07-02'), done('c1', '2026-07-03')] })]).success,
    false,
  );
});

test('sınırlar: en kötü durum yapılandırma yaması 250 kB gövde sınırının çok altında kalır', () => {
  const longTr = (n) => 'ğ'.repeat(n); // UTF-8'de 2 bayt
  const goals = Array.from({ length: MAX_MILESTONE_GOALS }, (_, i) => ({
    id: `g${String(i).padStart(39, '0')}`,
    title: longTr(80),
    period: 'monthly',
    targetCount: 100,
    unit: longTr(20),
    linkedProjectKind: 'hardware',
    archived: false,
    createdAt: T0,
    completions: [],
  }));
  let n = 0;
  for (const g of goals) {
    while (g.completions.length < 7 && n < MAX_TOTAL_COMPLETIONS) {
      g.completions.push({ id: `c${String(n++).padStart(39, '0')}`, date: '2026-07-01', note: longTr(80), projectId: 'p'.repeat(100) });
    }
  }
  assert.equal(n, MAX_TOTAL_COMPLETIONS);
  assert.equal(milestoneGoalsSchema.safeParse(goals).success, true);
  const bytes = Buffer.byteLength(JSON.stringify(goals));
  assert.ok(bytes < 100_000, `en kötü durum ${bytes} bayt`);
  goals[0].completions.push({ id: 'extra', date: '2026-07-01', note: '' });
  assert.equal(milestoneGoalsSchema.safeParse(goals).success, false, 'toplam kayıt sınırı');
  assert.equal(
    milestoneGoalsSchema.safeParse([
      goal({ completions: Array.from({ length: MAX_COMPLETIONS_PER_GOAL + 1 }, (_, i) => done(`c${i}`, '2026-07-01')) }),
    ]).success,
    false,
    'hedef başına kayıt sınırı',
  );
});

test('dönem anahtarları: aylık, haftalık Pazartesi (Pazar dahil), dönemlik içi/dışı, tek seferlik', () => {
  assert.equal(periodKey('monthly', '2026-12-09'), '2026-12');
  assert.equal(mondayOf('2026-12-09'), '2026-12-07'); // Çarşamba
  assert.equal(mondayOf('2026-12-13'), '2026-12-07'); // Pazar → aynı hafta
  assert.equal(mondayOf('2026-12-07'), '2026-12-07');
  assert.equal(periodKey('weekly', '2027-01-01'), '2026-12-28');
  assert.equal(periodKey('term', '2026-12-09', TERM), 'term:t1');
  assert.equal(periodKey('term', '2026-09-27', TERM), 'term:outside');
  assert.equal(periodKey('term', '2027-01-10', TERM), 'term:t1', '14 hafta + 1 tatil haftası');
  assert.equal(periodKey('term', '2027-01-11', TERM), 'term:outside');
  assert.equal(periodKey('once', '2026-12-09'), 'once');
});

test('ilerleme ve son 6 dönem şeridi', () => {
  const g = goal({
    completions: [done('a', '2026-10-05'), done('b', '2026-12-02'), done('c', '2026-12-08'), done('old', '2026-03-01')],
  });
  const p = milestoneProgress(g, '2026-12-09');
  assert.deepEqual([p.done, p.target, p.met], [2, 1, true]);
  assert.deepEqual(p.completionsInPeriod.map((c) => c.id), ['c', 'b'], 'yeniden eskiye');
  const history = recentPeriodHistory(g, '2026-12-09', 6);
  assert.deepEqual(
    history.map((h) => [h.key, h.state, h.current]),
    [
      ['2026-07', 'empty', false],
      ['2026-08', 'empty', false],
      ['2026-09', 'empty', false],
      ['2026-10', 'met', false],
      ['2026-11', 'empty', false],
      ['2026-12', 'met', true],
    ],
  );
  // Hedef bu ay oluşturulduysa önceki boş aylar gösterilmez; geriye tarihli kayıt varsa o ay görünür.
  const fresh = goal({ createdAt: Date.UTC(2026, 11, 1), completions: [done('x', '2026-10-15')] });
  assert.deepEqual(recentPeriodHistory(fresh, '2026-12-09', 6).map((h) => h.key), ['2026-10', '2026-12']);
  const weekly = goal({ period: 'weekly', targetCount: 2, createdAt: T0, completions: [done('w', '2026-12-08')] });
  const wh = recentPeriodHistory(weekly, '2026-12-09', 3);
  assert.deepEqual(wh.map((h) => [h.key, h.state]), [['2026-11-23', 'empty'], ['2026-11-30', 'empty'], ['2026-12-07', 'partial']]);
  assert.equal(recentPeriodHistory(goal({ period: 'once' }), '2026-12-09').length, 1);
});

test('Projeler köprüsü: tür eşleşmesi, arşiv ve tamamlanmamış proje hariç, aynı proje iki kez sayılmaz', () => {
  const hw = goal({ id: 'hw', linkedProjectKind: 'hardware' });
  const sw = goal({ id: 'sw', linkedProjectKind: 'software' });
  const archived = goal({ id: 'ar', linkedProjectKind: 'hardware', archived: true });
  const project = { id: 'p1', kind: 'hardware', status: 'done' };
  assert.deepEqual(matchingGoalsForProject([hw, sw, archived], project).map((g) => g.id), ['hw']);
  assert.deepEqual(matchingGoalsForProject([hw], { ...project, status: 'active' }), []);
  assert.deepEqual(matchingGoalsForProject([hw], { ...project, kind: undefined }), []);
  assert.deepEqual(matchingGoalsForProject(undefined, project), []);
  const after = addMilestoneCompletion([hw], 'hw', done('c1', '2026-12-09', { projectId: 'p1' }));
  assert.equal(after[0].completions.length, 1);
  assert.deepEqual(matchingGoalsForProject(after, project), [], 'zaten sayılan proje tekrar önerilmez');
  const twice = addMilestoneCompletion(after, 'hw', done('c2', '2026-12-09', { projectId: 'p1' }));
  assert.equal(twice[0].completions.length, 1, 'aynı projeyle ikinci kayıt eklenmez');
  assert.equal(removeMilestoneCompletion(twice, 'hw', 'c1')[0].completions.length, 0);
  assert.equal(hasFutureCompletion(after, '2026-12-09'), false);
  assert.equal(hasFutureCompletion(after, '2026-12-08'), true);
});

async function workerSession() {
  const { DB, close } = sqliteD1();
  const key = 'b'.repeat(40);
  const env = { DB, LOGIN_KEY_HASH: await digest(key), ASSETS: { fetch: async () => new Response('ok') } };
  const origin = 'https://ritim.test';
  const loginRes = await worker.fetch(
    new Request(`${origin}/api/login`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ key }),
    }),
    env,
  );
  const cookie = loginRes.headers.get('set-cookie').split(';')[0];
  const get = async () => (await worker.fetch(new Request(`${origin}/api/state`, { headers: { cookie } }), env)).json();
  const put = (revision, patch) =>
    worker.fetch(
      new Request(`${origin}/api/state`, {
        method: 'PUT',
        headers: { origin, cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ revision, patch }),
      }),
      env,
    );
  return { get, put, close };
}

test('Worker PUT /api/state: eski istemci milestoneGoals göndermese de korunur; gelecek tarihli kayıt 400', async () => {
  const s = await workerSession();
  try {
    const first = await s.get();
    const withGoals = { ...first.data, milestoneGoals: [goal({ completions: [done('c1', today())] })] };
    const put1 = await s.put(first.revision, getPatch(first.data, withGoals));
    assert.equal(put1.status, 200);
    const rev1 = (await put1.json()).revision;

    // Paket 3'ten önceki istemci: config'te milestoneGoals anahtarı hiç yok.
    const { entries: _e, days: _d, habitDays: _h, milestoneGoals: _m, ...legacyConfig } = withGoals;
    legacyConfig.activities = [...legacyConfig.activities, 'Koşu'];
    const put2 = await s.put(rev1, { config: legacyConfig });
    assert.equal(put2.status, 200);
    const after = await s.get();
    assert.equal(after.data.milestoneGoals?.[0]?.completions?.length, 1, 'eski istemci çıktı hedeflerini silmemeli');
    assert.ok(after.data.activities.includes('Koşu'));

    // Gelecek tarihli kayıt reddedilir.
    const future = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    const bad = { ...after.data, milestoneGoals: [goal({ completions: [done('c2', future)] })] };
    const put3 = await s.put(after.revision, getPatch(after.data, bad));
    assert.equal(put3.status, 400);
    assert.equal((await put3.json()).code, 'future_date');

    // Yeni istemci hedefi açıkça boşaltabilir (anahtar var → korunmaz).
    const cleared = { ...after.data, milestoneGoals: [] };
    const put4 = await s.put(after.revision, getPatch(after.data, cleared));
    assert.equal(put4.status, 200);
    assert.deepEqual((await s.get()).data.milestoneGoals, []);
  } finally {
    s.close();
  }
});

test('Hedeflerim: süre hedefi yokken de Çıktı & Görev Hedefleri bölümü ve ilerleme görünür', () => {
  const state = { ...initialState(), milestoneGoals: [goal({ completions: [done('c1', today())] })] };
  const html = renderToStaticMarkup(
    createElement(GoalsView, {
      state,
      day: { pages: null },
      date: today(),
      onEditGoals() {},
      onSaveMilestones: async () => true,
    }),
  );
  assert.match(html, /data-testid="milestone-goals"/);
  assert.match(html, /Çıktı &amp; Görev Hedefleri/);
  assert.match(html, /Aylık 1 fiziksel ürün/);
  assert.match(html, /1 \/ 1 ürün/);
  assert.match(html, /data-met="1"/);
  assert.match(html, /Çıktı kaydet/);
  // onSaveMilestones verilmezse bölüm yok (eski çağıranlar etkilenmez).
  const legacy = renderToStaticMarkup(createElement(GoalsView, { state, day: { pages: null }, date: today(), onEditGoals() {} }));
  assert.doesNotMatch(legacy, /milestone-goals/);
  // Boş durumda örnek şablon düğmesi.
  const empty = renderToStaticMarkup(
    createElement(GoalsView, { state: initialState(), day: { pages: null }, date: today(), onEditGoals() {}, onSaveMilestones: async () => true }),
  );
  assert.match(empty, /Örnek ekle: Aylık 1 fiziksel ürün/);
});

test('önizleme verisi: örnek çıktı hedefi şemadan geçer, geçen ayın kaydı geçmiş şeridinde görünür', () => {
  const state = demoState();
  assert.equal(stateSchema.safeParse(state).success, true);
  assert.equal(state.milestoneGoals.length, 1);
  const history = recentPeriodHistory(state.milestoneGoals[0], today());
  assert.equal(history.at(-2).state, 'met');
  assert.equal(history.at(-1).current, true);
});
