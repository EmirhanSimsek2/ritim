import { demoExams } from './demo-exams.ts';
import {
  blankDay,
  initialState,
  shiftDate,
  today,
  weekStart,
  type ProjectSpace,
  type TrackerState,
} from './model.ts';
import { DEFAULT_TERM } from './academics.ts';
import { scheduleGoals } from './goals.ts';
import { movePlanBlock } from './plan-actions.ts';
import { noteText, type Note } from './notes.ts';
import type { InventoryItem } from './inventory.ts';
import type { Project } from './projects.ts';
import { exampleMilestoneGoal, type MilestoneGoal } from './milestone-goals.ts';

// Sample content for the /onizleme preview. Turkish is the default (tests rely on it); English is used when the UI
// language is English so the preview and README screenshots read in one language. Canonical values that the UI
// translates itself (activity subjects such as 'Dinlenme', inventory categories) stay Turkish on purpose.
export type DemoLocale = 'tr' | 'en';

const picker = (locale: DemoLocale) => (tr: string, en: string) => (locale === 'en' ? en : tr);

export const DEMO_PROJECT_SPACE_ID = 'demo-space-sera';

export function demoProjectSpaces(locale: DemoLocale = 'tr'): ProjectSpace[] {
  const L = picker(locale);
  return [
    {
      id: DEMO_PROJECT_SPACE_ID,
      name: L('Akıllı Sera', 'Smart Greenhouse'),
      code: L('SERA', 'GRN'),
      color: '#3c8c6c',
      archived: false,
    },
  ];
}

export function demoState(planner = false, goals = false, locale: DemoLocale = 'tr'): TrackerState {
  const L = picker(locale);
  let state = { ...initialState(), exams: demoExams() };
  // The default term is named in Turkish ("2026 Güz"); give the English preview an explicit copy of it.
  if (locale === 'en') state.terms = [{ ...DEFAULT_TERM, name: DEFAULT_TERM.name.replace('Güz', 'Fall') }];
  state.projectSpaces = demoProjectSpaces(locale);
  state.projects = demoProjects(Date.now(), locale);
  state.milestoneGoals = demoMilestoneGoals(Date.now(), locale);
  state.syllabi = {
    courses: [
      {
        courseId: 'ss',
        weeks: [
          {
            week: 1,
            planned: L(
              'Sürekli ve ayrık zamanlı sinyaller, temel dönüşümler',
              'Continuous- and discrete-time signals, basic transformations',
            ),
            status: 'asPlanned',
            actual: '',
            note: '',
          },
          {
            week: 2,
            planned: L(
              'Doğrusal zamanla değişmeyen (LTI) sistemler ve konvolüsyon',
              'Linear time-invariant (LTI) systems and convolution',
            ),
            status: 'different',
            actual: L(
              'Sinyal özellikleri uzadı; LTI girişi yapıldı, konvolüsyon 3. haftaya kaldı.',
              'Signal properties ran long; LTI was introduced, convolution moved to week 3.',
            ),
            note: L('Hoca ek örnek çözdü.', 'The lecturer solved extra examples.'),
          },
          {
            week: 3,
            planned: L('Fourier serileri ve periyodik sinyaller', 'Fourier series and periodic signals'),
            status: 'noClass',
            actual: '',
            note: L('Resmi tatil', 'Public holiday'),
          },
          {
            week: 4,
            planned: L('Fourier dönüşümü ve frekans tepkisi', 'Fourier transform and frequency response'),
            status: 'open',
            actual: '',
            note: '',
          },
        ],
        resources: ['Oppenheim & Willsky — Signals and Systems (2nd ed.)'],
        note: L('Devam zorunlu; lab raporları cuma 23:59.', 'Attendance required; lab reports due Friday 23:59.'),
        source: L('EE 204 sylabi_AB.pdf', 'EE 204 syllabus.pdf'),
      },
    ],
  };
  state.days[today()] = {
    ...blankDay(),
    pages: 3,
    book: L('Örnek kitap', 'Sample book'),
    notes: L('Bunlar yalnızca önizleme verileridir.', 'This is preview data only.'),
    learnings: [
      {
        id: 'demo-learning-fourier',
        text: L(
          'Fourier serisinin periyodik sinyallerde neden ayrık spektrum verdiğini öğrendim.',
          'Learned why a Fourier series gives periodic signals a discrete spectrum.',
        ),
        tag: 'ss',
      },
      {
        id: 'demo-learning-break',
        text: L(
          'Kısa bir yürüyüşten sonra çalışmaya daha kolay dönebildiğimi öğrendim.',
          'Learned that a short walk makes it easier to get back to studying.',
        ),
      },
    ],
  };
  if (planner || goals) {
    const base = {
      lane: 'activity' as const,
      category: 'study' as const,
      status: 'planned' as const,
      approximate: false,
      notes: '',
    };
    state.days[today()].blocks = [
      {
        ...base,
        id: 'demo-trip',
        title: L('Okula yolculuk', 'Commute to campus'),
        category: 'chores',
        subject: 'Diğer',
        start: 510,
        end: 540,
        status: 'happened',
      },
      {
        ...base,
        id: 'demo-class',
        title: L('Differential Equations dersi', 'Differential Equations lecture'),
        subject: 'de',
        place: L('Okul', 'Campus'),
        start: 540,
        end: 630,
        status: 'happened',
      },
      {
        ...base,
        id: 'demo-fourier',
        title: L('Fourier serilerinden 5 soru çöz', 'Solve 5 Fourier series problems'),
        subject: 'ss',
        place: L('Kütüphane', 'Library'),
        start: 660,
        end: 705,
        priority: true,
      },
      {
        ...base,
        id: 'demo-linear',
        title: L(
          'Lineer cebirden takıldığın 3 soruyu tekrar çöz',
          'Redo the 3 linear algebra problems you got stuck on',
        ),
        subject: 'la',
        place: L('Kütüphane', 'Library'),
        start: 840,
        end: 900,
        priority: true,
      },
      {
        ...base,
        id: 'demo-english',
        title: L('English 101 sunumunun girişini prova et', 'Rehearse the English 101 presentation intro'),
        subject: 'eng',
        start: 0,
        end: 30,
        flexible: true,
      },
      {
        ...base,
        id: 'demo-book',
        title: L('Kitabından 20 sayfa oku', 'Read 20 pages of your book'),
        category: 'rest',
        subject: 'Dinlenme',
        start: 0,
        end: 25,
        flexible: true,
      },
      {
        ...base,
        id: 'demo-campus',
        title: L('Okul', 'Campus'),
        lane: 'location',
        category: 'other',
        start: 540,
        end: 1020,
      },
    ];
    state.planTemplates = [
      {
        id: 'demo-class-day',
        name: L('Dersli günüm', 'Class day'),
        weekday: new Date(today() + 'T12:00Z').getUTCDay(),
        blocks: state.days[today()].blocks
          .slice(0, 2)
          .map((block) => ({ ...block, status: 'planned' })),
      },
    ];
    const flexible = {
      ...base,
      start: 0,
      end: 60,
      flexible: true,
      subject: 'eng',
    };
    const yesterday = shiftDate(today(), -1);
    state.days[yesterday] = {
      ...blankDay(),
      blocks: [
        {
          ...flexible,
          id: 'demo-y-done1',
          title: L('İngilizce kelimeleri tekrar et', 'Review English vocabulary'),
          status: 'happened',
        },
        {
          ...flexible,
          id: 'demo-y-done2',
          title: L('Ders notlarını düzenle', 'Tidy up lecture notes'),
          status: 'happened',
        },
        {
          ...flexible,
          id: 'demo-y-nasa',
          title: L('Nasa Hackathon hazırlığı', 'NASA Hackathon prep'),
          category: 'personal',
          subject: 'Kişisel proje',
        },
        {
          ...flexible,
          id: 'demo-y-sotm',
          title: 'SoTM Project',
          category: 'personal',
          subject: 'Kişisel proje',
          end: 180,
        },
      ],
    };
    for (let offset = 2; offset <= 6; offset++) {
      state.days[shiftDate(today(), -offset)] = {
        ...blankDay(),
        blocks: [
          {
            ...flexible,
            id: `demo-${offset}-done`,
            title: L('Ders tekrarı', 'Course review'),
            status: 'happened',
          },
          {
            ...flexible,
            id: `demo-${offset}-other`,
            title: L('Ek alıştırmalar', 'Extra exercises'),
            status: offset % 2 ? 'cancelled' : 'missed',
          },
        ],
      };
    }
    state.days[today()].blocks.push(
      {
        ...flexible,
        id: 'demo-today-missed',
        title: L('Ek problem setini çöz', 'Solve the extra problem set'),
        status: 'missed',
      },
      {
        ...flexible,
        id: 'demo-today-moved',
        title: L('Gelecek haftanın notlarını düzenle', "Organise next week's notes"),
      },
    );
    state = movePlanBlock(
      state,
      today(),
      'demo-today-moved',
      shiftDate(today(), 1),
    );
  }
  if (goals) {
    const from = weekStart(today());
    const weekdays = [
      ...new Set([1, 3, 5, new Date(today() + 'T12:00Z').getUTCDay()]),
    ];
    state.goals = {
      from: shiftDate(from, -7),
      courseHours: { ss: 6 },
      studyTotal: 6,
      pages: 10,
      sleepHours: 8,
    };
    state = scheduleGoals(state, {
      from,
      studyMode: 'daily',
      studyDays: weekdays,
      courseHours: { ss: weekdays.length },
      studyTotal: weekdays.length,
      pages: 20,
      sleepHours: 8,
    });
    state.entries.push({
      id: 'demo-goal-study',
      date: today(),
      kind: 'study',
      subject: 'ss',
      seconds: 2700,
      topic: L('Fourier serileri tekrarı', 'Fourier series review'),
      method: '',
      focus: null,
      learning: '',
      result: '',
      attempted: null,
      correct: null,
      obstacle: '',
    });
  }
  return state;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

const heading = (level: number, text: string) => ({
  type: 'heading',
  attrs: { level },
  content: [{ type: 'text', text }],
});

const paragraph = (text: string) => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
});

const bulletList = (items: string[]) => ({
  type: 'bulletList',
  content: items.map((item) => ({
    type: 'listItem',
    content: [paragraph(item)],
  })),
});

const taskList = (items: readonly (readonly [boolean, string])[]) => ({
  type: 'taskList',
  content: items.map(([checked, text]) => ({
    type: 'taskItem',
    attrs: { checked },
    content: [paragraph(text)],
  })),
});

// v3.1 Paket 3: /onizleme örnek çıktı hedefi (geçen ay tuttu, bu ay henüz yok).
export function demoMilestoneGoals(now = Date.now(), locale: DemoLocale = 'tr'): MilestoneGoal[] {
  const L = picker(locale);
  const lastMonth = shiftDate(today().slice(0, 8) + '01', -1);
  return [
    {
      ...exampleMilestoneGoal('demo-milestone-pcb', Math.max(0, Math.trunc(now - 70 * 86_400_000))),
      title: L(
        'Aylık en az 1 fiziksel ürün (PCB / perfboard)',
        'At least 1 physical build a month (PCB / perfboard)',
      ),
      unit: L('ürün', 'build'),
      completions: [
        {
          id: 'demo-milestone-c1',
          date: lastMonth.slice(0, 8) + '18',
          note: L('LED sürücü perfboard', 'LED driver perfboard'),
        },
      ],
    },
  ];
}

// /onizleme örnek projeleri: aktif odak, parkta ve fikir havuzu + donanım parça eşleşmesi.
export function demoProjects(now = Date.now(), locale: DemoLocale = 'tr'): Project[] {
  const L = picker(locale);
  const t = Math.max(0, Math.trunc(now - 2 * 86_400_000));
  const tOld = Math.max(0, Math.trunc(now - 5 * 86_400_000));
  const dueSoon = shiftDate(today(), 6);
  return [
    {
      id: 'demo-project-sera',
      name: L('Akıllı Sera v2', 'Smart Greenhouse v2'),
      note: L(
        'Toprak nemine göre pompa çalıştıran ESP32 kontrolcüsü.',
        'ESP32 controller that runs a pump based on soil moisture.',
      ),
      status: 'active',
      kind: 'hardware',
      location: L('C:\\Projects\\Akilli-Sera', 'C:\\Projects\\Smart-Greenhouse'),
      parkNote: L(
        'ADC kalibrasyonu tamam, MOSFET kapı testi sırada.',
        'ADC calibration done, MOSFET gate test is next.',
      ),
      steps: [
        {
          id: 'demo-step-1',
          text: L(
            'Kapasitif sensör kuru/ıslak ADC kalibrasyonunu doğrula',
            'Verify the capacitive sensor dry/wet ADC calibration',
          ),
          done: true,
        },
        {
          id: 'demo-step-2',
          text: L('MOSFET kapı direnci ve pompa zaman aşımını test et', 'Test the MOSFET gate resistor and pump timeout'),
          done: false,
        },
        {
          id: 'demo-step-3',
          text: L('12 V pompa bağlantısını kutula', 'Put the 12 V pump wiring in an enclosure'),
          done: false,
        },
      ],
      spaceId: DEMO_PROJECT_SPACE_ID,
      parts: [
        { id: 'demo-part-1', name: 'ESP32 DevKit V1', quantity: 1, inventoryId: 'demo-inv-2', allocated: 1, taken: 1 },
        {
          id: 'demo-part-2',
          name: L('Kapasitif toprak nemi sensörü', 'Capacitive soil moisture sensor'),
          quantity: 2,
          inventoryId: null,
          allocated: 0,
          taken: 0,
        },
        { id: 'demo-part-3', name: 'IRLZ44N', quantity: 1, inventoryId: null, allocated: 0, taken: 0 },
        { id: 'demo-part-4', name: 'Breadboard', quantity: 1, inventoryId: null, allocated: 0, taken: 0 },
        {
          id: 'demo-part-5',
          name: L('12 V dalgıç pompa', '12 V submersible pump'),
          quantity: 1,
          inventoryId: null,
          allocated: 0,
          taken: 0,
        },
      ],
      createdAt: t,
      updatedAt: t,
    },
    {
      id: 'demo-project-term',
      name: L('Sinyal İşleme Dönem Projesi', 'Signal Processing Term Project'),
      note: L(
        'MATLAB üzerinde FIR/IIR filtre karşılaştırma raporu.',
        'FIR/IIR filter comparison report in MATLAB.',
      ),
      status: 'active',
      kind: 'school',
      courseId: 'ss',
      dueDate: dueSoon,
      location: 'C:\\Projects\\TermProject',
      steps: [
        {
          id: 'demo-term-1',
          text: L(
            'Hann ve Hamming pencere spektrum grafiklerini çıkar',
            'Plot the Hann and Hamming window spectra',
          ),
          done: false,
        },
        {
          id: 'demo-term-2',
          text: L('Raporun sonuç bölümünü yaz', "Write the report's conclusion"),
          done: false,
        },
      ],
      parts: [],
      createdAt: tOld,
      updatedAt: t,
    },
    {
      id: 'demo-project-calc',
      name: L('Web Elektronik Hesaplayıcı', 'Web Electronics Calculator'),
      note: L(
        'RC filtre ve voltaj bölücü hesaplayan küçük web aracı.',
        'Small web tool for RC filter and voltage divider calculations.',
      ),
      status: 'parked',
      kind: 'software',
      location: 'C:\\Projects\\Demo_Web_ElekCalc',
      parkNote: L(
        'Vizeler bitince Bode grafik ekranıyla devam edilecek.',
        'Continue with the Bode plot screen after midterms.',
      ),
      steps: [
        {
          id: 'demo-calc-1',
          text: L('Bode kazanç/faz grafiği bileşenini ekle', 'Add the Bode gain/phase plot component'),
          done: false,
        },
      ],
      parts: [],
      createdAt: tOld,
      updatedAt: tOld,
    },
    {
      id: 'demo-project-idea',
      name: L('KiCad BOM Eşleştirici', 'KiCad BOM Matcher'),
      note: L(
        'KiCad şemasından otomatik envanter eksik listesi çıkaran araç.',
        'Tool that builds a missing-parts list from a KiCad schematic.',
      ),
      status: 'idea',
      kind: 'software',
      parts: [],
      createdAt: tOld,
      updatedAt: tOld,
    },
  ];
}

// /onizleme bellek-içi örnek envanteri (§9.2): ağ çağrısı yapılmaz.
export function demoInventory(now = Date.now(), locale: DemoLocale = 'tr'): InventoryItem[] {
  const L = picker(locale);
  const motorDriver = L('L298N motor sürücü', 'L298N motor driver');
  // Categories are canonical Turkish values; the inventory UI translates them.
  const rows: [string, string, string, number][] = [
    ['Arduino Uno R3', 'Mikrodenetleyici', 'ATmega328P', 3],
    ['ESP32 DevKit V1', 'Mikrodenetleyici', 'ESP32-WROOM-32, 30 pin', 4],
    [L('Kapasitif toprak nemi sensörü', 'Capacitive soil moisture sensor'), 'Sensör', 'v1.2, 3.3–5 V', 2],
    ['DHT22', 'Sensör', L('Sıcaklık ve nem', 'Temperature and humidity'), 2],
    ['IRLZ44N', 'Transistör / MOSFET', L('N kanal, mantık seviyeli', 'N-channel, logic level'), 10],
    [L('Direnç', 'Resistor'), 'Direnç', '10 kΩ ¼W', 100],
    [L('Elektrolitik kondansatör', 'Electrolytic capacitor'), 'Kondansatör', '470 µF 16 V', 12],
    ['LED', 'LED', L('5 mm kırmızı', '5 mm red'), 50],
    [motorDriver, 'Modül', L('Çift H köprüsü', 'Dual H-bridge'), 1],
    [L('Jumper kablo', 'Jumper wire'), 'Kablo / Konnektör', L('Erkek-dişi, 20 cm', 'Male-female, 20 cm'), 40],
  ];
  return rows.map(([name, category, spec, quantity], index) => ({
    id: `demo-inv-${index + 1}`,
    name,
    category,
    spec,
    quantity,
    createdAt: Math.max(0, Math.trunc(now - (index + 2) * 86_400_000)),
    updatedAt: Math.max(0, Math.trunc(now - (index + 1) * 3_600_000)),
    version: 1,
    // Azalma uyarısını önizlemede göstermek için: tek motor sürücü var, en az iki tane istenir.
    ...(name === motorDriver ? { minQuantity: 2 } : {}),
  }));
}

const codeBlock = (language: string, code: string) => ({
  type: 'codeBlock',
  attrs: { language },
  content: [{ type: 'text', text: code }],
});

const buildDoc = (...content: unknown[]) => ({ type: 'doc', content });

// /onizleme bellek-içi örnek notları (§3.3): ağ çağrısı yapılmaz, medya ekleri boş kalır.
export function demoNotes(now = Date.now(), locale: DemoLocale = 'tr'): Note[] {
  const L = picker(locale);
  const at = (agoMs: number) => Math.max(0, Math.trunc(now - agoMs));

  const seraDoc = buildDoc(
    heading(2, L('Amaç', 'Goal')),
    paragraph(
      L(
        'Toprak nemi eşik değerin altına indiğinde 12V mini pompayı kontrollü süreyle çalıştıran ve ölçümleri yerel ağda gösteren sulama prototipi.',
        'Irrigation prototype that runs a 12V mini pump for a controlled time when soil moisture drops below a threshold and shows the readings on the local network.',
      ),
    ),
    heading(2, L('Donanım ve Güç', 'Hardware and Power')),
    bulletList([
      L(
        'ESP32-WROOM-32 uyku modunda (deep sleep) 15 dakikada bir sensör okur.',
        'The ESP32-WROOM-32 wakes from deep sleep every 15 minutes to read the sensor.',
      ),
      L(
        'Pompa MOSFET üzerinden sürülür; geri dönüş diyotu ve ayrı 5V buck regülatörü kullanılır.',
        'The pump is driven through a MOSFET, with a flyback diode and a separate 5V buck regulator.',
      ),
    ]),
    heading(2, L('Sonraki Adımlar', 'Next Steps')),
    taskList([
      [true, L('Kapasitif sensör kuru/ıslak ADC kalibrasyonunu tamamla', 'Finish the capacitive sensor dry/wet ADC calibration')],
      [false, L('MOSFET kapı direnci ve pompa çalışma zaman aşımını test et', 'Test the MOSFET gate resistor and pump run timeout')],
    ]),
  );

  const scopeDoc = buildDoc(
    heading(2, L('Amaç', 'Goal')),
    paragraph(
      L(
        'Laboratuvar dışında temel PWM ve analog sensör sinyallerini incelemek için taşınabilir tek kanallı cep osiloskopu.',
        'Portable single-channel pocket oscilloscope for checking basic PWM and analog sensor signals outside the lab.',
      ),
    ),
    heading(2, L('Mimari Araştırma', 'Architecture Research')),
    bulletList([
      L(
        'STM32F411 12-bit ADC + DMA çift tampon ile 1 MSPS civarı sürekli örnekleme.',
        'STM32F411 12-bit ADC + DMA double buffering for continuous sampling around 1 MSPS.',
      ),
      L(
        'TL072 ön katman: yüksek giriş empedansı, koruma diyotları ve 1.65V DC ofset.',
        'TL072 front end: high input impedance, protection diodes and a 1.65V DC offset.',
      ),
    ]),
  );

  const labDoc = buildDoc(
    heading(2, L('Hafta 6 · FFT ve Pencereleme', 'Week 6 · FFT and Windowing')),
    paragraph(
      L(
        'Dikdörtgen pencere yerine Hann penceresi uygulandığında spektral sızıntı belirgin biçimde azaldı; ana lob hafifçe genişledi.',
        'Switching from a rectangular to a Hann window clearly reduced spectral leakage; the main lobe widened slightly.',
      ),
    ),
    codeBlock(
      'matlab',
      'fs = 1000;\nt = 0:1/fs:1-1/fs;\nx = sin(2*pi*50*t) + 0.4*sin(2*pi*120.5*t);\nX = abs(fft(x .* hann(length(x))\'));',
    ),
    heading(2, L('Rapor Kontrol Listesi', 'Report Checklist')),
    taskList([
      [true, L('Dikdörtgen ve Hann spektrum grafiklerini karşılaştır', 'Compare the rectangular and Hann spectrum plots')],
      [false, L('Örnek sayısı N=256 ve N=1024 farkını özetle', 'Summarise the difference between N=256 and N=1024 samples')],
    ]),
  );

  const inboxDoc = buildDoc(
    paragraph(
      L(
        'Masaüstü 5V güç kaynağının yük altındaki dalgalanmasını osiloskopta AC kuplajla ölçüp notlara ekle; 100 uF + 100 nF kombinasyonunu karşılaştır.',
        'Measure the ripple of the bench 5V supply under load with AC coupling on the scope and add it to the notes; compare the 100 uF + 100 nF combination.',
      ),
    ),
  );

  return [
    {
      id: 'demo-note-sera-esp32',
      version: 1,
      createdAt: at(5 * DAY_MS),
      updatedAt: at(3 * HOUR_MS),
      kind: 'idea',
      title: L('ESP32 Sera Sulama Prototipi', 'ESP32 Greenhouse Irrigation Prototype'),
      doc: seraDoc,
      text: noteText(seraDoc),
      space: { type: 'project', id: DEMO_PROJECT_SPACE_ID },
      inbox: false,
      tags: locale === 'en' ? ['esp32', 'greenhouse', 'irrigation', 'iot'] : ['esp32', 'sera', 'sulama', 'iot'],
      stage: 'prototype',
      priority: 'high',
      pinned: true,
      archived: false,
      bom: [
        {
          id: 'demo-bom-sera-1',
          part: L('ESP32-WROOM-32 geliştirme kartı', 'ESP32-WROOM-32 dev board'),
          qty: 1,
          done: true,
          note: L('Wi-Fi + BLE ana denetleyici', 'Wi-Fi + BLE main controller'),
        },
        {
          id: 'demo-bom-sera-2',
          part: L('Kapasitif toprak nem sensörü v1.2', 'Capacitive soil moisture sensor v1.2'),
          qty: 2,
          done: true,
          note: L('Korozyona dayanıklı prob', 'Corrosion-resistant probe'),
        },
        {
          id: 'demo-bom-sera-3',
          part: L('DHT22 sıcaklık ve nem sensörü', 'DHT22 temperature and humidity sensor'),
          qty: 1,
          done: true,
          note: L('10k pull-up direnç ile', 'With a 10k pull-up resistor'),
        },
        {
          id: 'demo-bom-sera-4',
          part: L('12V mini dalgıç su pompası', '12V mini submersible water pump'),
          qty: 1,
          done: false,
          note: L('Silikon hortum dahil', 'Silicone tubing included'),
        },
        {
          id: 'demo-bom-sera-5',
          part: 'IRLZ44N logic-level N-MOSFET',
          qty: 2,
          done: false,
          note: L('Pompa anahtarlama + 1N4007 diyot', 'Pump switching + 1N4007 diode'),
        },
        {
          id: 'demo-bom-sera-6',
          part: L('12V 2A adaptör ve 5V buck dönüştürücü', '12V 2A adapter and 5V buck converter'),
          qty: 1,
          done: false,
          note: L('ESP32 ve pompa ortak şase', 'Common ground for ESP32 and pump'),
        },
      ],
      links: [
        {
          id: 'demo-link-sera-ds',
          label: 'ESP32-WROOM-32 Datasheet',
          url: 'https://www.espressif.com/sites/default/files/documentation/esp32-wroom-32_datasheet_en.pdf',
          kind: 'datasheet',
        },
        {
          id: 'demo-link-sera-gh',
          label: L('ESP-IDF Örnek Deposu', 'ESP-IDF Examples Repository'),
          url: 'https://github.com/espressif/esp-idf',
          kind: 'github',
        },
      ],
      media: [],
      drawing: null,
    },
    {
      id: 'demo-note-stm32-scope',
      version: 1,
      createdAt: at(4 * DAY_MS),
      updatedAt: at(DAY_MS),
      kind: 'idea',
      title: L('STM32 Cep Osiloskopu', 'STM32 Pocket Oscilloscope'),
      doc: scopeDoc,
      text: noteText(scopeDoc),
      space: null,
      inbox: false,
      tags: locale === 'en' ? ['stm32', 'oscilloscope', 'adc', 'embedded'] : ['stm32', 'osiloskop', 'adc', 'gömülü'],
      stage: 'research',
      priority: 'medium',
      pinned: false,
      archived: false,
      bom: [
        {
          id: 'demo-bom-scope-1',
          part: L('STM32F411CEU6 Black Pill kartı', 'STM32F411CEU6 Black Pill board'),
          qty: 1,
          done: true,
          note: '12-bit ADC + DMA',
        },
        {
          id: 'demo-bom-scope-2',
          part: L('TL072 işlemsel yükselteç', 'TL072 op-amp'),
          qty: 2,
          done: false,
          note: L('Analog ön katman ve 1.65V ofset', 'Analog front end and 1.65V offset'),
        },
        {
          id: 'demo-bom-scope-3',
          part: L('2.4 inç SPI TFT ekran (ILI9341)', '2.4-inch SPI TFT display (ILI9341)'),
          qty: 1,
          done: false,
          note: L('320×240 dalga formu çizimi', '320×240 waveform drawing'),
        },
      ],
      links: [
        {
          id: 'demo-link-scope-ds',
          label: 'STM32F411xC/xE Datasheet',
          url: 'https://www.st.com/resource/en/datasheet/stm32f411ce.pdf',
          kind: 'datasheet',
        },
        {
          id: 'demo-link-scope-gh',
          label: L('STM32CubeF4 Donanım Kitaplığı', 'STM32CubeF4 HAL Library'),
          url: 'https://github.com/STMicroelectronics/STM32CubeF4',
          kind: 'github',
        },
      ],
      media: [],
      drawing: null,
    },
    {
      id: 'demo-note-ss-lab',
      version: 1,
      createdAt: at(2 * DAY_MS),
      updatedAt: at(6 * HOUR_MS),
      kind: 'lab',
      title: L('Lab 4: FFT ve Pencereleme Etkileri', 'Lab 4: FFT and Windowing Effects'),
      doc: labDoc,
      text: noteText(labDoc),
      space: { type: 'course', id: 'ss' },
      inbox: false,
      tags: locale === 'en' ? ['lab', 'fft', 'matlab', 'spectrum'] : ['lab', 'fft', 'matlab', 'spektrum'],
      stage: null,
      priority: 'medium',
      pinned: false,
      archived: false,
      bom: [],
      links: [],
      media: [],
      drawing: null,
    },
    {
      id: 'demo-note-inbox',
      version: 1,
      createdAt: at(HOUR_MS),
      updatedAt: at(HOUR_MS),
      kind: 'note',
      title: L('Güç kaynağı dalgalanma ölçümü', 'Power supply ripple measurement'),
      doc: inboxDoc,
      text: noteText(inboxDoc),
      space: null,
      inbox: true,
      tags: locale === 'en' ? ['power', 'measurement'] : ['güç', 'ölçüm'],
      stage: null,
      priority: 'low',
      pinned: false,
      archived: false,
      bom: [],
      links: [],
      media: [],
      drawing: null,
    },
  ];
}
