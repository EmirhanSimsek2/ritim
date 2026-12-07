import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { blankDay, initialState, shiftDate } from '../src/lib/model.ts';
import { dueLearnings, REVIEW_INTERVALS } from '../src/lib/learnings.ts';
import { sleepFocusInsight } from '../src/lib/insights.ts';
import { createMemoryInventoryClient } from '../src/lib/inventory-api.ts';
import { demoInventory, demoProjects, demoState } from '../src/lib/demo.ts';
import { loadComponent } from './helpers/load-tsx.mjs';

const TODAY = '2026-12-06';

function withLearnings(dates) {
  const state = initialState();
  for (const [date, text] of dates) {
    state.days[date] = { ...blankDay(), learnings: [{ id: `l-${date}`, text }] };
  }
  return state;
}

test('aralıklı tekrar: 1, 3, 7 ve 30 gün önceki öğrenmeler gelir; diğer günler ve gelecek gün gelmez', () => {
  assert.deepEqual([...REVIEW_INTERVALS], [1, 3, 7, 30]);
  const state = withLearnings([
    [shiftDate(TODAY, -1), 'dün'],
    [shiftDate(TODAY, -2), 'iki gün'],
    [shiftDate(TODAY, -3), 'üç gün'],
    [shiftDate(TODAY, -7), 'bir hafta'],
    [shiftDate(TODAY, -30), 'bir ay'],
    [TODAY, 'bugün'],
  ]);
  const due = dueLearnings(state, TODAY, TODAY);
  assert.deepEqual(due.map((d) => d.daysAgo), [1, 3, 7, 30]);
  assert.deepEqual(due.map((d) => d.items[0].text), ['dün', 'üç gün', 'bir hafta', 'bir ay']);
  assert.deepEqual(dueLearnings(state, shiftDate(TODAY, 1), TODAY), [], 'gelecek gün için tekrar yok');
  assert.deepEqual(dueLearnings(initialState(), TODAY, TODAY), []);
});

function studyState(days) {
  // days: [tarih, uyku saati (yatış 23:00'ten), odak puanları]
  const state = initialState();
  for (const [date, hours, scores] of days) {
    const wakeHour = (23 + hours) % 24;
    state.days[date] = {
      ...blankDay(),
      bedtime: '23:00',
      wake: `${String(wakeHour).padStart(2, '0')}:00`,
      sleepDate: shiftDate(date, -1),
    };
    scores.forEach((focus, i) =>
      state.entries.push({
        id: `${date}-${i}`, date, kind: 'study', subject: 'de', seconds: 1800, topic: '', method: '',
        focus, learning: '', result: '', attempted: null, correct: null, obstacle: '',
      }),
    );
  }
  return state;
}

test('uyku–odak: iki grupta en az 3 gün varsa gün ortalamalarıyla karşılaştırır; yoksa null', () => {
  const d = (n) => shiftDate(TODAY, -n);
  const state = studyState([
    [d(1), 8, [5, 4]],
    [d(2), 8, [4]],
    [d(3), 7, [5]],
    [d(4), 5, [2]],
    [d(5), 6, [3, 3]],
    [d(6), 5, [2]],
    [d(40), 5, [1]], // pencere dışında
  ]);
  const insight = sleepFocusInsight(state, TODAY);
  assert.ok(insight);
  assert.equal(insight.rested.days, 3);
  assert.equal(insight.short.days, 3);
  assert.equal(insight.rested.focus.toFixed(2), ((4.5 + 4 + 5) / 3).toFixed(2));
  assert.equal(insight.short.focus.toFixed(2), ((2 + 3 + 2) / 3).toFixed(2));

  const few = studyState([[d(1), 8, [5]], [d(2), 8, [4]], [d(3), 8, [5]], [d(4), 5, [2]]]);
  assert.equal(sleepFocusInsight(few, TODAY), null, 'kısa uykulu gün sayısı yetersiz');
});

test('LearningReviewCard ve SleepFocusCard veri varken görünür, yokken hiçbir şey render etmez', () => {
  const { default: LearningReviewCard } = loadComponent('../src/components/LearningReviewCard.tsx', import.meta.url);
  const { default: SleepFocusCard } = loadComponent('../src/components/SleepFocusCard.tsx', import.meta.url);
  const yesterday = shiftDate(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date()), -1);
  const today = shiftDate(yesterday, 1);
  const review = renderToStaticMarkup(
    createElement(LearningReviewCard, { state: withLearnings([[yesterday, 'Laplace kuralı']]), date: today }),
  );
  assert.match(review, /data-testid="learning-review-card"/);
  assert.match(review, /Tekrar zamanı/);
  assert.match(review, /Dün öğrendiklerin/);
  assert.match(review, /Laplace kuralı/);
  assert.equal(renderToStaticMarkup(createElement(LearningReviewCard, { state: initialState(), date: today })), '');

  const d = (n) => shiftDate(TODAY, -n);
  const state = studyState([[d(1), 8, [5]], [d(2), 8, [5]], [d(3), 8, [4]], [d(4), 5, [2]], [d(5), 5, [2]], [d(6), 5, [3]]]);
  const card = renderToStaticMarkup(createElement(SleepFocusCard, { state, endDate: TODAY }));
  assert.match(card, /data-testid="sleep-focus-card"/);
  assert.match(card, /7\+ saat uyuduğun günlerde odak ortalaman 4,7\/5, daha az uyuduğun günlerde 2,3\/5/);
  assert.equal(renderToStaticMarkup(createElement(SleepFocusCard, { state: initialState(), endDate: TODAY })), '');

  // Kullanıcının uyku hedefi (7,5 saat) varsa sabit 7 yerine hedef eşik olarak kullanılır.
  const withSleepGoal = {
    ...state,
    goals: { ...state.goals, from: '2026-11-02', sleepHours: 7.5 },
  };
  const goalInsight = sleepFocusInsight(withSleepGoal, TODAY);
  assert.equal(goalInsight?.threshold, 7.5);
  const goalCard = renderToStaticMarkup(createElement(SleepFocusCard, { state: withSleepGoal, endDate: TODAY }));
  assert.match(goalCard, /7,5\+ saat uyuduğun günlerde/);
});

test('LowStockCard: azalan parçaları en çok eksik olan önce listeler; azalan yoksa render etmez', () => {
  const { default: LowStockCard } = loadComponent('../src/components/LowStockCard.tsx', import.meta.url);
  const items = demoInventory(1_700_000_000_000);
  const html = renderToStaticMarkup(
    createElement(LowStockCard, { client: createMemoryInventoryClient(() => items), initialItems: items, onOpenInventory: () => {} }),
  );
  assert.match(html, /data-testid="low-stock-card"/);
  assert.match(html, /L298N motor sürücü/);
  assert.match(html, /1 \/ en az 2/);
  const none = items.map(({ minQuantity, ...rest }) => rest);
  assert.equal(
    renderToStaticMarkup(
      createElement(LowStockCard, { client: createMemoryInventoryClient(() => none), initialItems: none, onOpenInventory: () => {} }),
    ),
    '',
  );
});

test('ProjectsView: proje alanı seçicisi ve bağlıysa "notlarını aç"; alan yoksa seçici gizli', () => {
  const { default: ProjectsView } = loadComponent('../src/projects/ProjectsView.tsx', import.meta.url);
  const NOW = 1_700_000_000_000;
  const spaces = demoState().projectSpaces;
  assert.ok(spaces.length > 0, 'önizlemede proje alanı olmalı');
  const projects = demoProjects(NOW).map((p) => (p.id === 'demo-project-sera' ? { ...p, spaceId: spaces[0].id } : p));
  const props = {
    projects,
    inventoryClient: createMemoryInventoryClient(() => []),
    initialInventory: [],
    initialSelectedId: 'demo-project-sera',
    onSaveProjects: async () => true,
  };
  const html = renderToStaticMarkup(createElement(ProjectsView, { ...props, projectSpaces: spaces, onOpenNotes: () => {} }));
  assert.match(html, /data-testid="project-space-select"/);
  assert.match(html, new RegExp(`<option value="${spaces[0].id}" selected="">`));
  assert.match(html, /data-testid="project-open-notes"/);
  const noSpaces = renderToStaticMarkup(createElement(ProjectsView, props));
  assert.doesNotMatch(noSpaces, /project-space-select/);
});
