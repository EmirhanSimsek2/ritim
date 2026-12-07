# PID (Ritim) v3 — Birleşik Yol Haritası ve Faz 1 Görev Planı

> **Durum:** Onay bekleyen nihai plan (henüz kod, `package.json` veya D1 şema değişikliği yapılmadı)
> **Tarih:** 2026-12-07
> **Kaynak:** Antigravity inceleme taslağı + Claude teknik değerlendirmesi + kullanıcı kararları

---

## 1. Bağlam, Kısıtlar ve Kesinleşmiş Ürün Kararları

### Mevcut Sistem ve Ekosistem
- **PID (`ritim` v2.8.0):** React 19 + TypeScript + Vite 8 SPA, Cloudflare Workers (`worker/`), D1 (`ritim-db`, 7 migrasyon), R2 (`ritim-media`, 9 GB uygulama sınırı), Workers AI (`env.AI`), PWA Service Worker (Cache-First kabuk), çevrimdışı IndexedDB/outbox, Windows tepsi yardımcısı (**PID Kıvılcım**). 524 birim + 13 smoke testi; ilk paket ~192 kB gzip.
- **Cihazlar:** iPhone (ana telefon, PWA), Samsung Galaxy Tab (ders notları için **Samsung Notes**), Windows 11 + Zen Browser + PID Kıvılcım.
- **AI Abonelikleri:** Claude Pro (Web/Masaüstü/Mobil + Claude Code) ve Gemini Pro (Antigravity). **Ekstra API maliyeti yok.**
- **Değişmezler:** `PUT /api/state` (250 KB sınır) + 409 kilidi, gelecek tarih korumaları, uyku doğrulaması, parçalı yedekleme, mevcut testlerin zayıflatılmaması, uzak Cloudflare komutlarının yalnızca açık izinle çalıştırılması.

### Kesinleşen Kararlar Özeti
| Konu | Kesin Karar |
| :--- | :--- |
| **PID vs Power Studio** | Envanter ve Projeler kişisel olarak **PID'de kalır**. Power Studio ile hiçbir bağlantı/köprü kurulmaz. PID menüsünde yalnızca görsel olarak *Günlük & Okul* ve *Atölye* gruplaması yapılır. |
| **Hedeflerim** | Sadeleştirildi: **Günüm** okuma kartında Yeşil (*hedef tuttu*) / Kırmızı (*geçmiş gün veya bugün 21:00 sonrası kayıt yok*) durum; arada yalnızca `"15 / 30"` metni (ayrı amber anlamı ve Haftalık bakış şeridi yok). **Hedeflerim** satırı aynı rengi kullanır. `insights.ts` uyku–odak içgörüsü sabit `7` saat yerine varsa `goal.sleepHours` kullanır. |
| **Alışkanlıklar** | **Menüden gizlenir** (varsayılan kapalı). Kod ve `state.habits` / `state.habitDays` verisi silinmez; Ayarlar'dan tek anahtarla geri açılabilir. |
| **Çizim (Excalidraw)** | **Tamamen kaldırılır** (paket, editör, asset betiği, manifest kısayolu). Eski çizimli notlar için `drawing` veri alanı + salt-okunur `<img data:>` önizlemesi korunur; `?hizli=cizim` metin notuna düşer. |
| **Akademik Takvim & Ders Programı** | Sabit `COURSES` (`de, eng, prog, la, na, ss` kimlikleri korunarak) dinamik dönem/ders verisine taşınır; geçmiş dönem dersleri arşivlenir. İki seviyeli üstü çizme (*bu hafta* / *dönem boyu*) yalnızca **boş vakti görmek** içindir; devamsızlık sayacı/yüzdesi yapılmaz. Program önce elle formla girilir (AI / MCP ek olarak desteklenir). |
| **Ders Fotoğrafları** | *Dersler* altında **Ders → Hafta → Tarih** galerisi. Native iPhone kamerası (`capture="environment"`) + *"Kaydet & bir tane daha çek"* akışı (galeriye düşmez, en yüksek netlik; yetmezse sonra `getUserMedia` düşünülür). Depo: **R2 + dönem/ders bazlı ZIP indirme** (Google Drive yapılmaz). EXIF `DateTimeOriginal` sıkıştırmadan önce okunur. |
| **MCP (AI Erişimi)** | **Önce PC (Faz 3):** Kapsamlı Bearer cihaz anahtarıyla (`device_tokens` scope) Remote MCP (`/mcp`). Salt okunur + dar kapsamlı ekleme (silme/toplu güncelleme/geçmiş değiştirme yok). Fotoğraflar için iki aşamalı araç (`list_course_photos` + `get_course_photo`, MCP image content). Telefon/tablet için OAuth 2.1 (`@cloudflare/workers-oauth-provider`) **Faz 7'ye** kalır. |
| **AGÜ Mailleri** | **B yolu ile başlanır:** Yeni mail hattı/tablosu/ekranı yok. Faz 3 MCP gelince kullanıcı Claude Pro'nun Gmail bağlayıcısıyla sınav/ödev tarihlerini buldurup PID'e ekletir. Yetmezse Faz 7'de yalnızca tarih önerisi çıkaran hafif A hattı değerlendirilir. |
| **Bildirimler** | **PWA Web Push + Workers Cron** (bağımlılıksız Web Crypto VAPID ES256 + RFC 8291 `aes128gcm`, `Europe/Istanbul` saat dilimi). Yalnızca **okuma hatırlatması** ve **yaklaşan sınav**. PC'de Zen açıkken gelmesi yeterli; **PID Kıvılcım tepsi bildirimi yapılmaz**, Telegram/ntfy yok. |
| **Uyku Senkronu** | Bileklik seçilince **Apple Sağlık → iOS Kestirmeler → `POST /api/sleep-sync`** (idempotent, manuel kaydı ezmez, iPhone açıkken / bileklik uygulaması kapanınca tetiklenir). |

---

## 2. Birleşik 7 Fazlı Yol Haritası

| Faz | Kapsam | Migration | Gerekçe / Bağımlılık |
| :--- | :--- | :--- | :--- |
| **Faz 1** | Excalidraw temizliği + *Günüm* okuma göstergesi & uyku hedef eşiği + *Alışkanlıklar* gizleme ayarı + *Günlük & Okul / Atölye* menü ayrımı | Yok | Düşük risk, ilk paket küçülür, temiz zemin |
| **Faz 2** | Dinamik dersler (`courses` eski istemci korumalı) + akademik takvim + haftalık ders programı + iki seviyeli üstü çizme (boş zaman görünümü) | Yok (`state` içinde) | Fotoğraf ve sınav hatırlatmalarının temeli |
| **Faz 3** | Remote MCP (`/mcp`, PC öncelikli, kapsamlı Bearer cihaz anahtarı): salt okunur + güvenli ekleme araçları | `0008_device_token_scopes.sql` | Hemen fayda; AGÜ mail B yolunu açar |
| **Faz 4** | Ders fotoğrafları (R2, `capture="environment"` seri akış, EXIF tarih/yön, otomatik ders/hafta önerisi, ZIP indirme) + iki aşamalı MCP fotoğraf araçları (`list_course_photos`, `get_course_photo`) | `0009_course_photos.sql` | Kullanıcının "fotoğraftan AI ile öğrenme" ana akışı |
| **Faz 5** | Web Push (VAPID + RFC 8291 Web Crypto) + Cron (`Europe/Istanbul`): okuma hatırlatması + yaklaşan sınav | `0010_push_subscriptions.sql` | Çok cihaz aboneliği, 404/410 temizliği, çıkışta iptal |
| **Faz 6** | Akıllı bileklik uyku senkronu (`POST /api/sleep-sync`, `sleep-sync` token kapsamı) + iOS Kestirmeler kurulum rehberi | Yok (Faz 3 kapsam sütununu kullanır) | Bileklik satın alınınca |
| **Faz 7** | Telefon/tablet (claude.ai Custom Connectors) için MCP OAuth 2.1 (`@cloudflare/workers-oauth-provider`); gerekirse hafif mail A hattı | Gerekirse | En yüksek belirsizlik/maliyet en sonda |

*Genel yayın kuralı:* Tüm yeni görünümler `React.lazy` ile tembel yüklenir; eski Cache-First istemcilerin eksik gönderdiği yeni `state` alanları Worker'da korunur; her faz bağımsız yayınlanır ve yayından önce yedek + `docs/CANLIYA_CIKIS.md` kontrolü yapılır.

---

## 3. Faz 1 — Ayrıntılı Görev Listesi (Uygulama Onayı Bekliyor)

Faz 1 **migration gerektirmez** ve canlı veriye şema değişikliği yapmaz. 4 alt iş paketinden oluşur:

### 1A. Çizim (Excalidraw) Editörünün Kaldırılması (Salt-Okunur Önizleme Korunur)

#### Silinecek Dosyalar
- `src/notes/DrawingEditor.tsx`
- `src/notes/DrawingEditorHost.tsx`
- `src/notes/excalidraw-env.ts`
- `scripts/copy-excalidraw-assets.mjs`
- `public/shortcut-drawing.svg`

#### Güncellenecek Dosyalar
- `package.json`:
  - `dependencies` içinden `@excalidraw/excalidraw` kaldırılır.
  - `scripts.build` içinden `&& node scripts/copy-excalidraw-assets.mjs` kaldırılır (`tsc --noEmit && vite build`).
- `public/manifest.webmanifest`:
  - `shortcuts` dizisinden `"Çizim"` (`/?hizli=cizim`) girdisi kaldırılır.
- `scripts/shortcut-icons.mjs`:
  - `SHORTCUT_ICONS` içinden `drawing` girdisi ve `isGlyphPixel`'deki `drawing` dalı kaldırılır.
- `scripts/sw-plugin.mjs`:
  - `EXCLUDED_PREFIXES` içinden `/excalidraw-assets/` kaldırılır.
  - Yalnızca `DrawingEditor` için eklenen `HEAVY_LAZY_ENTRY_RE` ve `collectHeavyLazyPaths` kaldırılır (ve `serviceWorkerPlugin` `generateBundle` kancası sadeleştirilir).
- `src/lib/quick-capture.ts`:
  - `QuickCaptureMode` `'note' | 'voice'` olarak daraltılır; `QUICK_CAPTURE_LABELS`'dan `drawing` kaldırılır.
  - **Geriye dönük uyumluluk:** `parseQuickCaptureParam('?hizli=cizim')` eski ana ekran kısayollarını kırmamak için `'note'` döndürür; `readPendingQuickCapture` eski `'drawing'` değerini görürse `'note'`a düşürür.
- `src/notes/drawing.ts`:
  - Yalnızca salt-okunur önizleme yardımcıları kalır: `SVG_LIMIT_CHARS`, `isValidSvg`, `svgToDataUri`, `drawingPreviewSrc`.
  - `EXCALIDRAW_ASSET_PATH`, `SCENE_LIMIT_BYTES`, `DrawingScene`, `sceneBytes`, `sceneExceedsLimit`, `isSceneObject`, `buildScene`, `DRAWING_TEXT`, `checkDrawingSave`, `drawingNoteFields` kaldırılır.
- `src/notes/DrawingPanel.tsx`:
  - Salt-okunur önizleme bileşenine sadeleştirilir (`DrawingEditorHost`, `openEditor`, `allowEdit`, `controlRef`, `onSaveDrawing` ve düzenle düğmesi kaldırılır). Yalnızca `drawingPreviewSrc(note)` varsa `<CollapsibleSection>` içinde `<img className="note-drawing-preview">` gösterir.
- `src/drawing.css`:
  - Tam ekran editör sınıfları (`.drawing-backdrop`, `.drawing-dialog`, `.drawing-header`, `.drawing-actions`, `.drawing-error`, `.drawing-canvas`, `.drawing-loading`) kaldırılır; yalnızca `.note-drawing`, `.note-drawing-preview`, `.note-list-drawing` kalır.
- `src/notes/NotesView.tsx`:
  - `drawingRef`, `handleSaveDrawing`, `+ Ekle` menüsündeki `add-drawing` öğesi kaldırılır.
  - `<DrawingPanel note={selectedNote} />` yalnızca salt-okunur önizleme için kalır; liste kartındaki `drawingPreviewSrc(note)` önizlemesi korunur.
- `src/components/QuickCapture.tsx`:
  - `DrawingEditorHost` tembel importu, `onSaveDrawing`, `allowDrawing`, menüdeki `"Çizim"` seçeneği ve `mode === 'drawing'` dalı kaldırılır (menü: *Metin · Ses*).
- `src/components/CommandPalette.tsx`:
  - `allowDrawing`, `action-quick-drawing` komutu ve `drawing` ikon dalı kaldırılır.
- `src/Tracker.tsx`:
  - `saveQuickDrawingNote`, `DrawingScene` importu, `allowDrawing={!phone}` prop'ları ve kullanılmıyorsa `usePhoneViewport` importu kaldırılır. (`src/lib/device.ts` `NotesView.tsx` tarafından kullanıldığı için korunur.)
- `src/lib/clipboard-files.ts`:
  - Satır 108'deki `if (origin?.closest('.excalidraw')) return false;` kaldırılır.
- `src/i18n/tr.ts`, `src/i18n/en.ts`:
  - Yalnızca editöre özgü kullanılmayan çizim anahtarları (`drawing.save`, `drawing.saving`, `drawing.close`, `drawing.edit`, `drawing.opening`, `drawing.discardConfirm`, `drawing.saveError`, `drawing.sceneError`, `quick.optDrawing`, `quick.titleDrawing`, `quick.drawingSaveError`, `quick.toastDrawing`, `cmd.newDrawing`, `cmd.kwNewDrawing`, `notes.addDrawing`, `notes.drawingBusy`, `notes.drawingSaveError`, `notes.toastDrawingSaved`) temizlenir; salt-okunur önizlemede kullanılanlar (`drawing.heading`, `drawing.alt`, `notes.drawingThumbAlt`) korunur.
- **Korunanlar (dokunulmaz):** `src/lib/notes.ts` (`drawing` şema alanı + `isBlankNote` içindeki `drawing === null` kontrolü), `src/lib/import-backup.ts` (eski yedek uyumluluğu), `worker/notes.ts` (eski kayıtların okunması/silinmesi).

---

### 1B. Günüm Okuma Hedefi Göstergesi + Hedeflerim Rengi + Uyku İçgörüsü Eşiği

#### Güncellenecek Dosyalar
- `src/lib/goals.ts`:
  - Yeni saf fonksiyon `readingGoalStatus(pages, goalPages, { date, today, nowHour, reminderHour = 21 })` → `'none' | 'met' | 'missed' | 'progress'`:
    - `goalPages === null || goalPages <= 0 || date > today` → `'none'`
    - `pages !== null && pages >= goalPages` → `'met'` (yeşil)
    - `(date < today || (date === today && nowHour >= reminderHour)) && (pages === null || pages === 0)` → `'missed'` (kırmızı)
    - Diğer durumlar (bugün 21:00 öncesi boş veya `0 < pages < goalPages`) → `'progress'` (nötr metin: `"15 / 30"`).
  - İstanbul saat diliminde mevcut saati dönen küçük yardımcı `currentIstanbulHour(now = new Date())`.
- `src/Tracker.tsx`:
  - *Günüm* ekranındaki `reading-card` bileşeninde `goalsAt(state, date)?.pages` varsa:
    - Hedef satırı (`15 / 30 sayfa` vb.) ve `'met'` (yeşil) / `'missed'` (kırmızı) durum rozeti gösterilir; `'progress'` durumunda renkli uyarı basılmaz, yalnızca ilerleme metni görünür.
- `src/components/GoalsView.tsx`:
  - `goals.readingProgress` satırına aynı `readingGoalStatus` sınıfı (`goal-status-met` / `goal-status-missed`) uygulanır.
- `src/goals.css` (veya ilgili stil dosyası):
  - Yalnızca palet değişkenleriyle (`--green` ve hata/kırmızı tokenı — `src/palettes.css` ile 7 palet × açık/koyu WCAG AA ≥ 4.5 kontrast kontrolü yapılarak) `.reading-goal-badge.met` / `.missed` ve `.goal-status-met` / `.goal-status-missed` kuralları eklenir.
- `src/lib/insights.ts`:
  - `sleepFocusInsight(state, endDate, windowDays)` eşik olarak `goalsAt(state, endDate)?.sleepHours ?? RESTED_SLEEP_HOURS` kullanır (0 veya null ise `RESTED_SLEEP_HOURS = 7` düşer) ve sonuca `threshold: number` alanını ekler.
- `src/components/SleepFocusCard.tsx`:
  - Mesajda sabit `RESTED_SLEEP_HOURS` yerine `decimal(insight.threshold)` (`Intl.NumberFormat` ile) kullanılır.
- `src/i18n/tr.ts`, `src/i18n/en.ts`:
  - Okuma hedefi rozet metinleri (örn. `today.readingMet`: `"Hedef tamam"` / `"Goal met"`, `today.readingMissed`: `"Okunmadı"` / `"Not read"`, `today.readingTarget`: `"{done} / {goal} sayfa"` / `"{done} / {goal} pages"`).

---

### 1C. Alışkanlıklar Sekmesinin Menüden Gizlenmesi (Geri Açılabilir) + Menü Gruplaması

#### Güncellenecek Dosyalar
- `src/lib/nav-prefs.ts` (yeni küçük modül, ~25 satır):
  - `SHOW_HABITS_KEY = 'ritim-show-habits'`, `readShowHabits()` (varsayılan `false`), `writeShowHabits(show: boolean)`.
- `src/Tracker.tsx`:
  - `NAV_DEFS` öğelerine `group: 'daily' | 'workshop' | 'system'` alanı eklenir:
    - **Günlük & Okul:** `today`, `planner`, `focus`, `review`, `courses`, `goals` (+ `showHabits` açıksa `habits`).
    - **Atölye:** `notes`, `inventory`, `projects`.
    - **Sistem:** `settings`.
  - Sidebar ve mobil "Diğer" menüsünde *Günlük & Okul* ile *Atölye* arasında sade grup etiketi/ayırıcı gösterilir.
  - `showHabits === false` iken `habits` öğesi `NAV_ITEMS`, `CommandPalette` sekme listesi ve *Günüm*'deki `habitsLink` kartından gizlenir. URL `?bolum=aliskanliklar` ile doğrudan açılırsa yine çalışır (veri/bileşen silinmez).
- `src/components/SettingsView.tsx`:
  - Görünüm kartının altına (veya içine) *"Alışkanlıklar sekmesini menüde göster"* anahtarı/onay kutusu eklenir.
- `src/globals.css` / `src/glass.css`:
  - Sidebar ve mobil menü için sade `.nav-group-label` stili (yalnızca palet değişkenleriyle).
- `src/i18n/tr.ts`, `src/i18n/en.ts`:
  - Grup başlıkları (`nav.groupDaily`: `"Günlük & Okul"`, `nav.groupWorkshop`: `"Atölye"`) ve ayar etiketi (`settings.showHabits`: `"Alışkanlıklar sekmesini göster"`).

---

### 1D. Kaldırılacak, Güncellenecek ve Eklenecek Testler

#### Güncellenecek Mevcut Testler
- `tests/drawing.test.mjs`:
  - Excalidraw editör / `copyExcalidrawAssets` / `buildScene` / `checkDrawingSave` / `EXCALIDRAW_ASSET_PATH` testleri **kaldırılır** (commit mesajında özellik kaldırma gerekçesiyle açıkça belirtilir).
  - `isValidSvg`, `svgToDataUri`, `drawingPreviewSrc` (salt-okunur önizleme ve XSS/boyut sınırları) testleri **korunur**.
- `tests/manifest-shortcuts.test.mjs`:
  - 3 kısayol yerine 2 kısayol (`Kıvılcım`, `Sesli not`) ve 2 ikon (`shortcut-note-96.png`, `shortcut-voice-96.png`) doğrulamasına güncellenir.
  - `preserveQuickCaptureOnAuth('?hizli=cizim', storage)` → `'note'` yedek davranışı test edilir.
- `tests/quick-capture.test.mjs`:
  - `parseQuickCaptureParam('?hizli=cizim') === 'note'` ve `stripQuickCaptureParam` korunur.
- `tests/sw.test.mjs`:
  - `excalidraw-assets` ve `collectHeavyLazyPaths` / `DrawingEditor` precache dışlama testleri kaldırılır (artık ağır Excalidraw parçası yok).
- `tests/clipboard-files.test.mjs`:
  - `.excalidraw` istisna satırı testi kaldırılır (diğer tüm pano/modal/editör yapıştırma testleri aynen kalır).
- `tests/smoke/quick-shortcuts.smoke.mjs`:
  - Menü öğeleri beklentisi `['note', 'voice', 'drawing']` → `['note', 'voice']` olarak güncellenir.
- `tests/insights.test.mjs`:
  - Mevcut testler korunur; ek olarak `goal.sleepHours` (örn. `7.5` veya `8`) tanımlıyken `sleepFocusInsight` ve `SleepFocusCard`'ın sabit `7` yerine hedef saati kullandığı test edilir.
- `tests/a11y-contrast.test.mjs` & `tests/i18n-coverage.test.mjs`:
  - Yeni renk sınıfları ve TR/EN anahtarları mevcut kapsama testlerinden geçer.

#### Eklenecek Yeni Testler
- `tests/reading-goal.test.mjs` (veya `tests/goals.test.mjs` içine ek):
  - `readingGoalStatus`: hedef yok → `'none'`, gelecek tarih → `'none'`, hedef tuttu (`>= 30`) → `'met'`, geçmiş gün boş/0 → `'missed'`, bugün 20:59 boş → `'progress'`, bugün 21:00 boş → `'missed'`, bugün 21:30 kısmi (`15/30`) → `'progress'`.
  - `GoalsView` render testinde `met` ve `missed` sınıflarının doğru basıldığı doğrulanır.
- `tests/nav-prefs.test.mjs`:
  - Varsayılan `showHabits === false`, yazılınca `true`, bozuk/kapalı storage'da güvenli `false` dönüşü.

---

### 1E. Faz 1 Kabul Ölçütleri
1. `npm install` (lockfile güncellemesi) sonrasında `node_modules` ve `dist/` içinde `@excalidraw/excalidraw` veya `excalidraw-assets/` bulunmaz.
2. Eski bir notta `drawing: { updatedAt, svg }` verisi varsa not ayrıntısında ve listede salt-okunur SVG önizlemesi hatasız görünür; düzenleme düğmesi yoktur.
3. `/?hizli=cizim` açıldığında hata vermez, hızlı metin notuna düşer ve URL parametresini temizler.
4. *Günüm* okuma kartı hedef tutunca yeşil, geçmiş günde ya da bugün 21:00 sonrası kayıt yoksa kırmızı görünür; arada yalnızca `done / goal` metni gösterilir.
5. `SleepFocusCard`, kullanıcının uyku hedefi tanımlıysa o değeri, yoksa `7` saati eşik alır.
6. *Alışkanlıklar* varsayılan olarak menüde ve komut paletinde gizlidir; Ayarlar'dan açılınca anında geri gelir ve hiçbir alışkanlık verisi silinmez.
7. Menüde *Günlük & Okul* ve *Atölye* ayrımı hem klasik hem cam stilde, 7 palet × açık/koyu temada okunur (WCAG AA ≥ 4.5).
8. `npm run test`, `npm run test:smoke` ve `npm run build` sıfır hata ile geçer; ilk açılış paketi büyümek yerine küçülür/sabit kalır.
