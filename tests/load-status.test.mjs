import test from 'node:test';
import assert from 'node:assert/strict';
import { isTransientFailure, keepShownDataSilently, syncStatusKey } from '../src/lib/load-status.ts';

test('geçici hata: çevrimdışı, ağ hatası, 408, 429 ve 5xx önbelleğe düşer; 4xx düşmez', () => {
  assert.equal(isTransientFailure({ online: false, httpStatus: 400 }), true);
  assert.equal(isTransientFailure({ online: true, httpStatus: undefined }), true);
  for (const status of [408, 429, 500, 502, 503]) {
    assert.equal(isTransientFailure({ online: true, httpStatus: status }), true, String(status));
  }
  for (const status of [400, 401, 403, 404, 409]) {
    assert.equal(isTransientFailure({ online: true, httpStatus: status }), false, String(status));
  }
});

test('ekranda veri varken yalnızca bağlantı tamamen yoksa sessiz kalınır; sunucu hatası gösterilir', () => {
  assert.equal(keepShownDataSilently({ online: false, httpStatus: undefined }), true);
  assert.equal(keepShownDataSilently({ online: true, httpStatus: undefined }), true);
  assert.equal(keepShownDataSilently({ online: true, httpStatus: 503 }), false);
});

test('eşitleme etiketi: önizleme > önbellek (çevrimdışı / sunucu) > kaydediliyor > hata > güncel', () => {
  const base = { demo: false, isOffline: false, browserOnline: true, saving: false, syncError: '' };
  assert.equal(syncStatusKey({ ...base, demo: true, isOffline: true }), 'sync.demo');
  assert.equal(syncStatusKey({ ...base, isOffline: true, browserOnline: false }), 'sync.offline');
  assert.equal(syncStatusKey({ ...base, isOffline: true, browserOnline: true }), 'sync.serverUnreachable');
  assert.equal(syncStatusKey({ ...base, saving: true, syncError: 'x' }), 'sync.saving');
  assert.equal(syncStatusKey({ ...base, syncError: 'x' }), 'sync.error');
  assert.equal(syncStatusKey(base), 'sync.ok');
});
