# Arayüz Düzeltmeleri ve Yeni Logo Raporu (2026-12-20)

- **Dal (branch):** `feat/ui-fixes-2026-12-20` (`main` üzerinden oluşturuldu; push, deploy veya uzak D1 işlemi yapılmadı)
- **Veritabanı / Migration:** Yok (mevcut `days` yapısı korundu, migration gerekmedi)
- **Yeni npm paketi:** Eklenmedi

---

## 1. Neler Değişti?

### 1.1. Kitap Okuma Geçmişi ve Ön Doldurma
- **`src/lib/reading.ts`:** `extractRecentBooks(days, referenceDate)` eklendi. Mevcut `days` verisi değiştirilmeden daha önce kaydedilen kitap adları tarihe göre en yeniden eskiye tekilleştirilir (`trim` + büyük/küçük harf duyarsız) ve seçili güne kadar en son okunan kitap belirlenir.
- **`src/components/ReadingForm.tsx` & `src/tracker/TrackerModal.tsx`:**
  - Yeni bir okuma kaydı açıldığında (`day.pages === null && !day.book`) en son okunan kitap otomatik doldurulur.
  - Var olan kitaplı kayıtlar ve sadece sayfa girilmiş eski kitapsız kayıtlar olduğu gibi korunur.
  - Alan içinde tek dokunuşla temizleme düğmesi (`X`), altında en son 6 kitap için tek dokunuşlu seçim çipleri, 6'dan fazla kitap varsa açılır liste (`<select>`) ve masaüstü için `<datalist>` öneri listesi eklendi.
- **`src/records.css`, `src/i18n/tr/today-forms.ts`, `src/i18n/en/today-forms.ts`:** Palet değişkenleriyle uyumlu stiller ve TR/EN metinler eklendi.

### 1.2. Yeni Uygulama Logosu (Gri-Yeşil Tema)
- **`public/favicon.svg`:** `src/palettes.css` içindeki varsayılan gri-yeşil palet renkleriyle (`#486b51` rozet zemini, `#f6f8f5` geometrik `r` akış çizgisi, `#a4c5ac` adaçayı vurgu noktası) sade, küçük boyutlarda ve hem açık hem koyu zeminde okunaklı vektör logo oluşturuldu.
- **`scripts/generate-app-icons.mjs` & üretilen ikonlar:** `public/favicon.svg` kaynağından `public/apple-touch-icon.png` (180×180, opak `#486b51`), `public/icon-192.png` (192×192), `public/icon-512.png` (512×512) ve `public/icon-maskable.png` (512×512, opak `#486b51`) üretildi.
- **`index.html`, `public/manifest.webmanifest`, `public/sw.js`:** Önbellek yenilemesi için ikon referansları `?v=ritim-3` olarak güncellendi.

### 1.3. iPhone Gün Planı Görev Formu ve Diğer Uzun Formlar
- **Kök neden:** `src/mobile-shell.css` içindeki `-webkit-overflow-scrolling: touch` + `overflow-y: auto` iOS Safari'de `.main` üzerinde yeni bir yığınlama bağlamı (*stacking context*) oluşturduğu için `.main` içindeki `BlockDialog` (`.modal-backdrop`) alt gezinme çubuğunun (`.sidebar`) ve `+ Kıvılcım` düğmesinin (`.quick-fab-wrap`) arkasında kalıyordu; ayrıca `Tracker.tsx` içinde `onOpenMode` açık modalı kapatabiliyordu.
- **`src/mobile-shell.css`:**
  - `-webkit-overflow-scrolling: touch` kaldırıldı.
  - `.main` içinde herhangi bir modal/lightbox/aksiyon menüsü (`BlockDialog`, `HabitDialog`, `WeeklyScheduleModal`, `Inventory*`, `WipSwapDialog`, `NotesView` modalları) açıkken `.main` `z-index: 100` üzerine çıkarıldı ve `.sidebar` `z-index: 1; pointer-events: none` ile arkaya alındı.
  - Herhangi bir modal açıkken `.quick-fab-wrap` (`+ Kıvılcım`) gizlendi (`display: none`).
  - Mobilde (≤720px) `.modal-backdrop` ve `.modal` için `env(safe-area-inset-top)` / `env(safe-area-inset-bottom)` boşlukları ile `overscroll-behavior: contain` eklendi; sayfa içi uzun formlar (`AcademicCourseEditor`, `CoursesView`, `MilestoneGoalsSection`, plan araçları vb.) için `.app-shell > .main > .page-content` alt boşluğu `calc(84px + env(safe-area-inset-bottom, 0px))` yapıldı.
- **`src/quick-capture.css`:** Mobil `footer` alt boşluğuna `env(safe-area-inset-bottom, 0px)` eklendi.
- **`src/Tracker.tsx`:** `QuickCapture` `onOpenMode` içinde açık `modal` varsa formun kapatılması engellendi (`if (modal) return;`).

---

## 2. Doğrulama

Bu dalda tüm doğrulama komutları son düzenlemeler sonrasında çalıştırılıp geçmiştir:
- `npm test` → **889 / 889** başarılı (`tests/reading-books.test.mjs`, `tests/app-icons.test.mjs`, `tests/mobile-modal-layout.test.mjs` dahil)
- `npm run test:smoke` → **22 / 22** başarılı
- `npm run build` (`tsc --noEmit && vite build`) → hatasız derlendi

---

## 3. Nasıl Test Edilir?

### Yerel Ön Kontrol (PC)
```powershell
npm run build
npm run dev
```
Tarayıcıda `http://127.0.0.1:5174/onizleme` veya yerel oturum açarak test edebilirsiniz.

### iPhone (Safari & Ana Ekrana Ekle / PWA) Test Adımları
1. **Kitap okuma:**
   - *Günüm* → *Okuma kaydı ekle* açın; daha önce kayıtlı günler varsa son kitabın otomatik geldiğini görün.
   - Alttaki *Önceki kitaplar* çiplerinden birine dokunun veya `X` ile temizleyip yeni kitap adı yazarak kaydedin; sonraki günde son kitabın güncellendiğini doğrulayın.
2. **Gün planı görev formu ve uzun formlar:**
   - *Gün planı* sekmesinde yeni görev ekleyin veya bir bloğu düzenleyin.
   - **Saat belirle** seçeneğini ve **Diğer ayrıntılar** bölümünü açıp en alta kaydırın.
   - **Görevi kaydet** (ve düzenlemede **Kaydı sil**) düğmesinin alt gezinme çubuğu veya `+ Kıvılcım` tarafından kapatılmadığını ve rahatça dokunulabildiğini doğrulayın.
   - Aynı kontrolü *Günüm* → *Kayıt ekle* (*Öğrenme & odak* açık), *Günlük düzenle*, *Hedefleri düzenle* ve *Dersler* / *Akademik durum* içi formlarda da tekrarlayın.
3. **Yeni logo & ikonlar:**
   - Safari sekme simgesini (açık/koyu modda) ve *Paylaş → Ana Ekrana Ekle* önizlemesinde yeni gri-yeşil `r.` ikonunu kontrol edin. (iPhone önbelleği eski ikonu tutarsa Safari geçmişini/web sitesi verisini temizleyip yeniden ekleyin.)

---

## 4. Canlıya Alma (Deploy) Adımları

Ayrıntılı yönerge `docs/DEPLOY.md` içindedir; bu değişiklikte D1 migration yoktur:

1. **Son yerel doğrulama:**
   ```powershell
   npm test
   npm run test:smoke
   npm run build
   ```
2. **Zorunlu yedekler (deploy öncesi):**
   - Uygulama içinden: *Ayarlar → Verilerimi indir* (JSON yedeği).
   - D1 SQL yedeği:
     ```powershell
     npx wrangler d1 export ritim-db --remote --output C:\Projects\ritim-yedekler\ritim-yedek-2026-12-20.sql
     ```
   - R2 medya yedeği (`docs/DEPLOY.md` §2):
     ```powershell
     $env:RITIM_URL='https://ritim-habit-tracker.sotm-proje-merkezi.workers.dev'
     npm run backup:media
     ```
3. **Canlıya çıkış (migration olmadığı için doğrudan deploy):**
   ```powershell
   npm run deploy
   ```
4. **Canlı kontrol ve kayıt:**
   - Canlı adreste giriş yapıp yukarıdaki iPhone testlerini tekrarlayın, ardından çıkan **Version ID** bilgisini `docs/DEPLOY.md` ve `docs/STATUS.md` dosyalarına işleyin ve dalı `main` ile birleştirip pushlayın.
