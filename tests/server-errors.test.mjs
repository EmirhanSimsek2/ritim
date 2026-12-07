import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import en from '../src/i18n/en.ts';
import tr from '../src/i18n/tr.ts';
import { serverErrorMessage, errorKeyFor } from '../src/lib/server-error.ts';
import { fetchJson } from '../src/lib/api.ts';
import { importRequest } from '../worker/import.ts';
import { blankDay, initialState } from '../src/lib/model.ts';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';

// Worker kaynaklarında geçen her makine kodu (code: 'x' / fail(…, 'x', …) / json(…, 'x', …)) çevrilmiş olmalı.
function workerCodes() {
  const codes = new Set();
  for (const file of ['index', 'import', 'notes', 'media', 'inventory', 'devices', 'link-page', 'mail-ingest']) {
    const src = readFileSync(new URL(`../worker/${file}.ts`, import.meta.url), 'utf8');
    for (const m of src.matchAll(/\bcode:\s*'([a-z0-9_]+)'/g)) codes.add(m[1]);
    for (const m of src.matchAll(/\b(?:fail|json)\(\s*\d+,\s*'([a-z0-9_]+)'/g)) codes.add(m[1]);
  }
  return codes;
}

test('Worker hata kodlarının tamamı tr ve en sözlüğünde var', () => {
  const codes = workerCodes();
  for (const required of ['revision_conflict', 'session_expired', 'too_large', 'future_date', 'media_unavailable', 'r2_budget', 'import_changed'])
    assert.ok(codes.has(required), `${required} Worker'da yok`);
  for (const code of codes) {
    assert.ok(`err.${code}` in tr, `tr: err.${code} eksik`);
    assert.ok(`err.${code}` in en, `en: err.${code} eksik`);
  }
});

test('serverErrorMessage: tr sunucu metnini korur, en koddan çevirir, bilinmeyen kod genel çeviriye düşer', () => {
  assert.equal(serverErrorMessage('too_large', 'İstek çok büyük.', 'tr'), 'İstek çok büyük.');
  assert.equal(serverErrorMessage('too_large', 'İstek çok büyük.', 'en'), en['err.too_large']);
  assert.equal(errorKeyFor('r2_budget'), 'err.r2_budget');
  assert.equal(serverErrorMessage('r2_budget', 'R2 kotası doldu.', 'en'), en['err.r2_budget']);
  assert.equal(serverErrorMessage('nope', 'Bir şey', 'en'), en['err.generic']);
  assert.equal(serverErrorMessage(undefined, 'Bir şey', 'en'), en['err.generic']);
  assert.equal(errorKeyFor('generic'), null);
  assert.equal(errorKeyFor('../x'), null);
});

test('fetchJson: en iken kod çevrilir, tr iken sunucu metni aynen gelir; code korunur', async () => {
  const realFetch = globalThis.fetch;
  const realStorage = globalThis.localStorage;
  const respond = (body, status) => async () => Response.json(body, { status });
  try {
    globalThis.fetch = respond({ error: 'Oturumun sona erdi.', code: 'session_expired' }, 401);
    globalThis.localStorage = { getItem: () => 'en' };
    let r = await fetchJson('/api/x', {}, 'Failed.');
    assert.equal(r.data.error, en['err.session_expired']);
    assert.equal(r.data.code, 'session_expired');

    globalThis.fetch = respond({ error: 'Türkçe metin' }, 400);
    r = await fetchJson('/api/x', {}, 'Failed.');
    assert.equal(r.data.error, 'Failed.');

    globalThis.localStorage = { getItem: () => null };
    globalThis.fetch = respond({ error: 'Oturumun sona erdi.', code: 'session_expired' }, 401);
    r = await fetchJson('/api/x', {}, 'Başarısız.');
    assert.equal(r.data.error, 'Oturumun sona erdi.');
  } finally {
    globalThis.fetch = realFetch;
    if (realStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = realStorage;
  }
});

test('import commit: staged günlük doğrulaması boyut, bozuk şema ve uyku için ayrı hata kodu döner', async () => {
  const db = sqliteD1();
  try {
    const { entries: _e, days: _d, habitDays: _h, ...config } = initialState();
    async function stageAndCommit(payload) {
      const begun = await importRequest('/api/import/begin', { revision: 0, config, entries: 0, days: 1 }, db.DB);
      assert.equal(begun.status, 200);
      db.sqlite.prepare('INSERT INTO import_days(job,day,payload) VALUES(?,?,?)').run(begun.id, '2026-11-16', payload);
      return importRequest(`/api/import/${begun.id}/commit`, {}, db.DB);
    }

    const oversized = await stageAndCommit(JSON.stringify({ ...blankDay(), notes: 'x'.repeat(250001) }));
    assert.equal(oversized.status, 400);
    assert.equal(oversized.code, 'too_large');

    const badJson = await stageAndCommit('{bozuk json');
    assert.equal(badJson.status, 400);
    assert.equal(badJson.code, 'invalid_backup');

    const badSchema = await stageAndCommit(JSON.stringify({ pages: 'not-a-number' }));
    assert.equal(badSchema.status, 400);
    assert.equal(badSchema.code, 'invalid_backup');

    const badSleep = await stageAndCommit(
      JSON.stringify({ ...blankDay(), bedtime: '02:30', wake: '08:00', sleepDate: '2026-11-15' }),
    );
    assert.equal(badSleep.status, 400);
    assert.equal(badSleep.code, 'sleep_invalid');
  } finally {
    db.close();
  }
});
