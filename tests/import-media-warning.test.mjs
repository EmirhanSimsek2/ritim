import test from 'node:test';
import assert from 'node:assert/strict';
import { loadComponent } from './helpers/load-tsx.mjs';
import { translate } from '../src/i18n/index.ts';

const { importConfirmText } = loadComponent('../src/ImportControl.tsx', import.meta.url);
const begin = (extra = {}) => ({
  revision: 0, config: {}, entries: 2, days: 1, habitDays: 0, notes: 0, inventory: 0, inventoryPresent: false, ...extra,
});
const incoming = { days: { '2026-12-01': { blocks: [{}, {}] } }, habits: [] };

for (const locale of ['tr', 'en']) {
  const t = (key, params) => translate(locale, key, params);

  test(`Geri yükleme onayı (${locale}): notlu yedekte medya silme uyarısı en başta`, () => {
    const text = importConfirmText(t, begin({ notes: 3 }), incoming);
    const warning = t('import.confirmMediaWarning');
    assert.ok(text.startsWith(warning + '\n\n'), text);
    assert.match(warning, /npm run backup:media/);
    assert.ok(text.includes(t('import.confirmNotes', { count: 3 })));
    assert.ok(text.endsWith(t('import.confirmTail')));
  });

  test(`Geri yükleme onayı (${locale}): notsuz eski yedekte (notlara dokunulmaz) medya uyarısı yok`, () => {
    const text = importConfirmText(t, begin(), incoming);
    assert.ok(!text.includes(t('import.confirmMediaWarning')));
    assert.ok(text.includes('2')); // blok sayısı hâlâ hesaplanır
  });
}

test('Ayarlar yedek notu medya yedeği komutunu gösterir', () => {
  for (const locale of ['tr', 'en'])
    assert.match(translate(locale, 'settings.exportMediaWarning'), /npm run backup:media/);
});
