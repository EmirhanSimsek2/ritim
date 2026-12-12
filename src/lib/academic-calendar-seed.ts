import type { AcademicCalendar, CalendarEvent, CalendarKind } from './academic-calendar-schema.ts';

// AGÜ 2026–2027 undergraduate academic calendar (public data). Loaded lazily from the Courses tab.
// Unknown details stay open: make-up days have no "follows the schedule of" date yet, and the 28 October half day
// is assumed to start at 13:00 (flagged as unconfirmed).

export const AGU_2026_2027_SOURCE = 'AGÜ 2026–2027 lisans akademik takvimi';

type Row = [id: string, kind: CalendarKind, label: string, start: string, end?: string, extra?: Partial<CalendarEvent>];

const ROWS: Row[] = [
  // Fall
  ['fall-term', 'term', '2026-27 Güz yarıyılı', '2026-09-28', '2027-01-08'],
  ['republic-eve', 'holiday', 'Cumhuriyet Bayramı arifesi (öğleden sonra)', '2026-10-28', undefined, { fromTime: '13:00', unconfirmed: true }],
  ['republic', 'holiday', 'Cumhuriyet Bayramı', '2026-10-29'],
  ['makeup-oct31', 'makeup', 'Telafi günü (Cumhuriyet Bayramı)', '2026-10-31', undefined, { makeupFor: null }],
  ['makeup-nov1', 'makeup', 'Telafi günü (Cumhuriyet Bayramı)', '2026-11-01', undefined, { makeupFor: null }],
  ['ataturk', 'event', '10 Kasım Atatürk’ü anma', '2026-11-10'],
  ['fall-break', 'break', 'Güz ara tatili', '2026-11-16', '2026-11-20'],
  ['fall-withdraw', 'deadline', 'Dersten çekilme (güz)', '2026-12-01', '2026-12-03'],
  ['fall-festival', 'event', 'Aktif Öğrenme Festivali', '2026-12-03', '2026-12-04'],
  ['new-year', 'holiday', 'Yılbaşı', '2027-01-01'],
  ['makeup-jan2', 'makeup', 'Telafi günü (Yılbaşı)', '2027-01-02', undefined, { makeupFor: null }],
  ['fall-finals', 'exam', 'Güz final sınavları', '2027-01-11', '2027-01-20'],
  ['fall-grades', 'grades', 'Güz notlarının ilanı', '2027-01-24'],
  ['fall-resit-grades', 'grades', 'Tek ders / not yükseltme notları (son gün)', '2027-02-23'],
  // Spring
  ['spring-select-12', 'registration', 'Ders seçimi (1. ve 2. sınıflar)', '2027-02-09'],
  ['spring-select-all', 'registration', 'Ders seçimi (tüm sınıflar)', '2027-02-10'],
  ['spring-add-drop', 'registration', 'Ekle-bırak', '2027-02-12', '2027-02-13'],
  ['spring-term', 'term', '2026-27 Bahar yarıyılı', '2027-02-15', '2027-06-04'],
  ['spring-break-mar8', 'break', 'Bahar ara tatili', '2027-03-08'],
  ['ramadan', 'holiday', 'Ramazan Bayramı', '2027-03-09', '2027-03-11'],
  ['spring-break-mar12', 'break', 'Bahar ara tatili', '2027-03-12'],
  ['spring-festival', 'event', 'Aktif Öğrenme Festivali', '2027-03-30', '2027-03-31'],
  ['apr23', 'holiday', '23 Nisan Ulusal Egemenlik ve Çocuk Bayramı', '2027-04-23'],
  ['makeup-apr24', 'makeup', 'Telafi günü (23 Nisan)', '2027-04-24', undefined, { makeupFor: null }],
  ['spring-withdraw', 'deadline', 'Dersten çekilme (bahar)', '2027-04-27', '2027-04-28'],
  ['may1', 'holiday', '1 Mayıs Emek ve Dayanışma Günü', '2027-05-01'],
  ['sacrifice', 'holiday', 'Kurban Bayramı', '2027-05-15', '2027-05-19'],
  ['may19', 'holiday', '19 Mayıs Atatürk’ü Anma, Gençlik ve Spor Bayramı', '2027-05-19'],
  ['spring-break-may', 'break', 'Bahar ara tatili', '2027-05-20', '2027-05-21'],
  ['spring-finals', 'exam', 'Bahar final sınavları', '2027-06-07', '2027-06-16'],
  ['spring-grades', 'grades', 'Bahar notlarının ilanı', '2027-06-20'],
  // Summer school
  ['summer-register', 'registration', 'Yaz okulu ödeme ve kayıt', '2027-06-28', '2027-06-29'],
  ['summer-term', 'term', '2026-27 Yaz okulu', '2027-07-01', '2027-08-11'],
  ['jul15', 'holiday', '15 Temmuz Demokrasi ve Millî Birlik Günü', '2027-07-15'],
  ['makeup-jul17', 'makeup', 'Telafi günü (15 Temmuz)', '2027-07-17', undefined, { makeupFor: null }],
  ['summer-finals', 'exam', 'Yaz okulu final sınavları', '2027-08-12', '2027-08-14'],
  ['summer-grades', 'grades', 'Yaz okulu notlarının ilanı', '2027-08-18'],
];

export function aguCalendar2026(): AcademicCalendar {
  return {
    source: AGU_2026_2027_SOURCE,
    events: ROWS.map(([id, kind, label, start, end, extra]) => ({
      id: `agu2627-${id}`,
      kind,
      label,
      start,
      end: end ?? start,
      ...extra,
    })),
  };
}
