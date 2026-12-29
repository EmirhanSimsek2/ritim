import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DEFAULT_COURSES } from '../src/lib/academics.ts';
import { loadComponent } from './helpers/load-tsx.mjs';

const { default: MorningDigestSection } = loadComponent('../src/components/MorningDigestSection.tsx', import.meta.url);
const { default: NotificationStatusCard } = loadComponent('../src/components/NotificationStatusCard.tsx', import.meta.url);
const { default: MailSuggestionsCard } = loadComponent('../src/components/MailSuggestionsCard.tsx', import.meta.url);

const prefs = { digestEnabled: true, digestHour: 7, digestDays: 7, canvasEnabled: true };
const render = (props) =>
  renderToStaticMarkup(
    createElement(MorningDigestSection, { prefs, onChange() {}, canvasConfigured: true, jobs: {}, disabled: false, ...props }),
  );
const status = (props) =>
  renderToStaticMarkup(createElement(NotificationStatusCard, { jobs: {}, canvasConfigured: true, canvasEnabled: true, push: 'on', ...props }));

test('MorningDigestSection: controls, day options and the test button only with a subscription', () => {
  const html = render({ onTest() {} });
  assert.match(html, /data-testid="push-digest-toggle"/);
  assert.match(html, /<option value="3">3 gün<\/option><option value="7" selected="">7 gün<\/option><option value="14">14 gün<\/option>/);
  assert.match(html, /Özeti şimdi gönder/);
  assert.match(status({}), /Canvas henüz taranmadı\./);
  assert.doesNotMatch(render({}), /Özeti şimdi gönder/);
});

test('Canvas status lines (ok, failing, not configured) in the status card; last digest in the digest section', () => {
  const ok = status({ jobs: { canvas: { lastOkAt: Date.UTC(2026, 11, 12, 4, 30), lastErrorAt: null, lastError: null } } });
  assert.match(ok, /Canvas: son başarılı bağlantı 12 Ara 07:30/);
  const digest = render({ jobs: { digest: { lastOkAt: Date.UTC(2026, 11, 12, 4, 0), lastErrorAt: null, lastError: null } } });
  assert.match(digest, /Son sabah özeti: 12 Ara 07:00/);

  const failing = status({ jobs: { canvas: { lastOkAt: 1, lastErrorAt: Date.UTC(2026, 11, 12, 4, 30), lastError: 'Canvas 401: token geçersiz ya da süresi dolmuş.' } } });
  assert.match(failing, /role="alert">Canvas hatası \(12 Ara 07:30\): Canvas 401: token geçersiz/);

  assert.match(status({ canvasConfigured: false }), /Canvas bağlı değil/);
  const none = render({ canvasConfigured: false });
  assert.match(none, /disabled="" data-testid="push-canvas-toggle"/);
});

test('MorningDigestSection: hour and days are disabled while the digest is off', () => {
  const html = render({ prefs: { ...prefs, digestEnabled: false } });
  assert.match(html, /type="number" min="0" max="23" disabled="" value="7"/);
  assert.match(html, /<select disabled="">/);
});

test('MailSuggestionsCard: a Canvas suggestion shows a Canvas tag and an https Canvas link instead of Gmail', () => {
  const base = {
    kind: 'exam',
    urgency: 'high',
    courseId: 'la',
    title: 'Linear Algebra Quiz 3',
    summary: '17 Aralık, ilk saat.',
    startDate: '2026-12-17',
    endDate: null,
    sender: 'LINEAR ALGEBRA · Hoca',
    subject: 'Quiz 3',
    receivedAt: 1,
    status: 'pending',
    createdAt: 1,
    resolvedAt: null,
  };
  const html = renderToStaticMarkup(
    createElement(MailSuggestionsCard, {
      suggestions: [
        { ...base, id: 'c1', source: 'canvas', link: 'https://canvas.agu.edu.tr/courses/406/discussion_topics/5282' },
        { ...base, id: 'c2', source: 'canvas', link: 'javascript:alert(1)' },
      ],
      courses: DEFAULT_COURSES,
      mailAccount: 'me@example.com',
      onAddExam() {},
      onAddNote() {},
      onDismiss() {},
    }),
  );
  assert.match(html, /Mail ve Canvas önerileri/);
  assert.equal((html.match(/>Canvas<\/span>/g) ?? []).length, 2);
  assert.match(html, /href="https:\/\/canvas\.agu\.edu\.tr\/courses\/406\/discussion_topics\/5282"/);
  assert.equal((html.match(/Canvas&#x27;ta aç|Canvas'ta aç/g) ?? []).length, 1, 'only the https link is rendered');
  assert.doesNotMatch(html, /javascript:/);
  assert.doesNotMatch(html, /Gmail&#x27;de aç|Gmail'de aç/);
});
