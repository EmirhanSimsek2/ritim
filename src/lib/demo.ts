import {
  blankDay,
  initialState,
  shiftDate,
  today,
  weekStart,
  type ProjectSpace,
  type TrackerState,
} from './model.ts';
import { scheduleGoals } from './goals.ts';
import { movePlanBlock } from './plan-actions.ts';
import { noteText, type Note } from './notes.ts';
import type { InventoryItem } from './inventory.ts';
import type { Project } from './projects.ts';
import { exampleMilestoneGoal, type MilestoneGoal } from './milestone-goals.ts';

export const DEMO_PROJECT_SPACE_ID = 'demo-space-sera';

export function demoProjectSpaces(): ProjectSpace[] {
  return [
    {
      id: DEMO_PROJECT_SPACE_ID,
      name: 'Akıllı Sera',
      code: 'SERA',
      color: '#3c8c6c',
      archived: false,
    },
  ];
}

export function demoState(planner = false, goals = false): TrackerState {
  let state = initialState();
  state.projectSpaces = demoProjectSpaces();
  state.projects = demoProjects();
  state.milestoneGoals = demoMilestoneGoals();
  state.syllabi = {
    courses: [
      {
        courseId: 'ss',
        weeks: [
          {
            week: 1,
            planned: 'Sürekli ve ayrık zamanlı sinyaller, temel dönüşümler',
            status: 'asPlanned',
            actual: '',
            note: '',
          },
          {
            week: 2,
            planned: 'Doğrusal zamanla değişmeyen (LTI) sistemler ve konvolüsyon',
            status: 'different',
            actual: 'Sinyal özellikleri uzadı; LTI girişi yapıldı, konvolüsyon 3. haftaya kaldı.',
            note: 'Hoca ek örnek çözdü.',
          },
          {
            week: 3,
            planned: 'Fourier serileri ve periyodik sinyaller',
            status: 'noClass',
            actual: '',
            note: 'Resmi tatil',
          },
          {
            week: 4,
            planned: 'Fourier dönüşümü ve frekans tepkisi',
            status: 'open',
            actual: '',
            note: '',
          },
        ],
        resources: ['Oppenheim & Willsky — Signals and Systems (2nd ed.)'],
        note: 'Devam zorunlu; lab raporları cuma 23:59.',
        source: 'EE 204 sylabi_AB.pdf',
      },
    ],
  };
  state.days[today()] = {
    ...blankDay(),
    pages: 3,
    book: 'Örnek kitap',
    notes: 'Bunlar yalnızca önizleme verileridir.',
    learnings: [
      {
        id: 'demo-learning-fourier',
        text: 'Fourier serisinin periyodik sinyallerde neden ayrık spektrum verdiğini öğrendim.',
        tag: 'ss',
      },
      {
        id: 'demo-learning-break',
        text: 'Kısa bir yürüyüşten sonra çalışmaya daha kolay dönebildiğimi öğrendim.',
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
        title: 'Okula yolculuk',
        category: 'chores',
        subject: 'Diğer',
        start: 510,
        end: 540,
        status: 'happened',
      },
      {
        ...base,
        id: 'demo-class',
        title: 'Differential Equations dersi',
        subject: 'de',
        place: 'Okul',
        start: 540,
        end: 630,
        status: 'happened',
      },
      {
        ...base,
        id: 'demo-fourier',
        title: 'Fourier serilerinden 5 soru çöz',
        subject: 'ss',
        place: 'Kütüphane',
        start: 660,
        end: 705,
        priority: true,
      },
      {
        ...base,
        id: 'demo-linear',
        title: 'Lineer cebirden takıldığın 3 soruyu tekrar çöz',
        subject: 'la',
        place: 'Kütüphane',
        start: 840,
        end: 900,
        priority: true,
      },
      {
        ...base,
        id: 'demo-english',
        title: 'English 101 sunumunun girişini prova et',
        subject: 'eng',
        start: 0,
        end: 30,
        flexible: true,
      },
      {
        ...base,
        id: 'demo-book',
        title: 'Kitabından 20 sayfa oku',
        category: 'rest',
        subject: 'Dinlenme',
        start: 0,
        end: 25,
        flexible: true,
      },
      {
        ...base,
        id: 'demo-campus',
        title: 'Okul',
        lane: 'location',
        category: 'other',
        start: 540,
        end: 1020,
      },
    ];
    state.planTemplates = [
      {
        id: 'demo-class-day',
        name: 'Dersli günüm',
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
          title: 'İngilizce kelimeleri tekrar et',
          status: 'happened',
        },
        {
          ...flexible,
          id: 'demo-y-done2',
          title: 'Ders notlarını düzenle',
          status: 'happened',
        },
        {
          ...flexible,
          id: 'demo-y-nasa',
          title: 'Nasa Hackathon hazırlığı',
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
            title: 'Ders tekrarı',
            status: 'happened',
          },
          {
            ...flexible,
            id: `demo-${offset}-other`,
            title: 'Ek alıştırmalar',
            status: offset % 2 ? 'cancelled' : 'missed',
          },
        ],
      };
    }
    state.days[today()].blocks.push(
      {
        ...flexible,
        id: 'demo-today-missed',
        title: 'Ek problem setini çöz',
        status: 'missed',
      },
      {
        ...flexible,
        id: 'demo-today-moved',
        title: 'Gelecek haftanın notlarını düzenle',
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
      topic: 'Fourier serileri tekrarı',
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
export function demoMilestoneGoals(now = Date.now()): MilestoneGoal[] {
  const lastMonth = shiftDate(today().slice(0, 8) + '01', -1);
  return [
    {
      ...exampleMilestoneGoal('demo-milestone-pcb', Math.max(0, Math.trunc(now - 70 * 86_400_000))),
      title: 'Aylık en az 1 fiziksel ürün (PCB / perfboard)',
      completions: [{ id: 'demo-milestone-c1', date: lastMonth.slice(0, 8) + '18', note: 'LED sürücü perfboard' }],
    },
  ];
}

// /onizleme örnek projeleri: aktif odak, parkta ve fikir havuzu + donanım parça eşleşmesi.
export function demoProjects(now = Date.now()): Project[] {
  const t = Math.max(0, Math.trunc(now - 2 * 86_400_000));
  const tOld = Math.max(0, Math.trunc(now - 5 * 86_400_000));
  const dueSoon = shiftDate(today(), 6);
  return [
    {
      id: 'demo-project-sera',
      name: 'Akıllı Sera v2',
      note: 'Toprak nemine göre pompa çalıştıran ESP32 kontrolcüsü.',
      status: 'active',
      kind: 'hardware',
      location: 'C:\\Projects\\Akilli-Sera',
      parkNote: 'ADC kalibrasyonu tamam, MOSFET kapı testi sırada.',
      steps: [
        { id: 'demo-step-1', text: 'Kapasitif sensör kuru/ıslak ADC kalibrasyonunu doğrula', done: true },
        { id: 'demo-step-2', text: 'MOSFET kapı direnci ve pompa zaman aşımını test et', done: false },
        { id: 'demo-step-3', text: '12 V pompa bağlantısını kutula', done: false },
      ],
      spaceId: DEMO_PROJECT_SPACE_ID,
      parts: [
        { id: 'demo-part-1', name: 'ESP32 DevKit V1', quantity: 1, inventoryId: 'demo-inv-2', allocated: 1, taken: 1 },
        { id: 'demo-part-2', name: 'Kapasitif toprak nemi sensörü', quantity: 2, inventoryId: null, allocated: 0, taken: 0 },
        { id: 'demo-part-3', name: 'IRLZ44N', quantity: 1, inventoryId: null, allocated: 0, taken: 0 },
        { id: 'demo-part-4', name: 'Breadboard', quantity: 1, inventoryId: null, allocated: 0, taken: 0 },
        { id: 'demo-part-5', name: '12 V dalgıç pompa', quantity: 1, inventoryId: null, allocated: 0, taken: 0 },
      ],
      createdAt: t,
      updatedAt: t,
    },
    {
      id: 'demo-project-term',
      name: 'Sinyal İşleme Dönem Projesi',
      note: 'MATLAB üzerinde FIR/IIR filtre karşılaştırma raporu.',
      status: 'active',
      kind: 'school',
      courseId: 'ss',
      dueDate: dueSoon,
      location: 'C:\\Projects\\TermProject',
      steps: [
        { id: 'demo-term-1', text: 'Hann ve Hamming pencere spektrum grafiklerini çıkar', done: false },
        { id: 'demo-term-2', text: 'Raporun sonuç bölümünü yaz', done: false },
      ],
      parts: [],
      createdAt: tOld,
      updatedAt: t,
    },
    {
      id: 'demo-project-calc',
      name: 'Web Elektronik Hesaplayıcı',
      note: 'RC filtre ve voltaj bölücü hesaplayan küçük web aracı.',
      status: 'parked',
      kind: 'software',
      location: 'C:\\Projects\\Demo_Web_ElekCalc',
      parkNote: 'Vizeler bitince Bode grafik ekranıyla devam edilecek.',
      steps: [
        { id: 'demo-calc-1', text: 'Bode kazanç/faz grafiği bileşenini ekle', done: false },
      ],
      parts: [],
      createdAt: tOld,
      updatedAt: tOld,
    },
    {
      id: 'demo-project-idea',
      name: 'KiCad BOM Eşleştirici',
      note: 'KiCad şemasından otomatik envanter eksik listesi çıkaran araç.',
      status: 'idea',
      kind: 'software',
      parts: [],
      createdAt: tOld,
      updatedAt: tOld,
    },
  ];
}

// /onizleme bellek-içi örnek envanteri (§9.2): ağ çağrısı yapılmaz.
export function demoInventory(now = Date.now()): InventoryItem[] {
  const rows: [string, string, string, number][] = [
    ['Arduino Uno R3', 'Mikrodenetleyici', 'ATmega328P', 3],
    ['ESP32 DevKit V1', 'Mikrodenetleyici', 'ESP32-WROOM-32, 30 pin', 4],
    ['Kapasitif toprak nemi sensörü', 'Sensör', 'v1.2, 3.3–5 V', 2],
    ['DHT22', 'Sensör', 'Sıcaklık ve nem', 2],
    ['IRLZ44N', 'Transistör / MOSFET', 'N kanal, mantık seviyeli', 10],
    ['Direnç', 'Direnç', '10 kΩ ¼W', 100],
    ['Elektrolitik kondansatör', 'Kondansatör', '470 µF 16 V', 12],
    ['LED', 'LED', '5 mm kırmızı', 50],
    ['L298N motor sürücü', 'Modül', 'Çift H köprüsü', 1],
    ['Jumper kablo', 'Kablo / Konnektör', 'Erkek-dişi, 20 cm', 40],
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
    ...(name === 'L298N motor sürücü' ? { minQuantity: 2 } : {}),
  }));
}

const codeBlock = (language: string, code: string) => ({
  type: 'codeBlock',
  attrs: { language },
  content: [{ type: 'text', text: code }],
});

const buildDoc = (...content: unknown[]) => ({ type: 'doc', content });

// /onizleme bellek-içi örnek notları (§3.3): ağ çağrısı yapılmaz, medya ekleri boş kalır.
export function demoNotes(now = Date.now()): Note[] {
  const at = (agoMs: number) => Math.max(0, Math.trunc(now - agoMs));

  const seraDoc = buildDoc(
    heading(2, 'Amaç'),
    paragraph(
      'Toprak nemi eşik değerin altına indiğinde 12V mini pompayı kontrollü süreyle çalıştıran ve ölçümleri yerel ağda gösteren sulama prototipi.',
    ),
    heading(2, 'Donanım ve Güç'),
    bulletList([
      'ESP32-WROOM-32 uyku modunda (deep sleep) 15 dakikada bir sensör okur.',
      'Pompa MOSFET üzerinden sürülür; geri dönüş diyotu ve ayrı 5V buck regülatörü kullanılır.',
    ]),
    heading(2, 'Sonraki Adımlar'),
    taskList([
      [true, 'Kapasitif sensör kuru/ıslak ADC kalibrasyonunu tamamla'],
      [false, 'MOSFET kapı direnci ve pompa çalışma zaman aşımını test et'],
    ]),
  );

  const scopeDoc = buildDoc(
    heading(2, 'Amaç'),
    paragraph(
      'Laboratuvar dışında temel PWM ve analog sensör sinyallerini incelemek için taşınabilir tek kanallı cep osiloskopu.',
    ),
    heading(2, 'Mimari Araştırma'),
    bulletList([
      'STM32F411 12-bit ADC + DMA çift tampon ile 1 MSPS civarı sürekli örnekleme.',
      'TL072 ön katman: yüksek giriş empedansı, koruma diyotları ve 1.65V DC ofset.',
    ]),
  );

  const labDoc = buildDoc(
    heading(2, 'Hafta 6 · FFT ve Pencereleme'),
    paragraph(
      'Dikdörtgen pencere yerine Hann penceresi uygulandığında spektral sızıntı belirgin biçimde azaldı; ana lob hafifçe genişledi.',
    ),
    codeBlock(
      'matlab',
      'fs = 1000;\nt = 0:1/fs:1-1/fs;\nx = sin(2*pi*50*t) + 0.4*sin(2*pi*120.5*t);\nX = abs(fft(x .* hann(length(x))\'));',
    ),
    heading(2, 'Rapor Kontrol Listesi'),
    taskList([
      [true, 'Dikdörtgen ve Hann spektrum grafiklerini karşılaştır'],
      [false, 'Örnek sayısı N=256 ve N=1024 farkını özetle'],
    ]),
  );

  const inboxDoc = buildDoc(
    paragraph(
      'Masaüstü 5V güç kaynağının yük altındaki dalgalanmasını osiloskopta AC kuplajla ölçüp notlara ekle; 100 uF + 100 nF kombinasyonunu karşılaştır.',
    ),
  );

  return [
    {
      id: 'demo-note-sera-esp32',
      version: 1,
      createdAt: at(5 * DAY_MS),
      updatedAt: at(3 * HOUR_MS),
      kind: 'idea',
      title: 'ESP32 Sera Sulama Prototipi',
      doc: seraDoc,
      text: noteText(seraDoc),
      space: { type: 'project', id: DEMO_PROJECT_SPACE_ID },
      inbox: false,
      tags: ['esp32', 'sera', 'sulama', 'iot'],
      stage: 'prototype',
      priority: 'high',
      pinned: true,
      archived: false,
      bom: [
        {
          id: 'demo-bom-sera-1',
          part: 'ESP32-WROOM-32 geliştirme kartı',
          qty: 1,
          done: true,
          note: 'Wi-Fi + BLE ana denetleyici',
        },
        {
          id: 'demo-bom-sera-2',
          part: 'Kapasitif toprak nem sensörü v1.2',
          qty: 2,
          done: true,
          note: 'Korozyona dayanıklı prob',
        },
        {
          id: 'demo-bom-sera-3',
          part: 'DHT22 sıcaklık ve nem sensörü',
          qty: 1,
          done: true,
          note: '10k pull-up direnç ile',
        },
        {
          id: 'demo-bom-sera-4',
          part: '12V mini dalgıç su pompası',
          qty: 1,
          done: false,
          note: 'Silikon hortum dahil',
        },
        {
          id: 'demo-bom-sera-5',
          part: 'IRLZ44N logic-level N-MOSFET',
          qty: 2,
          done: false,
          note: 'Pompa anahtarlama + 1N4007 diyot',
        },
        {
          id: 'demo-bom-sera-6',
          part: '12V 2A adaptör ve 5V buck dönüştürücü',
          qty: 1,
          done: false,
          note: 'ESP32 ve pompa ortak şase',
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
          label: 'ESP-IDF Örnek Deposu',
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
      title: 'STM32 Cep Osiloskopu',
      doc: scopeDoc,
      text: noteText(scopeDoc),
      space: null,
      inbox: false,
      tags: ['stm32', 'osiloskop', 'adc', 'gömülü'],
      stage: 'research',
      priority: 'medium',
      pinned: false,
      archived: false,
      bom: [
        {
          id: 'demo-bom-scope-1',
          part: 'STM32F411CEU6 Black Pill kartı',
          qty: 1,
          done: true,
          note: '12-bit ADC + DMA',
        },
        {
          id: 'demo-bom-scope-2',
          part: 'TL072 işlemsel yükselteç',
          qty: 2,
          done: false,
          note: 'Analog ön katman ve 1.65V ofset',
        },
        {
          id: 'demo-bom-scope-3',
          part: '2.4 inç SPI TFT ekran (ILI9341)',
          qty: 1,
          done: false,
          note: '320×240 dalga formu çizimi',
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
          label: 'STM32CubeF4 Donanım Kitaplığı',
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
      title: 'Lab 4: FFT ve Pencereleme Etkileri',
      doc: labDoc,
      text: noteText(labDoc),
      space: { type: 'course', id: 'ss' },
      inbox: false,
      tags: ['lab', 'fft', 'matlab', 'spektrum'],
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
      title: 'Güç kaynağı dalgalanma ölçümü',
      doc: inboxDoc,
      text: noteText(inboxDoc),
      space: null,
      inbox: true,
      tags: ['güç', 'ölçüm'],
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
