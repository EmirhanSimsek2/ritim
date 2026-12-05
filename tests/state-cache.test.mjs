import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import * as localDb from '../src/lib/local-db.ts';
import { demoState } from '../src/lib/demo.ts';
import { blankDay, today } from '../src/lib/model.ts';
import {
  STATE_CACHE_KEY,
  clearStateCache,
  formatOfflineBannerTitle,
  formatSyncTime,
  isReadOnlyOfflineTab,
  readStateCache,
  writeStateCache,
} from '../src/lib/state-cache.ts';
import { loadComponent } from './helpers/load-tsx.mjs';

const { default: OfflineBanner } = loadComponent('../src/components/OfflineBanner.tsx', import.meta.url);
const { default: CoursesView } = loadComponent('../src/components/CoursesView.tsx', import.meta.url);
const { default: GoalsView } = loadComponent('../src/components/GoalsView.tsx', import.meta.url);
const { default: FocusView } = loadComponent('../src/components/FocusView.tsx', import.meta.url);
const { default: LearningsCard } = loadComponent('../src/components/LearningsCard.tsx', import.meta.url);
const { default: SettingsView } = loadComponent('../src/components/SettingsView.tsx', import.meta.url);
const { default: Timeline } = loadComponent('../src/Timeline.tsx', import.meta.url);
const { default: Habits } = loadComponent('../src/Habits.tsx', import.meta.url);

const noop = () => {};
const asyncNoop = async () => false;

beforeEach(() => {
  localDb.resetLocalDbForTests();
  globalThis.indexedDB = new IDBFactory();
});

test('writeStateCache / readStateCache / clearStateCache: durumu saklar, doğrular ve diğer state-cache anahtarlarına dokunmaz', async () => {
  const state = demoState();
  await localDb.localPut('state-cache', { key: 'notes-cursor', since: 123, afterId: 'n-1' });
  await localDb.localPut('state-cache', { key: 'inventory-synced', syncedAt: 456 });

  assert.equal(await readStateCache(), null);
  assert.equal(await writeStateCache(state, 12, 1_764_934_500_000), true);

  const cached = await readStateCache();
  assert.ok(cached);
  assert.equal(cached.revision, 12);
  assert.equal(cached.syncedAt, 1_764_934_500_000);
  assert.equal(cached.data.entries.length, state.entries.length);

  // Geçersiz revizyon veya zaman damgası yazılmaz.
  assert.equal(await writeStateCache(state, -1, 1_764_934_500_000), false);
  assert.equal(await writeStateCache(state, 1.5, 1_764_934_500_000), false);
  assert.equal(await writeStateCache(state, 12, 0), false);

  await clearStateCache();
  assert.equal(await readStateCache(), null);
  // Diğer depoların anahtarları korunur.
  assert.deepEqual(await localDb.localGet('state-cache', 'notes-cursor'), {
    key: 'notes-cursor',
    since: 123,
    afterId: 'n-1',
  });
  assert.deepEqual(await localDb.localGet('state-cache', 'inventory-synced'), {
    key: 'inventory-synced',
    syncedAt: 456,
  });
});

test('readStateCache: bozuk şemalı veya eksik alanlı kayıtları reddedip null döner', async () => {
  await localDb.localPut('state-cache', {
    key: STATE_CACHE_KEY,
    data: { entries: 'bozuk' },
    revision: 3,
    syncedAt: 1_764_934_500_000,
  });
  assert.equal(await readStateCache(), null);

  await localDb.localPut('state-cache', {
    key: STATE_CACHE_KEY,
    data: demoState(),
    revision: -2,
    syncedAt: 1_764_934_500_000,
  });
  assert.equal(await readStateCache(), null);
});

test('writeStateCache / readStateCache: IndexedDB yokken bellek yedeğiyle çökmeden çalışır', async () => {
  const saved = globalThis.indexedDB;
  globalThis.indexedDB = undefined;
  try {
    const state = demoState();
    assert.equal(await writeStateCache(state, 5, 1_764_934_500_000), true);
    const cached = await readStateCache();
    assert.ok(cached);
    assert.equal(cached.revision, 5);
  } finally {
    globalThis.indexedDB = saved;
  }
});

test('isReadOnlyOfflineTab: mevcut sekmeler salt-okunur, Notlar ve Envanter çevrimdışı düzenlenebilir', () => {
  for (const tab of ['today', 'planner', 'focus', 'habits', 'review', 'courses', 'goals', 'settings']) {
    assert.equal(isReadOnlyOfflineTab(tab), true, `${tab} salt-okunur olmalı`);
  }
  assert.equal(isReadOnlyOfflineTab('notes'), false);
  assert.equal(isReadOnlyOfflineTab('inventory'), false);
});

test('formatSyncTime ve formatOfflineBannerTitle: İstanbul saat diliminde saat/tarih biçimlendirir', () => {
  // 2026-12-05T11:35:00Z = İstanbul'da (UTC+3) 5 Ara 14:35
  const sameDay = Date.UTC(2026, 11, 5, 11, 35, 0);
  const now = Date.UTC(2026, 11, 5, 13, 0, 0);
  assert.equal(formatSyncTime(sameDay, now), '14:35');
  assert.equal(formatOfflineBannerTitle(sameDay, now), 'Çevrimdışı — son senkron: 14:35');

  const prevDay = Date.UTC(2026, 11, 4, 11, 35, 0);
  const prevFormatted = formatSyncTime(prevDay, now);
  assert.match(prevFormatted, /4/);
  assert.match(prevFormatted, /14:35/);
  assert.match(formatOfflineBannerTitle(prevDay, now), /^Çevrimdışı — son senkron: /);

  assert.equal(formatSyncTime(null, now), '');
  assert.equal(formatOfflineBannerTitle(null, now), 'Çevrimdışı — salt okunur görünüm');
});

test('OfflineBanner: başlık, açıklama ve yeniden dene durumunu render eder', () => {
  const syncedAt = Date.now();
  const html = renderToStaticMarkup(
    createElement(OfflineBanner, { syncedAt, checking: false, onRetry: noop }),
  );
  assert.match(html, /data-testid="offline-banner"/);
  assert.match(html, /role="status"/);
  assert.match(html, /Çevrimdışı — son senkron:/);
  assert.match(html, /Mevcut sekmeler yalnızca okunur/);
  assert.match(html, /Yeniden dene/);

  const checkingHtml = renderToStaticMarkup(
    createElement(OfflineBanner, { syncedAt: null, checking: true, onRetry: noop }),
  );
  assert.match(checkingHtml, /Çevrimdışı — salt okunur görünüm/);
  assert.match(checkingHtml, /Kontrol ediliyor…/);
  assert.match(checkingHtml, /disabled=""/);
});

test('CoursesView, GoalsView, FocusView ve LearningsCard: readOnly=true iken düzenleme kontrolleri devre dışı', () => {
  const state = demoState();
  const currentDate = today();

  const coursesHtml = renderToStaticMarkup(
    createElement(CoursesView, {
      state,
      exams: state.exams,
      examCard: () => null,
      readOnly: true,
      onAddExam: noop,
      onStudyCourse: noop,
    }),
  );
  assert.match(coursesHtml, /<button class="button secondary" disabled="">[^<]*<svg[^>]*>[\s\S]*?<\/svg>Tarih ekle<\/button>/);

  const goalsHtml = renderToStaticMarkup(
    createElement(GoalsView, {
      state,
      day: state.days[currentDate] ?? blankDay(),
      date: currentDate,
      readOnly: true,
      onEditGoals: noop,
    }),
  );
  assert.match(goalsHtml, /<button class="button primary" disabled="">/);

  const focusIdleHtml = renderToStaticMarkup(
    createElement(FocusView, {
      state,
      timer: null,
      elapsedMs: 0,
      timerReady: false,
      timerMode: 'free',
      timerKind: 'study',
      timerSubject: 'de',
      saving: false,
      readOnly: true,
      setTimerMode: noop,
      setTimerKind: noop,
      setTimerSubject: noop,
      toggleTimer: asyncNoop,
      finishTimer: asyncNoop,
      startTimer: asyncNoop,
      onManualEntry: noop,
      onCancel: asyncNoop,
    }),
  );
  assert.match(focusIdleHtml, /class="button primary start-button" disabled=""/);
  assert.match(focusIdleHtml, /class="card manual-card" disabled=""/);

  const focusRunningHtml = renderToStaticMarkup(
    createElement(FocusView, {
      state,
      timer: {
        id: 't-1',
        kind: 'study',
        subject: 'de',
        topic: 'Test',
        method: '',
        mode: 'free',
        accumulated: 60_000,
        runningSince: Date.now(),
        date: currentDate,
      },
      elapsedMs: 60_000,
      timerReady: false,
      timerMode: 'free',
      timerKind: 'study',
      timerSubject: 'de',
      saving: false,
      readOnly: true,
      setTimerMode: noop,
      setTimerKind: noop,
      setTimerSubject: noop,
      toggleTimer: asyncNoop,
      finishTimer: asyncNoop,
      startTimer: asyncNoop,
      onManualEntry: noop,
      onCancel: asyncNoop,
    }),
  );
  assert.match(focusRunningHtml, /class="button secondary" disabled="">(?:(?!<\/button>)[\s\S])*?Duraklat<\/button>/);
  assert.match(focusRunningHtml, /class="button primary" disabled="">(?:(?!<\/button>)[\s\S])*?Bitir &amp; kaydet<\/button>/);
  assert.match(focusRunningHtml, /class="text-button danger" disabled="">Sayacı iptal et<\/button>/);

  const learningsHtml = renderToStaticMarkup(
    createElement(LearningsCard, {
      items: [{ id: 'l-1', text: 'Fourier dönüşümü' }],
      activities: state.activities,
      isFutureDay: false,
      saving: false,
      readOnly: true,
      onChange: asyncNoop,
    }),
  );
  assert.match(learningsHtml, /aria-label="Öğrenme maddesini düzenle: Fourier dönüşümü" disabled=""/);
  assert.match(learningsHtml, /aria-label="Öğrenme maddesini sil: Fourier dönüşümü" disabled=""/);
});

test('SettingsView, Timeline ve Habits: readOnly=true iken düzenleme devre dışı, gezinme etkin kalır', () => {
  const state = demoState(true);
  const currentDate = today();

  const settingsHtml = renderToStaticMarkup(
    createElement(SettingsView, {
      state,
      revision: 4,
      demo: false,
      saving: false,
      readOnly: true,
      lastSyncedAt: Date.now(),
      syncError: '',
      syncLabel: 'Çevrimdışı',
      exportData: noop,
      logout: noop,
      onEditActivities: noop,
      reload: asyncNoop,
    }),
  );
  assert.match(settingsHtml, /<button class="button secondary" disabled="">(?:(?!<\/button>)[\s\S])*?Kategorileri düzenle<\/button>/);
  assert.match(settingsHtml, /<button class="button secondary" disabled="">(?:(?!<\/button>)[\s\S])*?Verilerimi indir<\/button>/);
  assert.match(settingsHtml, /<button class="text-button" disabled="">(?:(?!<\/button>)[\s\S])*?Yedekten geri yükle<\/button>/);
  assert.match(settingsHtml, /<button class="text-button" disabled="">Çıkış yap/);
  assert.match(settingsHtml, /Son senkron:/);
  assert.match(settingsHtml, /<button class="button secondary">(?:(?!<\/button>)[\s\S])*?Eşitlemeyi kontrol et<\/button>/);

  const timelineHtml = renderToStaticMarkup(
    createElement(Timeline, {
      state,
      date: currentDate,
      onDate: noop,
      save: asyncNoop,
      saving: false,
      readOnly: true,
      onEditing: noop,
      error: '',
      onStart: asyncNoop,
    }),
  );
  assert.match(timelineHtml, /<button class="icon-button" aria-label="Önceki gün">/);
  assert.match(timelineHtml, /<button class="button primary" disabled="">(?:(?!<\/button>)[\s\S])*?İş ekle<\/button>/);

  // Haftalık değerlendirme düğmesi yalnızca en az bir alışkanlık varken çizilir (boşken karşılama ekranı görünür).
  const habitsState = {
    ...state,
    habits: [{
      id: 'reading', name: 'Kitap okumak', kind: 'build', area: 'Okuma', why: '', identity: '', cue: 'Kahveden sonra',
      place: '', smallStep: 'Bir paragraf okumak', environment: '', reward: '',
      schedules: [{ from: '2026-11-02', days: [1, 3, 5] }], pauses: [],
    }],
  };
  const habitsHtml = renderToStaticMarkup(
    createElement(Habits, {
      state: habitsState,
      date: currentDate,
      onDate: noop,
      save: asyncNoop,
      saving: false,
      readOnly: true,
      error: '',
      onEditing: noop,
    }),
  );
  assert.match(habitsHtml, /<button class="icon-button" aria-label="Önceki gün">/);
  assert.match(habitsHtml, /<button class="button primary" disabled="">(?:(?!<\/button>)[\s\S])*?Alışkanlık ekle<\/button>/);
  assert.match(
    habitsHtml,
    /<button class="text-button" disabled="">(?:(?!<\/button>)[\s\S])*?(?:Haftamı değerlendir|Hafta notumu düzenle)<\/button>/,
  );
});

test('Sözleşme: PUT /api/state + 409 akışı korunur, offline-banner.css yalnızca palet değişkenleri kullanır', () => {
  const tracker = readFileSync(new URL('../src/Tracker.tsx', import.meta.url), 'utf8');
  assert.match(tracker, /fetchJson<\{ revision: number \}>\('\/api\/state'/);
  assert.match(tracker, /method:\s*'PUT'/);
  assert.match(tracker, /if \(r\.status === 409\)/);
  assert.match(tracker, /isOffline && isReadOnlyOfflineTab\(tab\)/);

  const css = readFileSync(new URL('../src/offline-banner.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/, 'offline-banner.css içinde sabit hex renk olmamalı');
  assert.doesNotMatch(css, /\b(?:rgb|hsl)a?\(/, 'offline-banner.css içinde sabit renk işlevi olmamalı');
  for (const token of ['--paper', '--ink', '--muted', '--green', '--light', '--accent-line']) {
    assert.ok(css.includes(token), `offline-banner.css içinde ${token} kullanılmalı`);
  }

  const printCss = readFileSync(new URL('../src/print.css', import.meta.url), 'utf8');
  assert.match(printCss, /\.offline-banner\b/);
});
