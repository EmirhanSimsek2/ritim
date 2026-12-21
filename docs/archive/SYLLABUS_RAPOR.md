# Ders İzlencesi ("İzlence") — Sonuç Raporu

## Dal ve Commit Listesi
- **Dal:** `feat/syllabus` (`main` dalından oluşturuldu; push ve deploy yapılmadı)
- **Commitler (`git log --oneline main..HEAD`):**
  - `ce1e9e9` `feat(syllabus): add syllabus schema to tracker state`
  - `da8697c` `feat(syllabus): add syllabus logic and paste parser`
  - `1bcd7bc` `feat(worker): keep syllabi when older clients omit them`
  - `33c83de` `feat(mcp): add read-only get_syllabus tool`
  - `8f7f9bd` `feat(grades): add syllabus panel to the Grades tab`
  - `712fee8` `test(smoke): mount the syllabus panel`
  - `570c884` `docs: document syllabus storage and MCP tool`
  - *(Bu raporun commiti son commit olarak eklendi.)*

## Neler Yapıldı?

### 1. Veri Modeli (D1 Migration Yok)
- `src/lib/syllabus-schema.ts`: Yalnızca Zod şemaları ve tipleri içerir (`model.ts` tarafından içe aktarıldığı için ilk paketi şişirmez).
  - `SYLLABUS_WEEK_STATUS`: `'open' | 'asPlanned' | 'different' | 'noClass'`
  - `syllabusWeekSchema`: `week` (1–30), `planned` (≤ 400), `status`, `actual` (≤ 400; `status === 'different'` iken boş olamaz), `note` (≤ 200).
  - `courseSyllabusSchema`: `courseId` (`COURSE_ID_RE`), `weeks` (≤ 20, tekil `week`), `resources` (≤ 10, her biri 1–200), `note` (≤ 1000), `source` (≤ 200).
  - `syllabiSchema`: `courses` (≤ 20, tekil `courseId`) ve toplam JSON boyutu ≤ 60 000 karakter sınırı (`SYLLABI_MAX_CHARS`).
- `src/lib/model.ts`: `stateSchema` içine `gradebook` yanına opsiyonel `syllabi: syllabiSchema.optional()` eklendi; mevcut `tracker_meta.config`, `PUT /api/state`, çevrimdışı önbellek ve yedek akışıyla doğrudan uyumlu.
- `worker/index.ts`: Eski istemciler `PUT /api/state` içinde `syllabi` alanını göndermediğinde sunucu mevcut D1 verisini korur. Revizyon kilidi (409) ve diğer doğrulamalar değiştirilmedi.

### 2. Saf İş Mantığı ve Yapıştırarak Aktarım (Tembel Yüklü)
- `src/lib/canvas-announcements.ts`: Ders kodu belirteç çıkarıcı `courseCodeTokens()` dışa aktarıldı ve `MATH 103/165` gibi `/` ile ayrılmış çoklu kodları `["MATH103", "MATH165"]` olarak tanıyacak şekilde genişletildi (ikinci bir eşleştirici yazılmadı).
- `src/lib/syllabus.ts`: `emptyCourseSyllabus`, `upsertCourseSyllabus`, `removeCourseSyllabus`, `termForCourse`, `weekDates` (ara haftaları atlayarak `academicWeekForDate`'in tam tersi, Pzt–Cum), `syllabusProgress` (geçmiş açık haftalar asla işlenmiş sayılmaz), `gradeWeightsFor` (not defterinden canlı okuma), `examsFor` (`sortExams` ile sınav listesi), `mergeParsedWeeks` (mevcut haftaların `status`/`actual`/`note` alanlarına dokunmadan yalnızca `planned` günceller).
- `src/lib/syllabus-parse.ts`: `parseSyllabusWeeks(text)` İngilizce/Türkçe satır başlarını (`Week 3`, `W03`, `3. hafta`, `Hafta 3`, `3 -`, `3)`, `3.`), sekme/boru (`\t`, `|`) tablolarını ve alt satıra sarkan devam satırlarını ayrıştırır; 1–20 dışı haftaları atar, tekrarlayan haftaları birleştirir ve 400 karakterde kırpar. Ham yapıştırılan metin saklanmaz.

### 3. Arayüz (`Not durumu` Sekmesi İçinde)
- `src/grades/GradesView.tsx`: Üst kısma erişilebilir (`aria-pressed`) **`Notlar | İzlence`** (EN: `Grades | Syllabus`) anahtarı eklendi; yeni menü öğesi eklenmedi. Seçim yalnızca bileşen state'inde tutulur.
- `src/grades/SyllabusPanel.tsx` (`React.lazy`) + `src/grades/SyllabusImport.tsx` + `src/syllabus.css`:
  - Aktif Ritim dersleri arasında ders seçici (izlencesi kayıtlı olanlar nokta işaretiyle belirtilir).
  - Seçili ders için salt-okunur bağlam şeridi: `state.gradebook`'tan not ağırlıkları ve geçme şartları (yoksa Notlar görünümüne yönlendiren ipucu) + `state.exams`'ten dersin sınavları.
  - Hafta listesi: hafta numarası, Pzt–Cum tarih aralığı, güncel hafta vurgusu, kayıt girilmemiş geçmiş hafta işareti, 4'lü durum kontrolü (`Açık`, `Plana uygun`, `Farklı işlendi`, `Ders yok`), `Farklı işlendi` seçildiğinde açılan `actual` alanı, satır içi `planned` / `actual` / `note` düzenleme.
  - **Haftalık planı yapıştır** önizleme tablosu → mevcut kayıtları bozmadan birleştirme.
  - Kaynaklar listesi, ders notu, kaynak dosya adı, `syllabiSchema.safeParse` doğrulaması ve çevrimdışı/salt-okunur kipte düzenleme kilidi.
- `src/Tracker.tsx`: `onSaveSyllabi` bağlandı ve `/onizleme?bolum=not-durumu` sekme kısayolu eklendi.
- `src/lib/demo.ts`: `/onizleme` modunda `ss` (EE 204) dersi için 4 durumu da gösteren örnek izlence eklendi.
- `src/i18n/tr/academics.ts`, `src/i18n/en/academics.ts`, `src/i18n/tr.ts`, `src/i18n/lib-text.ts`: `syl.*` önekli TR/EN metinleri ve şema hata çevirileri eklendi.

### 4. Salt-Okunur MCP Aracı (`get_syllabus`)
- `worker/mcp-syllabus.ts` (`worker/index.ts` üzerinden kayıtlı), kapsam: **`mcp-read`** (yazma aracı yok).
- Girdi: `{ course?: string }` (opsiyonel Ritim ders id, boşluksuz/boşluklu kod veya ad).
- Çıktı:
  - Dolu durumda: üst düzey `today`, `guidance` (`planned` planın eski olabileceği, `actual`/`status`'un öncelikli olduğu, geçmiş `open` haftaların bilinmiyor sayıldığı, bölüm ilgisi için `get_academic_status` ve `get_ai_notes` okunması gerektiği) ve her ders için `course`, `term`, `weeks` (tarih aralıklarıyla), `progress`, `resources`, `note`, `source`, `gradeWeights` (veya `null` + `gradeWeightsHint`), `exams`.
  - Boş durumda: `{ empty: true, note: 'No syllabus yet; add one in the Ritim "Not durumu" tab → İzlence.' }`.
  - Eşleşmeyen ders sorgusunda: `{ found: false, query, message, availableCourses }` ile mevcut ders kodları listelenir.

### 5. Değişen / Eklenen Dosyalar (28 + bu rapor)
- **Şema & Mantık:** `src/lib/syllabus-schema.ts`, `src/lib/syllabus.ts`, `src/lib/syllabus-parse.ts`, `src/lib/model.ts`, `src/lib/canvas-announcements.ts`, `src/lib/demo.ts`
- **Arayüz & Stil & i18n:** `src/grades/GradesView.tsx`, `src/grades/SyllabusPanel.tsx`, `src/grades/SyllabusImport.tsx`, `src/grades.css`, `src/syllabus.css`, `src/Tracker.tsx`, `src/i18n/tr.ts`, `src/i18n/tr/academics.ts`, `src/i18n/en/academics.ts`, `src/i18n/lib-text.ts`
- **Worker & MCP:** `worker/index.ts`, `worker/mcp-syllabus.ts`
- **Testler:** `tests/syllabus.test.mjs`, `tests/syllabus-parse.test.mjs`, `tests/syllabus-view.test.mjs`, `tests/mcp-syllabus.test.mjs`, `tests/smoke/syllabus.smoke.mjs`, `tests/worker.test.mjs`, `tests/eager-bundle.test.mjs`, `tests/i18n-coverage.test.mjs`
- **Dokümantasyon:** `docs/ARCHITECTURE.md`, `docs/STATUS.md`, `docs/SYLLABUS_RAPOR.md`

## Doğrulama Sonuçları
- **`npm test`:** **809 / 809 geçti** (taslak düzeltmesinden sonra **812 / 812**) (sandbox içinde 808 geçti + HKCU Windows kayıt defteri erişimi isteyen 1 mevcut test `tests/install-desktop-registry.test.mjs` sandbox dışında tek başına çalıştırılarak 2/2 geçti; yeni testlerin tamamı sandbox içinde geçti).
- **`npm run build` (`tsc --noEmit && vite build`):** 0 hata, temiz derleme.
  - İlk paket (`dist/assets/index-*.js`): **238.04 kB gzip** (önceki baseline `docs/STATUS.md`: 235.00 kB gzip; +3.04 kB — `syllabus-schema.ts`, `syl.*` i18n dizgileri ve `demo.ts` örneğinden kaynaklı).
  - Tembel `SyllabusPanel` JS parçası: **5.22 kB gzip** (`18.12 kB`), CSS parçası: **1.26 kB gzip** (`5.30 kB`).
  - `GradesView` JS parçası: **4.94 kB gzip** (`18.32 kB`).
  - `tests/eager-bundle.test.mjs`: `syllabus.ts`, `syllabus-parse.ts`, `SyllabusPanel.tsx` ve `syllabus.css`'in ilk pakete girmediği doğrulandı.
- **`npm run test:smoke`:** **22 / 22 geçti** (yeni `tests/smoke/syllabus.smoke.mjs` dahil).

## Plandan Sapmalar ve Yapılmayanlar
- **Eklenen küçük iyileştirmeler:**
  - `src/Tracker.tsx` içindeki `initialTab()` fonksiyonuna `?bolum=not-durumu` → `'grades'` eşlemesi eklendi (diğer sekmelerle tutarlı ve smoke testi doğrudan açabilsin diye).
  - `src/i18n/lib-text.ts` ve `tests/i18n-coverage.test.mjs` dosyalarına yeni `syllabus-schema.ts` Türkçe doğrulama mesajlarının İngilizce karşılıkları eklendi.
  - `courseCodeTokens()` içinde `MATH 103/165` gibi `/` ayrılmış kodlar iki belirtece (`MATH103`, `MATH165`) genişletildi; böylece `DEFAULT_COURSES` (`MATH 103/165`) ile `syllabusGradebook()` (`MATH 165`) sorunsuz eşleşiyor.
- **Yapılmayanlar:** Yok; plandaki tüm maddeler tamamlandı.

## Açık Sorular / Riskler
- **Config boyutu büyümesi:** `syllabi` (≤ 60 000 karakter) `tracker_meta.config` içinde diğer yapılandırmalarla birlikte saklanır. Azami `syllabi` + `syllabusGradebook()` + `curriculumAcademic()` + `aguCalendar2026()` kombinasyonunun 250 000 bayt `PUT /api/state` sınırından geçtiği Worker testiyle doğrulandı; ancak ileride `config` içine başka büyük modüller eklenirse toplam boyut izlenmelidir.
- **Gerçek syllabus yapıştırma uç durumları:** PDF kopyalamalarında sütun sırası kayabilen, çok sütunlu veya tarih sütunu başında gelen (`28 Eyl | 1. Hafta | Konu`) egzotik tablolarda önizleme ekranında kullanıcı kontrolü önemlidir; gerçek AGÜ syllabus metinleri denendikçe `src/lib/syllabus-parse.ts` kolayca genişletilebilir.
- **Kaydedilmemiş taslak (düzeltildi):** Taslaklar artık bileşen yerine sayfa oturumu boyunca bellekte duran bir depoda (`src/grades/syllabus-drafts.ts`) ders başına tutuluyor. Ders, `Notlar | İzlence` görünümü veya sekme değiştirmek yazılanı silmez; kaydedilmemiş dersler ve İzlence anahtarı "(taslak)" ile işaretlenir, "Değişiklikleri geri al" kayıtlı sürüme döner, taslak varken sayfayı kapatmak/yenilemek tarayıcı uyarısı verir. Taslaklar yalnızca bellekte durur: sayfa kapanırsa (uyarıya rağmen) kaybolur. iOS Safari `beforeunload` uyarısını göstermez. Testler: `tests/syllabus-drafts.test.mjs` ve genişletilmiş `tests/smoke/syllabus.smoke.mjs`.

## Kullanıcının Yapması Gereken Adımlar
1. `feat/syllabus` dalındaki değişiklikleri ve commit geçmişini incele (`git log --stat main..feat/syllabus` veya yerel `npm run dev` ile `Not durumu › İzlence` görünümünü dene).
2. Uygun bulursan `main` ile birleştirip push et ve `docs/DEPLOY.md` sırasına göre canlıya al (deploy öncesi D1 SQL yedeği almayı unutma).
3. **Önemli:** Bu özellik için **hiçbir D1 migration gerekmez**; uzak D1 veritabanına uygulanacak bir SQL dosyası yoktur.
4. Canlıya alındıktan sonra claude.ai MCP bağlantısından `get_syllabus` aracının göründüğünü ve örnek bir ders izlencesini döndürdüğünü doğrula.
