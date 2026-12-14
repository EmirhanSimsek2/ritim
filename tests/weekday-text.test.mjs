import test from 'node:test';
import assert from 'node:assert/strict';
import { fixSuggestionWeekdays, fixWeekdayNames } from '../src/lib/weekday-text.ts';

const REF = '2026-12-14'; // Monday

test('fixWeekdayNames: 2026-12-14 Canvas Quiz-3 özeti — 18 Aralık 2026 Cuma, Cumartesi değil', () => {
  assert.equal(
    fixWeekdayNames("18 Aralık 2026 Cumartesi günü saat 15:00'da quiz-3 yapılacaktır.", REF),
    "18 Aralık 2026 Cuma günü saat 15:00'da quiz-3 yapılacaktır.",
  );
});

test('fixWeekdayNames: yıl yoksa referansa en yakın yıl; doğru gün adı ve tarihsiz gün adı aynen kalır', () => {
  assert.equal(fixWeekdayNames('18 Aralık Cumartesi', REF), '18 Aralık Cuma');
  // 5 Ocak (no year) near 2026-12-14 → 2027-01-05, a Tuesday.
  assert.equal(fixWeekdayNames('Ödev 5 Ocak Pazartesi 23:59', REF), 'Ödev 5 Ocak Salı 23:59');
  assert.equal(fixWeekdayNames('18 Aralık 2026 Cuma', REF), '18 Aralık 2026 Cuma');
  assert.equal(fixWeekdayNames('Cumartesi günü ek ders var.', REF), 'Cumartesi günü ek ders var.');
  assert.equal(fixWeekdayNames('18 Aralık 2026 saat 15:00', REF), '18 Aralık 2026 saat 15:00');
});

test('fixWeekdayNames: gün adı önde, sayısal tarih, virgül, ASCII ve büyük/küçük harf biçimi korunur', () => {
  assert.equal(fixWeekdayNames('Cumartesi, 18 Aralık 2026 saat 15:00', REF), 'Cuma, 18 Aralık 2026 saat 15:00');
  assert.equal(fixWeekdayNames('Sinav 18.12.2026 Persembe', REF), 'Sinav 18.12.2026 Cuma');
  assert.equal(fixWeekdayNames('Pazar 21/12/2026', REF), 'Pazartesi 21/12/2026');
  assert.equal(fixWeekdayNames('18 ARALIK 2026 CUMARTESİ', REF), '18 ARALIK 2026 CUMA');
  assert.equal(fixWeekdayNames('18 aralık 2026 cumartesi', REF), '18 aralık 2026 cuma');
  assert.equal(fixWeekdayNames('17 Aralık 2026, Çarşamba', REF), '17 Aralık 2026, Perşembe');
});

test('fixWeekdayNames: tarih değil sayı içeren metinlere ve geçersiz tarihlere dokunmaz', () => {
  for (const text of [
    '3 kişilik gruplar Cuma teslim eder.',
    '2 hafta sonra 18 Aralık',
    '31 Şubat 2027 Pazartesi',
    'Quiz-3 DTFT konularını kapsar.',
    '',
  ]) {
    assert.equal(fixWeekdayNames(text, REF), text);
  }
});

test('fixSuggestionWeekdays: başlık ve özet düzelir, değişiklik yoksa aynı nesne döner', () => {
  const s = { title: 'Quiz-3 18 Aralık Cumartesi', summary: '18 Aralık 2026 Cumartesi 15:00', startDate: '2026-12-18' };
  assert.deepEqual(fixSuggestionWeekdays(s, REF), { ...s, title: 'Quiz-3 18 Aralık Cuma', summary: '18 Aralık 2026 Cuma 15:00' });
  const ok = { title: 'Quiz-3', summary: '18 Aralık Cuma', startDate: '2026-12-18' };
  assert.equal(fixSuggestionWeekdays(ok, REF), ok);
});
