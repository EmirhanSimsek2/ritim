# PID v3 — Claude Değerlendirmesi (Antigravity taslağına yanıt)

> Tarih: 2026-12-07 · Durum: Değerlendirme, kod veya şema değişikliği yok.
> Kaynak: Antigravity'nin "PID (Ritim) v3 — Büyük Güncelleme İnceleme ve Mimari Tasarım Taslağı" + kullanıcının cevapları.
> Bu belge taslağın yerine geçmez; taslağın üzerine eklenecek kararları ve düzeltmeleri listeler.

## 0. Kodda doğrulanan bulgular

Taslağın kod bulguları doğru:
- Okuma ve uyku hedefleri pasif; `GoalsView.tsx:148` yalnızca "— / 30" yazıyor.
- `COURSES` koda sabit (`src/lib/model.ts:6`) ve 20 dosyada kullanılıyor.
- Uyku içgörüsü kullanıcının hedefi yerine sabit 7 saati kullanıyor (`src/lib/insights.ts:4` `RESTED_SLEEP_HOURS`).
- `PUT /api/state` gövde sınırı 250 KB (`worker/index.ts:64`).
- Tarayıcıdan gelen tüm POST isteklerinde Origin kontrolü var (`worker/index.ts:79`); `/api/quick-notes` bu kontrolden önce, ayrı bir Bearer katmanında.

## 1. Kullanıcının cevapları (bağlayıcı)

| Konu | Cevap |
|---|---|
| Hedeflerim / Alışkanlıklar | **İkisi de kullanılmıyor.** |
| Bileklik | Henüz seçilmedi; satın almadan önce birlikte seçilecek. |
| AGÜ mailleri | Zaten bir Gmail hesabına yönleniyor. |
| Derslerin üstünü çizme | **Yalnızca görsel**: amaç boş vakti görmek. Devamsızlık takibi istenmiyor. |
| Ders fotoğrafları | Sayı belli değil. Kullanıcı dersi genelde anlamıyor; fotoğrafları sonra bir AI ile paylaşıp hocanın notlarına göre öğreniyor. |
| Çizim (Excalidraw) | **Kaldırılacak.** |
| Envanter / Power Studio | Envanter kişisel kalır. **Power Studio ile şimdilik hiçbir bağlantı yok.** |
| AI erişimi önceliği | **Önce PC**, sonra telefon ve tablet. |

## 2. Cevaplara göre taslakta değişenler

### 2.1 Hedef göstergesi küçülür
Kullanılmayan iki özelliğe üç ekranda 7 günlük şerit eklemek gereksiz.
- Gösterge yalnızca **Günüm'deki okuma kartında** olur:
  - **yeşil:** hedef tuttu,
  - **kırmızı:** gün bitti ya da hatırlatma saati geçti ve kayıt yok,
  - arada yalnızca "15 / 30" metni olur; ayrı bir amber anlamı tanımlanmaz.
- Hedeflerim'deki metin satırı aynı rengi kullanabilir. Haftalık bakış şeridi **yok**; kullanıcı özelliği kullanmaya başlarsa ayrıca değerlendirilir.
- Uyku içgörüsü sabit 7 saat yerine `goal.sleepHours` kullanmalı (varsa). Bu işe dokunurken düzeltilir.
- Alışkanlıklar sekmesinin menüden gizlenmesi (veri silinmeden) **kullanıcı kararı bekliyor** (bkz. §6).

### 2.2 Üstü çizme = boş zaman görünümü
İki seviyeli üstü çizme (bu hafta / dönem boyu) kalır. Asıl çıktı şu: Haftalık programda çizili oturumlar **boş zaman** olarak görünmeli. Devamsızlık sayacı, sınır uyarısı ya da yüzde hesabı **yapılmaz**.

### 2.3 Ders fotoğrafları ile MCP birlikte düşünülür
Kullanıcının asıl akışı: Fotoğraf çekilir → sonra AI'ya verilip konu öğrenilir. MCP'ye fotoğraf okuma aracı eklenir (`get_course_photos(course, week)`, MCP image content). Böylece Claude'a "DE 10. hafta fotoğraflarına göre konuyu anlat" denince fotoğraflar PID'den doğrudan alınır, elle indirip yüklemeye gerek kalmaz.

### 2.4 Power Studio
Hiçbir bağlantı, köprü ya da ortak API **yok**. Taslaktaki "Günlük / Okul ve Atölye" menü gruplaması kalabilir; bu yalnızca PID içinde görsel bir düzenleme.

## 3. Taslakta katılmadığım yerler

### 3.1 Okul Mailleri ekranı → önce daha basit yol
Taslaktaki yol (Apps Script → `/api/mail-ingest` → Workers AI ile kategori, önem, özet → ayrı ekran) Gmail'in zaten yaptığını kopyalıyor. Üstelik kişisel maillerin bir kopyasını D1'de biriktiriyor. Workers AI'ın TR/EN karışık maillerde tarih çıkarma doğruluğu denenmedi, ve günlük ücretsiz nöron kotası sesli not yazıya dökme ile ortak.
- **B (önerilen başlangıç):** MCP kurulduktan sonra kullanıcı Claude Pro'nun Gmail bağlayıcısını açar. Haftada bir "AGÜ maillerinden sınav/ödev tarihlerini bul, PID'ye ekle" der. Yeni bir mail hattı, tablo ya da ekran gerekmez.
- **A (taslaktaki hat):** B yetersiz kalırsa yapılır. O zaman yalnızca tarih önerisi çıkarılır. Kategori ve önem işaretlemesi Gmail filtrelerinde kalır; PID'de mail listesi tutulmaz.
- Hangisiyle başlanacağı **kullanıcı kararı bekliyor** (bkz. §6).

### 3.2 MCP Faz 7'de değil, erken gelmeli
"Şemalar sabitlensin" gerekçesi geçerli değil, çünkü MCP araçları fazlarla birlikte büyüyebilir.
- **PC'de OAuth gerekmez:** Claude Code, Antigravity ve Claude Desktop, kapsamlı cihaz anahtarıyla (`Authorization: Bearer`) uzak MCP'ye ya da küçük bir yerel stdio köprü betiği üzerinden bağlanır.
- Mevcut veriler (dersler, sınavlar, notlar, envanter, projeler, uyku) için salt okunur araçlar hemen fayda sağlar.
- claude.ai web/iPhone özel bağlayıcıları için OAuth 2.1 en sona kalır. O zaman `@cloudflare/workers-oauth-provider` değerlendirilir; kendi OAuth uç noktalarımızı yazmak tercih edilmez.
- Yazma araçları yalnızca **ekleme** yapar, mevcut doğrulamalar (Zod, 409, gelecek tarih) aynen uygulanır. Notlarda ya da maillerde bulunabilecek prompt injection'a karşı silme ve toplu güncelleme aracı olmaz.

### 3.3 Google Drive: yapılmaz
R2 (9 GB uygulama sınırı, ~400 KB'lık fotoğrafla on binlerce fotoğraf) + dönem/ders bazlı ZIP indirme yeterli. Drive OAuth'un bakım yükü (Google Cloud projesi, test modunda düşen refresh token) karşılığını vermez.

### 3.4 Tablette çizimin bozulma nedeni
CSS sıfırlamaları tahmini doğrulanmamış bir varsayım. Çizim kaldırılacağı için incelemeye gerek yok.

## 4. Taslakta kaçırılan durumlar

### 4.1 Çizimin kaldırılması
- `public/manifest.webmanifest` içindeki **"Çizim" kısayolu** (`/?hizli=cizim`) ve `public/shortcut-*.svg` / üretilen 96×96 ikonu kaldırılmalı. Ana ekranda kayıtlı eski kısayol bozulmamalı: `?hizli=cizim` gelirse metin notuna düşmeli (`src/lib/quick-capture.ts`).
- Hızlı Not menüsü ("Metin · Ses · Çizim"), komut paleti, not "+ Ekle" menüsü, `DrawingPanel` düzenleme yolu kaldırılır.
- `scripts/sw-plugin.mjs` içindeki `collectHeavyLazyPaths` / `HEAVY_LAZY_ENTRY_RE` (yalnızca DrawingEditor için var) işe yaramayan kod olur. Ya kaldırılmalı ya da sadeleştirilmeli; `tests/sw.test.mjs` buna göre güncellenmeli.
- `scripts/copy-excalidraw-assets.mjs`, `build` betiğindeki çağrısı, `EXCALIDRAW_ASSET_PATH` ve `@excalidraw/excalidraw` bağımlılığı kalkar.
- **Veri:** Not şemasındaki `drawing` alanı (`src/lib/notes.ts:115`) ve yedek içe aktarmadaki kabulü **korunur**. Mevcut SVG önizlemesi zaten Excalidraw'sız bir `<img data:>`. Salt okunur önizleme kalır, yalnızca düzenleyici kalkar. Böylece canlı veride çizimli not olup olmadığını önceden kontrol etmek gerekmez.
- `isBlankNote` içindeki `drawing === null` kontrolü kalır.
- Çizim testlerinin (`tests/drawing.test.mjs` ve ilgili smoke testleri) silinmesi özellik kaldırıldığı için meşru. Commit mesajında açıkça belirtilmeli; diğer testler zayıflatılmamalı.

### 4.2 Eski istemciler ve yedekler
- Son yayında açılış sayfası Cache-First'e geçti (`public/sw.js` `serveAppShell`). Eski sürüm telefonda **daha uzun** yaşayabilir.
- `courses` (ve yeni eklenecek diğer state alanları) olmayan eski bir istemci state gönderirse Worker o alanı **korumalı** (`projects` alanında yapıldığı gibi).
- Eski yedekler yeni alanlar olmadan içe aktarılabilmeli; yeni yedekler bu alanları içermeli.

### 4.3 Dinamik dersler
- Dinamik ders listesi mevcut 6 dersle **aynı kimliklerle** (`de`, `eng`, `prog`, `la`, `na`, `ss`) başlatılır. Böylece `entries[].subject`, `exams[].course`, `goals.courseHours`, `goalHistory` kayıtlarının hiçbiri değişmez, yeniden eşleme gerekmez.
- "Bilinmeyen ders." doğrulaması sabit `COURSES` yerine state'teki ders listesine bakmalı. Bu kontrol hem istemcide hem Worker'da (ortak Zod şemaları) var.
- Geçmiş dönemlerin dersleri silinmez, arşivlenir.
- **Verinin yeri:** Dersler, dönemler, haftalık program ve üstü çizme işaretleri küçük veri (dönem başına onlarca KB). **State içinde kalır**; çevrimdışı okuma ve 409 kilidi hazır gelir. Fotoğraflar, push abonelikleri ve (A seçilirse) mail önerileri **ayrı D1 tablolarına** gider.
- Program yükleme önce elle yapılan bir formla gelir. PDF ya da ekran görüntüsünden AI ile içe aktarma isteğe bağlı bir ek. Mevcut `inventory-ai.ts` yolu ve kullanıcının tarayıcıdaki anahtarı kullanılabilir; ayrıca MCP üzerinden Claude da ekleyebilir.

### 4.4 Cihaz anahtarı kapsamı
Mevcut anahtar yalnızca not ekleyebiliyor. Uyku senkronu ve MCP için kapsam gerekir (`quick-note`, `sleep-sync`, `mcp-read`, `mcp-append` gibi). Bu büyük ihtimalle `0008` migration'ında `device_tokens` tablosuna kapsam sütunu eklemeyi gerektirir. Taslaktaki "migrasyon gerekmez" ifadesi bu açıdan yeniden kontrol edilmeli.

### 4.5 Bildirimler
- Cron Trigger UTC ile çalışır; "bugün" Europe/Istanbul'a göre hesaplanmalı (UTC+3, yaz saati yok).
- Push servisi 404 ya da 410 Gone dönerse abonelik silinir. Çıkışta abonelik iptal edilir (çıkış artık `Clear-Site-Data` gönderiyor).
- Birden çok cihaz = birden çok abonelik.
- iOS'un aboneliği düşürmesine karşı her açılışta `pushManager.getSubscription()` kontrolü + sessiz yeniden kayıt yeterli. **İkinci kanal (Telegram/ntfy) yok.**
- Şifreleme bağımlılıksız Web Crypto ile yazılır (VAPID ES256 + RFC 8291 aes128gcm). RFC 8291'deki örnek değerler birim testi olarak kullanılır.
- PC'de Zen tarayıcısı kapalıyken bildirim gelmez. PID Kıvılcım tepsi bildirimi **kullanıcı kararı bekliyor** (bkz. §6).
- "Önemli AGÜ maili anında bildirim" yalnızca A hattı seçilirse gelir. B ile başlanırsa yok.

### 4.6 Ders fotoğrafları
- İstemcide canvas ile yeniden sıkıştırma EXIF'i siler (konum bilgisi de gider, iyi). Ama otomatik ders/hafta önerisi **çekim zamanına** göre yapılmalı. Galeriden sonradan yüklenen fotoğrafta `DateTimeOriginal`, EXIF silinmeden önce okunmalı; yoksa yükleme zamanı kullanılır ve öneri elle düzeltilebilir.
- HEIC ve EXIF yönü (orientation) ele alınmalı. `downscaleImage` zaten var, yeniden kullanılır.
- `<input capture="environment">` her açılışta **tek** fotoğraf çeker; arka arkaya çok slayt için yorucu. Uygulama içi kamera (`getUserMedia`) için `public/_headers` içinde `camera=()` → `camera=(self)` gerekir. **Kullanıcı kararı bekliyor** (bkz. §6).
- Envanterdeki mevcut eklerde `capture` bilerek kaldırılmıştı (PROJE_DURUMU §9.1). Bu karar ders fotoğrafları için ayrı bir düğmeyle geçersiz kalabilir, ama ekler aynı kalır.

### 4.7 Uyku senkronu
Taslaktaki öneriler doğru: günde birkaç tetikleme ve idempotent `POST /api/sleep-sync`, elle girilmiş kayıt ezilmez. Ek olarak:
- Kestirmeler'de "uygulama kapanınca" (bileklik uygulaması) tetikleyicisi kullanılabilir.
- iPhone kilitliyken Sağlık verisi okunamaz. Otomasyon telefonun açık olduğu bir anda çalışmalı.
- Bileklik takılmayan gece boş kayıt yazılmaz. Gün içi kestirme ve parçalı uyku için kural belirlenir; mevcut `sleepDate` ve `getSleepError` kurallarına uyulur.
- Bileklik seçim kriteri: Apple Sağlık'a uyku evrelerini (Sleep Analysis) yazması. Model seçimi satın alma zamanında güncel bilgiyle yapılır.

## 5. Önerilen faz sırası

| Faz | Kapsam | Migration | Gerekçe |
|---|---|---|---|
| 1 | Çizimi kaldırma (§4.1) + Günüm okuma göstergesi (§2.1) + (karar olursa) Alışkanlıklar'ı gizleme | Yok | Küçük iş, paketi küçültür, risk düşük |
| 2 | Dinamik dersler + akademik takvim + haftalık program + iki seviyeli üstü çizme / boş zaman görünümü | Yok (state) | Fotoğraf ve hatırlatmaların temeli |
| 3 | MCP — PC, Bearer kapsamlı anahtar, salt okunur + dar kapsamlı ekleme | `0008` (anahtar kapsamı) | Hemen fayda; mail için B'yi mümkün kılar |
| 4 | Ders fotoğrafları (R2, otomatik ders/hafta önerisi, ZIP indirme) + MCP fotoğraf aracı | `0009` (fotoğraf tablosu) | Kullanıcının "AI'dan öğrenme" akışı |
| 5 | Web Push + Cron: okuma hatırlatması + yaklaşan sınav | `0010` (push abonelikleri) | — |
| 6 | Uyku senkronu (Apple Sağlık → Kestirmeler → `/api/sleep-sync`) | Kapsam (Faz 3'te) | Bileklik alınınca |
| 7 | Telefon/tablet için MCP OAuth; gerekirse mail A hattı | Gerekirse | En pahalı ve en belirsiz işler en sonda |

Her fazda geçerli: Yeni görünümler `React.lazy` ile yüklenir, ilk paket (~192 kB gzip) şişmez. Her faz ayrı yayınlanır, yayından önce yedek alınır, yayın kaydı tutulur (`docs/CANLIYA_CIKIS.md`).

## 6. Kullanıcı kararı bekleyen sorular

1. **Alışkanlıklar** sekmesi menüden gizlensin mi? (Veri silinmez.)
2. **Mail:** B ile mi başlanacak (Claude + Gmail bağlayıcısı + PID MCP, istendiğinde), yoksa doğrudan otomatik A hattı mı?
3. **Ders fotoğrafı:** Derste genelde tek fotoğraf mı, arka arkaya çok mu çekiliyor? Çoksa uygulama içi kamera ve `camera=(self)` gerekir.
4. **PC bildirimi:** Zen açıkken gelmesi yeterli mi, yoksa tarayıcı kapalıyken de PID Kıvılcım tepsiden bildirim göstersin mi? (Ek iş.)

## 7. Antigravity'den beklenen

- Bu belgeyi taslakla birleştirip §6'daki kararlar gelince güncel bir plan çıkarmak.
- Faz 1 için ayrıntılı görev listesi: dokunulacak dosyalar, kaldırılacak/güncellenecek testler, kabul ölçütleri. Uygulamaya **kullanıcı onayından sonra** geçilir.
- Katılmadığın bir madde varsa gerekçesiyle yazman yeterli; iki görüş yan yana konup kullanıcıyla netleştirilecek.
