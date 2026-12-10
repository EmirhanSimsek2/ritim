# Notlar & Fikirler, Sesli Not, Çizim, Medya, Offline PWA ve TR/EN — Teknik Şartname

> Bu belge eski görev kuyruğunun (`docs/archive/TASKS_ARSIV.md`) ayrıntısıdır. Her görev yalnızca atıf yaptığı bölümü (§) uygular.
> Kapsam dışına çıkma; şartnamede olmayan bir karar gerekiyorsa `docs/STATUS.md` → "Open questions"a yaz.

## §0 Değişmez kurallar (her görevde geçerli)

1. **Canlı veri var.** `wrangler deploy`, `--remote`, `wrangler secret put`, uzak R2 komutları yasak; script'lere de eklenmez.
2. **Sıfır regresyon.** Mevcut 107 test silinmez/zayıflatılmaz. `PUT /api/state` + HTTP 409 revizyon kilidi, gelecek tarih
   korumaları, uyku doğrulaması ve parçalı yedekleme davranışı aynen kalır.
3. **Mevcut migrasyonlar (`0001`, `0002`) düzenlenmez**; yeni şema yalnızca `migrations/0003_notes.sql` (ve gerekirse `0004_…`).
4. **Stil:** Tailwind yok. Yeni CSS dosyaları `src/notes.css` vb.; renkler yalnızca palet değişkenleriyle
   (`--bg --paper --sidebar --ink --muted --line --green --accent-ink --light --field-bg --accent-line --accent-hover --ring`).
   Sabit hex renk yazma (ders renkleri `COURSES[].color` ve proje alanı rengi hariç). 6 palet × açık/koyu/sistem tema elle kontrol edilir.
5. **Paylaşılan doğrulama:** Zod şemaları `src/lib/*.ts` içinde, hem istemci hem Worker aynı şemayı kullanır.
   Testler Node yerleşik koşucusuyla (`node --experimental-strip-types --test`), `.ts` uzantılı importlarla yazılır.
6. **Yeni paket** yalnızca `package.json`'a **tam sürümle** eklenir (`npm install` kullanıcı onayıyla çalıştırılır). Postinstall isteyen paketten kaçın.
7. **Gizlilik:** AI API anahtarları yalnızca kullanıcının cihazında (localStorage) durur; sunucuya, yedeğe, loga gitmez.
8. **Büyük bağımlılıklar tembel yüklenir** (`React.lazy` / dinamik `import()`): Excalidraw, TipTap kod renklendirme dilleri.
   İlk açılış paketi (index-*.js) için **uyarı eşiği**: gzip ~163 kB (v2.8.0'daki 123 kB + 40 kB). Bu katı bir kural değildir;
   aşılırsa görev başarısız sayılmaz, faz sonu raporunda gerekçesiyle belirtilir ve karar kullanıcıya bırakılır.
   Yalnızca belirli bir sekmede gereken kod o sekme açılınca yüklenmelidir.

## §1 Veri modeli (`src/lib/notes.ts`)

### §1.1 Not
```ts
noteSchema = {
  id: string(1..100), version: int>=1,          // iyimser kilit: her başarılı yazmada +1
  createdAt: number, updatedAt: number,          // epoch ms
  kind: 'note' | 'idea' | 'lab',                 // normal not / proje fikri / ders-lab notu
  title: string(0..200),
  doc: TipTap JSON (z.unknown, JSON boyutu ≤ 400 kB), text: string(0..200000)  // text = doc'tan türetilmiş düz metin (arama/özet)
  space: null | { type: 'course', id: COURSES[].id } | { type: 'project', id: string },
  inbox: boolean,                                // hızlı yakalananlar true; bir alana taşınınca false
  tags: string[] (≤30, her biri ≤40, küçük harf, '#' olmadan, tekrar yok),
  stage: 'idea'|'research'|'design'|'prototype'|'done' | null,   // yalnız kind='idea'
  priority: 'low'|'medium'|'high' | null,
  pinned: boolean, archived: boolean,
  bom: { id, part: string(1..120), qty: int 1..100000, done: boolean, note: string(0..200) }[] (≤200),
  links: { id, label: string(0..120), url: https URL (≤500), kind: 'datasheet'|'github'|'other' }[] (≤50),
  media: { id, kind: 'audio'|'image'|'pdf', mime, bytes, name: string(0..120), createdAt,
           transcript?: string(0..50000), summary?: string[] (≤5, her biri ≤300) }[] (≤50),
  drawing: null | { updatedAt: number, svg: string (≤300 kB, yalnız <svg> kökü) }   // sahne JSON'ı ayrı saklanır (§2.1)
}
```
- `parseInlineTags(text)` `#etiket` (Türkçe harfler dahil `[\p{L}\p{N}_-]`) ayrıştırır; kod bloklarındaki `#include` gibi ifadeleri saymaz.
- `noteText(doc)` TipTap JSON'dan düz metin çıkarır (saf fonksiyon, testli).

### §1.2 Proje alanı
`projectSpaceSchema = { id, name: string(1..60), code: string(1..12), color: '#rrggbb', archived: boolean }`.
Proje alanları küçük olduğundan mevcut durum yapılandırmasına eklenir: `stateSchema.projectSpaces` (≤100, `default([])`).
Böylece mevcut `PUT /api/state` + 409 + yedek akışından otomatik geçer. **Eski istemciler alanı göndermezse silinmez**
(Worker, `config.projectSpaces` yoksa D1'deki değeri korur — `blocks/planMoves/learnings` için yapılan korumanın aynısı).

### §1.3 Arama normalizasyonu (`src/lib/search.ts`)
`foldTr(s)`: `toLocaleLowerCase('tr')` → `ç→c ğ→g ı→i i̇→i ö→o ş→s ü→u` → NFD + birleşik işaretleri sil → boşlukları sadeleştir.
`matchesQuery(note, q)`: sorgu kelimelerinin **hepsi** başlık + text + etiketler + BOM parça/not + link etiketi + transkript +
özet birleşiminde geçmeli. Testler: `islemci→İşlemci`, `guc→Güç`, `cizim→Çizim`, `sema→Şema`, `seme→Şema`
(son durum için tek harf hatasına izin veren basit kural: uzunluğu ≥4 olan kelimede 1 harf farkı — Levenshtein ≤1).

## §2 Depolama (D1 + R2) ve API

### §2.1 `migrations/0003_notes.sql`
```sql
CREATE TABLE notes(id TEXT PRIMARY KEY, version INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0, payload TEXT NOT NULL, scene TEXT);       -- scene = Excalidraw JSON (≤1.5 MB)
CREATE INDEX notes_updated ON notes(updated_at);
CREATE TABLE media(id TEXT PRIMARY KEY, note_id TEXT NOT NULL, kind TEXT NOT NULL, mime TEXT NOT NULL,
  bytes INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX media_note ON media(note_id);
ALTER TABLE import_jobs ADD COLUMN notes_count INTEGER NOT NULL DEFAULT 0;
CREATE TABLE import_notes(job TEXT NOT NULL REFERENCES import_jobs(id) ON DELETE CASCADE, id TEXT NOT NULL,
  payload TEXT NOT NULL, scene TEXT, PRIMARY KEY(job,id));
```
`tests/helpers/sqlite-d1.mjs` migrasyon listesine `0003_notes.sql` eklenir.

### §2.2 Not uçları (`worker/notes.ts`, `worker/index.ts` yalnızca yönlendirir)
Hepsi oturum ister; GET dışı istekler mevcut same-origin kontrolünden geçer. Yanıtlar `reply()` ile (`no-store`).
| Uç | Davranış |
|---|---|
| `GET /api/notes?since=<ms>` | `scene` hariç notlar (arşiv dahil), `updated_at>since`; en fazla 500 + `more` imleci |
| `GET /api/notes/:id/scene` | Tek notun çizim sahnesi |
| `PUT /api/notes/:id` | Gövde `{ baseVersion, note, scene? }` (≤1.8 MB). `baseVersion=0` → yalnız yoksa ekle. Aksi halde `WHERE version=?` ile güncelle; tutmazsa **409** + sunucudaki güncel not. Başarıda `version+1` döner |
| `DELETE /api/notes/:id?baseVersion=n` | Not + bağlı `media` satırları + R2 nesneleri silinir; sürüm tutmazsa 409 |
Doğrulama hatası 400, boyut 413. Hata gövdesi `{ error: <Türkçe metin>, code: <makine kodu> }` (§6.3).

### §2.3 Medya uçları (`worker/media.ts`, R2 binding `MEDIA`)
- `PUT /api/media/:id?note=<noteId>&kind=audio|image|pdf&name=…` — ham gövde. `id` `^[a-z0-9-]{8,64}$`.
  MIME beyaz listesi: `audio/webm audio/ogg audio/mp4 audio/mpeg audio/wav image/jpeg image/png image/webp application/pdf`
  (parametreli `audio/webm;codecs=opus` kabul). Sınır: ses 25 MB, görsel 10 MB, PDF 20 MB → 413.
  İlk baytlar (magic number) MIME ile uyuşmalı (webm `1A45DFA3`, ogg `OggS`, png, jpeg `FFD8FF`, webp `RIFF…WEBP`, pdf `%PDF`, mp4 `ftyp`).
  Not yoksa 404. Aynı id ikinci kez yüklenirse üzerine yazmaz (409) → istemci yeniden denemesi idempotent olsun diye
  aynı içerik boyutu eşleşiyorsa 200 döner.
- `GET /api/media/:id` — oturum ister; `Content-Type` = kayıtlı MIME, `Content-Disposition: inline; filename*=…`,
  `Cache-Control: private, max-age=31536000, immutable`, `X-Content-Type-Options: nosniff`, PDF/SVG için
  `Content-Security-Policy: sandbox`. `Range` isteği desteklenir (ses ileri sarma).
- `DELETE /api/media/:id` — R2 + D1 satırı.
- `MEDIA` binding yoksa (yerel/eski kurulum) medya uçları **503 `{code:'media_unavailable'}`** döner; metin notları çalışmaya devam eder.
- `wrangler.example.jsonc`: `"r2_buckets": [{ "binding": "MEDIA", "bucket_name": "ritim-media" }]` ve isteğe bağlı `"ai": { "binding": "AI" }`.

### §2.4 Test taklitleri
`tests/helpers/memory-r2.mjs`: `put(key, body, {httpMetadata})`, `get(key, {range})`, `head`, `delete` — gerçek R2 API
biçimini (`R2Object.body`, `.size`, `.httpMetadata`, `writeHttpMetadata(headers)`) taklit eder; bayt sınırı ve çağrı sayacı tutar.
Worker testleri: yetkisiz erişim 401, yabancı Origin 403, MIME/magic uyuşmazlığı 415, boyut 413, not silinince medya silinir.

## §3 Yedekleme ve önizleme

### §3.1 Dışa aktarım
JSON yedeği yeni alanlar alır: `notes: Note[]` (sahne dahil, `scene` alanı), `projectSpaces` (zaten state içinde).
**Medya ikili verisi yedeğe girmez**; yedek `media` meta verisini tutar ve dışa aktarım ekranında
"Ses/fotoğraf/PDF dosyaları yedeğe dahil değil" uyarısı gösterilir. Eski (notsuz) yedekler aynen içe aktarılabilir.

### §3.2 Parçalı içe aktarım
`src/lib/import-backup.ts` notları `importChunks` ile (tek kayıt ≤ 220 kB; büyük sahneli not ayrı parça) böler;
`/api/import/notes` aşaması `import_notes`'a yazar; onayda canlı `notes` tablosu da **aynı atomik batch** içinde değiştirilir.
Mevcut `maxQueries` bütçe testleri genişletilir; 50 çağrı sınırı aşılmaz. Sahnesi 220 kB'ı aşan not için sahne
ayrı bir `PUT /api/notes/:id` ile sonradan yazılır (içe aktarım raporunda belirtilir).

### §3.3 `/onizleme` (`src/lib/demo.ts`)
Giriş yapmadan, tamamen bellek içi: 1 proje alanı ("Akıllı Sera", kod `SERA`), 2 proje fikri (ESP32 sera sulama — BOM 6 kalem,
datasheet + GitHub linki, aşama `prototype`; STM32 osiloskop — aşama `research`), 1 "Signals and Systems" lab notu, 1 gelen kutusu notu.
Demo modunda ağ çağrısı yapılmaz; medya/AI butonları "önizlemede kapalı" açıklamasıyla devre dışıdır.

## §4 Arayüz

### §4.1 Kabuk ve hata dayanıklılığı
- `src/components/ErrorBoundary.tsx`: kök bileşeni (`main.tsx`) sarar. Yedek ekran: kısa açıklama, "Yeniden yükle" düğmesi,
  "Kayıtların sunucuda güvende; yeniden yüklemek onları silmez." güvencesi, hata ayrıntısı katlanır alanda.
  Notlar sekmesi ayrıca kendi sınırına sahiptir (editör çökerse uygulamanın geri kalanı yaşar).
- `npm run test:smoke`: `vite build --ssr` ile `tests/smoke/entry.tsx` paketlenir; `happy-dom` ortamında `/onizleme`
  rotası `createRoot` ile **gerçekten mount edilir**, effect'ler çalışır; sekmelerin göründüğü, ErrorBoundary yedek ekranının
  görünmediği ve konsola hata yazılmadığı doğrulanır. Her yeni sekme smoke testine eklenir.

### §4.2 Notlar & Fikirler sekmesi (`src/notes/`)
> **2026-12-05: arayüz §9.1 ile sadeleştirildi** (Fikir Panosu, aşama, tür, BOM ve link düzenleyicisi arayüzden kalktı; veri modeli korunur).
- `NAV_ITEMS`'a `{ id: 'notes', label: 'Notlar & Fikirler', icon: NotebookPen }` (Hedeflerim'den sonra). URL: `?bolum=notlar`.
- Görünümler: **Gelen Kutusu** · **Tümü** · **Alanlar** (ders + proje alanları, renk noktasıyla) · **Fikir Panosu** (aşama sütunları,
  sürükle-bırak + klavyeyle aşama değiştirme butonları) · **Arşiv**. Filtre: etiket, öncelik, tür.
- Not listesi sanal kaydırma gerektirmez (≤ ~2000 not); arama §1.3 ile.
- Not ayrıntısı: başlık, editör (§4.4), sağ panel/alt sekme: Alan seçimi, etiketler, aşama, öncelik, **BOM kontrol listesi**
  (adet, tamamlandı kutusu), **Linkler** (yalnız https, `rel="noopener noreferrer"`), Ekler (§5), Çizim (§5.1).
- Proje alanı yönetimi Ayarlar'da değil Notlar sekmesinde ("Alanı düzenle": ad, kısa kod, palet uyumlu renk seçenekleri).

### §4.3 Hızlı yakalama
- Tüm sekmelerde sabit "+ Hızlı Not" düğmesi (mobilde sağ alt, alt gezinmeyle çakışmaz; masaüstünde sağ alt).
  Menü: Metin · Ses · Çizim. Metin notu tek alanlı açılır, `Enter` kaydeder, `#etiket` ayrıştırılır, `inbox=true`.
- Kısayollar: `Alt+N` hızlı not, `Ctrl+K` / `⌘K` komut paleti (sekmelere git, not ara, yeni not/ses/çizim).
  Metin alanında yazarken kısayollar tetiklenmez (yalnız `Ctrl+K` istisna). Erişilebilirlik: `role="dialog"`, odak tuzağı, `Esc`.
- `?hizli=not|ses|cizim` URL parametresi açılışta ilgili yakalamayı açar, sonra parametre `history.replaceState` ile silinir.

### §4.4 Editör (TipTap)
- Paketler: `@tiptap/react`, `@tiptap/pm`, `@tiptap/starter-kit`, görev listesi uzantıları, `@tiptap/extension-code-block-lowlight`,
  `lowlight` (ESM). Diller: `lowlight` `common` içindeki cpp/c/python/arduino/bash + yalnızca MATLAB için
  `highlight.js/es/languages/matlab.js` (ESM yolu). **`highlight.js/lib/...` (CommonJS) import etme.**
  Editör bileşeni `React.lazy` ile Notlar sekmesi açılınca yüklenir.
- Araç çubuğu: H1–H3, kalın/italik, madde/numara/görev listesi, satır içi kod, kod bloğu (dil seçimli). Klavye: TipTap varsayılanları.
- Kaydetme: 800 ms debounce + sayfa gizlenince anında; 409'da kullanıcıya "Bu not başka cihazda değişti" + "Sunucudakini al" /
  "Benimkini kopya olarak sakla" seçenekleri (veri kaybı yok).

### §4.5 Şablonlar (`src/lib/note-templates.ts`)
> **2026-12-05: şablonlar arayüzden kaldırıldı (§9.1);** `note-templates.ts` ve testleri kod tabanında kalır.
Normal not boş açılır. Tek tık: **Proje Fikri** (kind=idea, stage=idea; başlıklar: Amaç, MCU/Platform, Güç, Malzeme (BOM'a
5 boş kalem), Datasheet/GitHub linkleri, Riskler) · **Ders / Lab Notu** (kind=lab; Hafta/Konu, Özet, Formüller, Ödevler görev listesi;
aktif ders seçiliyse alan otomatik o ders). Şablon mevcut içeriğin üzerine yazmaz; boş değilse sona ekler.

### §4.6 Dışa aktarım
- `noteToMarkdown(note)` (saf fonksiyon, testli): başlık, ön bilgi (alan, etiketler, aşama, öncelik), gövde (başlıklar, listeler,
  görev kutuları `- [ ]`, kod blokları dil etiketiyle), BOM tablosu, linkler, transkriptler. Dosya adı `ritim-not-<başlık-slug>.md`.
- Yazdır/PDF: `@media print` — gezinme, düğmeler, hızlı not düğmesi gizlenir; açık zemin, siyah metin, kod blokları kırılabilir.

## §5 Çizim, ekler, sesli not, AI

### §5.1 Excalidraw
- `@excalidraw/excalidraw` yalnızca `React.lazy` ile çizim açılınca yüklenir. Font/asset'ler **kendi alan adımızdan** sunulur
  (`window.EXCALIDRAW_ASSET_PATH = '/excalidraw-assets/'`; build sırasında paket içinden `dist/excalidraw-assets/`'e kopyalanır).
  CDN'den font/script yüklenmez.
- Tam ekran düzenleme (tablet: kalem/parmak serbest çizim, şekiller, ok/blok diyagram). Kaydet → sahne JSON (`scene`) +
  `exportToSvg` önizleme (`drawing.svg`); not listesinde ve ayrıntıda SVG `<img src="data:image/svg+xml;…">` olarak gösterilir.
- Sahne 1.5 MB'ı aşarsa (gömülü görseller) kaydetmeden önce uyarı; gömülü görseller yerine Ekler kullanılmasını öner.

### §5.2 Fotoğraf / PDF ekleri
`<input type="file" accept="image/*,application/pdf" capture="environment">` (telefonda kamera). Görseller istemcide
en uzun kenar 2560 px, JPEG/WebP ≈0.85'e küçültülür. Yükleme §2.3; önizleme küçük resim, PDF için ikon + "Aç".

### §5.3 Sesli not
- Tek dokunuşla kayıt: `MediaRecorder`; MIME seçimi `isTypeSupported` ile sırayla `audio/webm;codecs=opus` → `audio/ogg;codecs=opus`
  → `audio/mp4` (Safari). Kayıt göstergesi + süre, en fazla 15 dk. Faz 3'te klip bitince yüklenir; yükleme başarısızsa
  bellekte tutulup "Yeniden dene" gösterilir. Faz 4'te aynı akış **önce IndexedDB'ye yazıp outbox ile yükleyecek** şekilde
  §7.2/§7.3'e bağlanır (sekme kapansa da klip kaybolmaz). Yükleme kodu bu geçişe uygun tek bir `uploadMedia()` fonksiyonunda toplanır.
- Canlı dikte/konuşma tanıma **eklenmez** (telefon klavyesinde zaten var).
- Oynatıcı: `<audio controls preload="metadata">`, kaynak yüklenmemişse yerel `blob:` URL, yüklendiyse `/api/media/:id`.
- `public/_headers`: `Permissions-Policy` içinde `microphone=(self)` (şu an `microphone=()` kaydı engelliyor). `camera=()` kalır.

### §5.4 AI transkripsiyon ve özet (isteğe bağlı)
- Seçenek A — **Workers AI**: `POST /api/media/:id/transcribe` → R2'den sesi okur, `@cf/openai/whisper-large-v3-turbo`,
  ardından `@cf/meta/llama-3.1-8b-instruct` ile 2–3 maddelik Türkçe/İngilizce (arayüz diline göre) özet. Sonuç nota yazılır.
  `AI` binding yoksa **501 `{code:'ai_unavailable'}`**. Ses 25 MB'tan büyükse 413. Günlük kota hatası → 429 `{code:'ai_quota'}`.
- Seçenek B — **Kullanıcının kendi anahtarı** (Ayarlar → "AI yazıya dökme"): sağlayıcı `gemini` veya `groq`, anahtar yalnız
  `localStorage`'da. İstek **tarayıcıdan doğrudan** sağlayıcıya gider (Gemini: `generativelanguage.googleapis.com`,
  Groq: `api.groq.com` — Whisper + Llama). Anahtar hiçbir zaman Worker'a/yedeğe gitmez; "Anahtarı sil" düğmesi.
- Sıra: kullanıcı seçimi > Workers AI > yok. Hiçbiri yoksa "Yazıya dök" düğmesi Ayarlar'a yönlendiren açıklama gösterir;
  kayıt/oynatma etkilenmez.
- Sağlayıcı istemcisi `src/lib/transcribe.ts` içinde, `fetch` enjekte edilebilir (testte sahte yanıtlar).

### §5.5 CSP (`public/_headers`)
Hedef (yalnızca gerekenler; gerekçesi dosyada yorum satırı olarak):
```
default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:;
media-src 'self' blob:; font-src 'self' data:; worker-src 'self' blob:; manifest-src 'self';
connect-src 'self' https://generativelanguage.googleapis.com https://api.groq.com;
object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'
```
`unsafe-eval` eklenmez. Excalidraw `unsafe-eval` isterse bu bir hata olarak raporlanır, CSP gevşetilmez.
Bir test `_headers` dosyasını ayrıştırıp bu yönergeleri ve yasakları (`unsafe-eval`, `*`) doğrular.

## §6 i18n

### §6.1 Altyapı
Kütüphanesiz: `src/i18n/index.ts` (`LocaleProvider`, `useT()`, `t(key, params)`), `src/i18n/tr.ts` (kaynak),
`src/i18n/en.ts` (`satisfies Record<keyof typeof tr, string>` → eksik anahtar derleme hatası). Varsayılan `tr`.
Tercih `localStorage('ritim-locale')` + `document.documentElement.lang`; `public/theme.js` gibi boyamadan önce uygulanır.
Tarih/sayı biçimleri `Intl` ile seçili dile göre (`formatDate` bir `locale` parametresi alır, varsayılan `tr-TR` → mevcut testler aynen geçer).

### §6.2 Kapsam
Giriş ekranı, tüm mevcut sekmeler, modallar, toast/hata mesajları, boş durumlar, Notlar modülü, hızlı yakalama, komut paleti,
manifest dışındaki tüm görünür metinler. Ders adları (`COURSES`) zaten İngilizce özel adlardır, çevrilmez.
Bir test `tr` ve `en` anahtar kümelerinin eşit olduğunu ve `en` değerlerinde Türkçe karakter (`çğıöşüİ`) kalmadığını doğrular.

### §6.3 Sunucu hataları
Worker yanıtları mevcut `error` metnini korur ve `code` ekler (ör. `revision_conflict`, `session_expired`, `too_large`,
`future_date`, `media_unavailable`). İstemci `en` iken `code`'u çevirir; `code` yoksa genel çeviriye düşer.
Mevcut testlerdeki `error` metin beklentileri bozulmaz.

## §7 Offline PWA

### §7.1 Service Worker (`public/sw.js` + küçük Vite eklentisi)
- Bağımlılıksız: build sonunda (`closeBundle`) `dist/` içindeki hash'li asset listesiyle `sw.js` üretilir (önbellek adı = içerik hash'i).
- Strateji: uygulama kabuğu (index.html, JS/CSS, ikonlar, fontlar) **önbellekten, arka planda yenile**; `/api/*` **asla**
  SW önbelleğine alınmaz; `/api/media/:id` GET için çevrimdışı yedek yok (IndexedDB'deki yerel kopya kullanılır).
- Yeni sürüm: "Yeni sürüm hazır — yenile" bildirimi (zorla `skipWaiting` yok; açık düzenleme kaybolmasın).
- Kayıt yalnızca üretim derlemesinde ve `location.protocol === 'https:'` ya da `localhost` iken.

### §7.2 IndexedDB katmanı (`src/lib/local-db.ts`)
- Veritabanı `ritim-local`, sürümlü şema (`DB_VERSION` + sıralı `upgrade` adımları). Depolar: `state-cache` (son senkron durum +
  revizyon), `notes` (yerel kopya + `dirty` bayrağı), `scenes`, `media-blobs` (yüklenmemiş/önbelleğe alınmış ikili veri),
  `outbox` (sıralı işlem kuyruğu: `note-put`, `note-delete`, `media-put`, `media-delete`, `transcribe`).
- **Savunmacılık:** her sorgu `safe()` sarmalayıcısından geçer; `NotFoundError`/`SchemaError`/`VersionError`/`QuotaExceededError`/
  özel modda IDB yokluğu ekranı düşürmez → bellek içi yedeğe geçer ve kullanıcıya tek seferlik uyarı gösterir. Eksik depo/indeks
  tespit edilirse veritabanı yedeklenip (notlar JSON olarak indirilebilir) yeniden kurulur. Birim testleri `fake-indexeddb` ile.
- Çıkış yapınca (`/api/logout`) yerel veritabanı silinir (paylaşılan cihaz gizliliği); kuyrukta gönderilmemiş iş varsa önce uyarır.

### §7.3 Senkronizasyon
- Notlar ve medya **çevrimdışı yazılabilir**: işlem önce IndexedDB + outbox'a, `online` olayında / 30 sn'de bir / uygulama açılışında
  sırayla gönderilir. Üstel geri çekilme; 409'da §4.4'teki çakışma akışı; 401'de oturum yenilenene kadar kuyruk bekler.
- **Mevcut sekmeler (Günüm, Gün planı, Alışkanlıklar…) çevrimdışıyken yalnızca okunur:** son başarılı `GET /api/state` yanıtı
  `state-cache`'ten gösterilir, üstte "Çevrimdışı — son senkron: <saat>" bandı; düzenleme kontrolleri devre dışı.
  `PUT /api/state` ve 409 akışı **değişmez**; çevrimdışı durum değişikliği kuyruğa alınmaz.

### §7.4 Manifest kısayolları
`public/manifest.webmanifest` → `shortcuts`: "Hızlı not" `/?hizli=not`, "Sesli not" `/?hizli=ses`, "Çizim" `/?hizli=cizim`
(her biri 96×96 ikonlu; mevcut ikon üretim betiği genişletilir veya SVG'den PNG üretilir). Giriş yapılmamışsa önce giriş,
sonra parametre korunarak yakalama açılır.

## §8 Doğrulama ve canlıya çıkış hazırlığı
- Her faz sonunda: `npm test`, `npm run test:smoke`, `npm run build` yeşil; bundle boyutu raporu (§0.8).
- Yerel uçtan uca: `wrangler.jsonc` (gitignore'da) yerel kimliklerle, `wrangler d1 migrations apply ritim-db --local`,
  `npm run dev` (yerel D1 + yerel R2 simülasyonu); giriş → not oluştur → ses yükle → çevrimdışı → tekrar çevrimiçi senkron.
- `docs/ARCHITECTURE.md` ve `README.md` (yalnızca ilgili bölümler eklenerek) güncellenir; canlıya çıkış komutları
  `docs/CANLIYA_CIKIS.md` içinde **sırayla ve elle çalıştırılmak üzere** listelenir (bu oturumda çalıştırılmaz).

## §9 Faz 3b kararları (kullanıcı, 2026-12-05)
Kullanıcı geri bildirimi: Notlar sekmesi "çok karmaşık, neyin ne olduğu anlaşılmıyor, göz yoruyor". Kararlar:

### §9.1 Sade not defteri (Notlar & Fikirler sekmesi)
- **Kalanlar:** not, düzenlenebilir başlık, metin (TipTap), etiketler, ders/proje alanı, öncelik, sabitleme, arşiv, ekler/çizim/ses, .md indir, yazdır.
- **Arayüzden kalkanlar:** Fikir Panosu ve aşamalar, not türü (Not/Fikir/Lab), şablon düğmeleri ve "Şablon ekle" çubuğu,
  BOM ve Bağlantılar düzenleyicisi. **Veri modeli, API, yedek ve .md dışa aktarım alanları korunur** (eski veri bozulmaz;
  `board.ts`, `note-templates.ts` ve şema testleri silinmez). Yeni notlar `kind='note'` ile oluşur.
- **Düzen:** masaüstünde iki sütun (solda arama + liste, sağda not); dar ekranda liste → not (geri düğmesi).
  Görünümler tek segment: **Tümü · Gelen Kutusu · Arşiv**. Alan filtresi ve öncelik filtresi küçük açılır menüler;
  proje alanı yönetimi ("Alanları düzenle") alan menüsünün içinde. Ayrı etiket çubuğu yok: karttaki/nottaki etikete tıklamak filtreler.
- **Liste kartı:** başlık (yoksa metnin ilk satırı, o da yoksa "Başlıksız not"), tek satır düz metin önizleme (başlık satırları ve
  boş şablon başlıkları hariç), sağda tarih; altta yalnızca alan noktası, yüksek/orta öncelik ve etiketler. Tür rozeti yok.
- **Not ayrıntısı:** büyük, çerçevesiz, düzenlenebilir başlık (editörle **aynı** kaydedici/debounce/sürüm kilidi — ayrı PUT yarışı yok;
  yeni notta odak başlıkta) → tek meta satırı (alan seçici, öncelik seçici, etiket çipleri + "etiket ekle") → editör →
  yalnızca içeriği olan katlanabilir bölümler (Ekler, Çizim, Ses) → **"+ Ekle ▾"** menüsü (Fotoğraf/PDF, Çizim, Ses kaydı).
  Sağ üstte **"⋯" menüsü**: .md indir, Yazdır, Sabitle/Kaldır, Arşivle/Geri al, Sil. Boş ekleme formları görünmez.
- **Görsel:** kart içinde kart yok (en fazla bir çerçeve seviyesi), bölüm başlıkları büyük harf değil, ayrım için çerçeve yerine boşluk;
  yalnızca palet değişkenleri (6 palet × açık/koyu).
- Komut paletinden "Yeni fikir" ve şablon komutları kalkar; hızlı yakalama ve PWA kısayolları değişmez. Demo verisi sade düzene uyar
  (başlıklı notlar, şablon artığı ve boş BOM kalemi yok).

### §9.2 Envanter sekmesi (`src/inventory/`)
- Amaç: elindeki komponentlerin (Arduino, ESP32, MOSFET, LED, direnç…) envanteri. **Notlar/projelerle bağlantısız** (ileride eklenebilir).
- **Kayıt:** `{ id, name (1–120), category (≤40), spec (≤200, isteğe bağlı: "10 kΩ ¼W", "5 mm kırmızı", "IRLZ44N"), quantity (tam sayı 0–1 000 000), createdAt, updatedAt, version }`.
  Varsayılan kategoriler: Mikrodenetleyici, Sensör, Transistör / MOSFET, Entegre (kullanıcı isteği, 2026-12-06), Direnç, Kondansatör, LED, Modül, Kablo / Konnektör, Diğer;
  kullanıcı kendi kategorisini yazabilir. Konum, link ve azaldı uyarısı **yok** (kullanıcı seçmedi).
- **Depolama:** yeni `migrations/0004_inventory.sql` (mevcut migration'lara dokunulmaz); `worker/inventory.ts`:
  `GET /api/inventory` (tümü, en fazla 5000), `PUT /api/inventory/:id` `{ baseVersion, item }` (baseVersion=0 → yalnız yoksa ekle;
  sürüm tutmazsa **409** + sunucudaki kayıt), `DELETE /api/inventory/:id?baseVersion=n`. Oturum + same-origin kontrolü notlarla aynı.
- **Yedek:** dışa aktarım envanteri içerir; içe aktarım envanteri geri yükler; envanteri olmayan eski yedekler geçerli kalır.
- **Arayüz:** `NAV_ITEMS`'a "Envanter" (Notlar'dan sonra; mobilde "Diğer" altında), `?bolum=envanter`, `React.lazy`.
  Üstte arama (ad + değer + kategori, Türkçe duyarsız §1.3) ve kategori filtresi; liste kategoriye göre gruplu; satırda ad, değer,
  adet ve **− / +** düğmeleri (hızlı dokunuşlar birleştirilip son değer gönderilir, art arda 409 üretmez). "Parça ekle" ve satıra
  dokununca aynı form (ad, kategori seçimi veya özel kategori, değer/özellik, adet); silme onaylı. Boş durumda kısa yönlendirme.
  Komut paletinde "Envanter'e git" ve "Parça ekle". `/onizleme` için ~10 örnek parça.

## §10 Masaüstü Hızlı Not (Windows yardımcısı; kullanıcı kararı 2026-12-05)
- **Amaç:** Uygulama kapalıyken de sistem geneli kısayolla (varsayılan **Win+Alt+N**, değiştirilebilir) küçük bir not penceresi;
  yalnızca klavye (Enter kaydet, Shift+Enter yeni satır, Esc vazgeç). Kaydedilen not Gelen Kutusu'nda Hızlı Not olarak görünür.
- **Faz A — sunucu + ayarlar:**
  - `migrations/0007_device_tokens.sql`: `device_tokens(id, token_hash UNIQUE, name, created_at, last_used_at)`; anahtarın kendisi
    saklanmaz, yalnızca SHA-256 özeti. En çok 10 cihaz.
  - `worker/devices.ts`: oturumla `GET/POST /api/devices`, `DELETE /api/devices/:id` (anahtar yalnızca oluşturulurken bir kez döner).
  - `POST /api/quick-notes` `{ id, text, capturedAt }` + `Authorization: Bearer <anahtar>`: not uygulamadaki Hızlı Not ile aynı
    kurucudan (`buildQuickTextNote`, `src/lib/notes.ts`) geçer. Anahtar **yalnızca not ekler**; veri okuyamaz/düzenleyemez.
    Aynı `id` yeniden gelirse kopya üretilmez (200 + `duplicate`), var olan not ezilmez. `capturedAt` → `createdAt`
    (gelecekteyse şimdiye çekilir); `updatedAt` sunucu saatidir (uygulamanın `since` imleci geç gelen çevrimdışı notu da çeker).
    Metin ≤ 20 000 karakter; günlük 500 not sınırı (`usage_counters`, `qn:<gün>`), sınırda yeniden gönderim yine 200.
    Köken (Origin) kontrolü değişmedi: yardımcı `Origin: <sunucu kökeni>` başlığını gönderir.
  - Hesap ve ayarlar → "Masaüstü Hızlı Not" kartı (`React.lazy`): bağlantı kodu oluştur/kopyala, bağlı cihazlar, satır içi onaylı kaldırma.
    Bağlantı kodu `ritim1|<origin>|<anahtar>|<palet>|<tema>` (`src/lib/desktop-devices.ts`); önizlemede kapalı, çevrimdışıyken devre dışı.
- **Faz B — yardımcı program (`desktop/quick-note/`):** tek dosyalık C/Win32 (gcc/MSYS2), WinHTTP, `RegisterHotKey`, tepsi simgesi,
  `HKCU\…\Run` ile Windows açılışında başlama, adlandırılmış mutex ile tek kopya. Renkler `src/palettes.css`'ten üretilen başlık
  dosyasından; tema "sistem"de Windows açık/koyu ayarına uyar. Not, pencere kapanmadan `%LOCALAPPDATA%\Ritim\outbox\<id>.json`'a
  atomik yazılır; 2xx gelene kadar katlanarak (5 sn → 5 dk) ve uykudan uyanınca yeniden denenir, asla sessizce silinmez.
  Anahtar DPAPI ile şifreli saklanır. `npm run build:desktop` ayrı betiktir (CI'da gcc yok, `build`'e girmez).
  - Uygulanan ayrıntılar: ilk açılışta pencere "Ritim'e bağlan" kipindedir (kod yapıştır + Enter; kod sunucuda doğrulanır,
    çevrimdışıysa yine kaydedilir). Ayarlar `config.ini`'de (`[ritim]` origin/token/palette/theme/hotkey); kısayol elle
    değiştirilebilir (Win/Ctrl/Alt/Shift + harf/rakam/F1–F24/Space). 400/413 alan not `failed` klasörüne taşınır (silinmez);
    401/403'te kuyruk bekler, yeniden eşlemeden sonra gönderilir. Tepsi menüsü: Not yaz, bekleyen sayısı, Şimdi gönder, Tema,
    Windows ile başlat, Bağlantı kodunu değiştir, Veri klasörünü aç, Çıkış. `RITIM_QN_HOME` veri klasörünü değiştirir (test).
  - Odak kaybı (kullanıcı geri bildirimi 2026-12-06, "yazarken yanlışlıkla kapanıyor"): pencere boşsa gizlenir; yazı varsa açık
    kalır, çerçeve `--line` rengine söner ve altta "Taslak duruyor…" ipucu çıkar. Tıklayınca ya da kısayolla kaldığı yerden sürer.
- **Faz C — belgeler:** README kurulum adımları, ARCHITECTURE bölümü.

## §11 İyileştirme turu (kullanıcı kararı 2026-12-06: "hepsini sırayla yap")
- **11.1 Senkron hataları (ertelenen Faz 4 önerileri):**
  - Kalıcı `failed` olan `media-put`/`media-delete` aynı notun sonraki `note-put` işlerini artık bekletmez (ek bağımsızdır;
    not kaydı sırası yalnızca not/envanter işleri arasında korunur).
  - Ayarlar → Senkron kartında gönderilemeyen işler listelenir (`SyncFailures`): tür, ad, sunucu mesajı; "Yeniden dene"
    (`retryFailed`) hepsini sıfırlayıp hemen gönderir. Yalnızca ekler satır içi onayla atılabilir (`discardFailed`);
    not/envanter değişikliği arayüzden silinemez.
  - Not ve envanterde 409 içerik eşitse ilk denemede de kendiliğinden çözülür (`attempts > 0` koşulu kalktı): sunucuya ulaşıp
    yanıtı kaybolan doğrudan kayıt, kuyruktan aynı `baseVersion` ile gidince sahte çakışma üretmez. Gerçek çakışma yine park olur.
  - Çıkış yarışı: `deleteLocalDb()` yerel veritabanını mühürler; uçuştaki `localPut/localDelete/localClear` sessizce yok sayılır.
    Yeni oturumda motor başlamadan `unsealLocalDb()` çağrılır.
- **11.2 Masaüstü yardımcısı:**
  - Yazı varken Esc: ilk basış uyarır, 3 sn içinde ikinci Esc siler; başka tuş uyarıyı kaldırır.
  - Kısayol tepsi menüsünden değiştirilir ("Kısayolu değiştir…"): yakalama kipinde birleşime basılır, Enter kaydeder; başka
    programın tuttuğu birleşim reddedilir, eski kısayol geri yüklenir. Yarım not kipe girerken saklanıp geri gelir.
  - Otomatik başlatma: `Run` değeri yalnızca bu exe'yi gösteriyorsa menüde işaretli; açılışta yalnızca kayıtlı exe silinmişse
    yeniden yazılır; `RITIM_QN_HOME` (test) kipinde kayda hiç dokunulmaz (test kopyası kurulu kopyanın yerini alamaz).
  - Güncelleme: `npm run install:desktop` (derle → çalışan kopyayı `--quit` ile kapat → `%LOCALAPPDATA%\Programs\Ritim\`'e kopyala →
    arka planda başlat). Ağdan exe indiren otomatik güncelleme bilinçli olarak yok (imzasız ikili indirme riski). Sürüm
    `package.json+git kısa özeti` tepsi menüsünde ve `--version`'da. Yarım not `draft.txt`'ye yazılır (çıkış, oturum kapanışı,
    güncelleme) ve sonraki açılışta geri gelir.
- **11.3 Gelen Kutusu ayıklama:** Notlar başlığında Gelen Kutusu doluysa "Ayıkla (N)" düğmesi. Pencere notları en eskiden yeniye
  tek tek gösterir; sıra açılışta sabitlenir. Tuşlar: 1–9 ders/proje alanına taşı, K Gelen Kutusu'ndan çıkar, A arşivle,
  S/→ atla, Enter notu aç, D sil (D/Enter onay, Esc vazgeç), Esc kapat. Değişiklikler mevcut `handleUpdateNote` /
  `handleDeleteNote` (sürüm kilidi + kaydedici boşaltma) üzerinden gider. Etiket ekleme bu pencerede yok (etiketler metindeki
  `#etiket`'ten türer; not açılıp yazılır).
- **11.4 Yedek hatırlatıcısı:** Son JSON yedeğinin zamanı cihaz başına `localStorage`'da (`ritim-last-backup-at`). Ayarlar →
  Veriler'de "Son yedek (bu cihaz): X gün önce"; 14 günü geçince (hiç yedek yoksa ilk görülmeden 14 gün sonra) Bugün ekranında
  nazik band: "Şimdi yedekle" / "Sonra hatırlat" (7 gün). Önizlemede ve çevrimdışıyken gösterilmez.
- **11.5 Belgeler:** README test sayısı (107 → 400+) ve masaüstü bölümü güncellendi.
