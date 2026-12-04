# Görev Kuyruğu — ritim

> **Kullanım:**
> - `- [ ] Görev` → Varsayılan motorla (`agy` / Gemini Pro) çalışır.
> - `- [ ] [agy] Görev` → Gemini Pro (`agy`) ile çalışır.
> - `- [ ] [claude] Görev` → Claude **Sonnet** ile çalışır.
> - `- [ ] [opus] Görev` → Claude **Opus** ile çalışır (yalnızca kritik işler!).
> - `- [x]` Tamamlandı · `- [!]` Hata/engel nedeniyle durdu (düzeltip `[ ]` yapabilirsin).
> - `- [ ] [DURAK] Aşama onayı: ...` → Koşu burada durur; çıktıyı kontrol edip `agentctl approve` ile geçersin.
>
> Her görevin ayrıntısı `docs/NOTLAR_YOL_HARITASI.md` içindeki § bölümündedir; görev yalnızca o bölümü uygular.
> Her görevde §0 kuralları geçerlidir (uzak Cloudflare komutu yok, 107 mevcut test korunur, eski migrasyonlara dokunulmaz).

## Faz 0 — Build_System hazırlık ve Ritim `init`

- [x] Build_System `web` profili: bağımlılık eşitleme kapısı (`core/web_gate.py`), lint/test/test:smoke/build kapıları, ErrorBoundary/smoke/Cloudflare kuralları <!-- elle, Build_System dalı fix/web-profile-and-ritim-findings -->
- [x] Build_System `doctor`: node/npm, engines.node, node_modules, wrangler/D1/.dev.vars ve .gitignore (.env.local) kontrolleri; `web.yml` CI şablonu <!-- elle -->
- [x] Ritim `feat/notes-voice-offline-i18n` dalı, `agentctl init --profile web` (mevcut CI/README/.gitignore korunarak), şartname `docs/NOTLAR_YOL_HARITASI.md` <!-- elle -->
- [x] [DURAK] Aşama onayı: Faz 0 — Build_System düzeltmeleri (79/79 test), Ritim temel çizgisi 107/107 test + build, kapı Ritim'de GEÇTİ <!-- onay: 2026-12-04 19:30 — kullanıcı Faz 0'ı onayladı -->

## Faz 1 — Veri modeli, D1 `0003_notes.sql`, R2 medya API, yedekleme ve önizleme

- [x] [claude] §1.1 + §1.3: `src/lib/notes.ts` (not Zod şeması, `parseInlineTags`, `noteText`) ve `src/lib/search.ts` (`foldTr`, `matchesQuery`, Levenshtein≤1 kuralı) yaz; `tests/notes-model.test.mjs` ve `tests/search.test.mjs` ile `islemci→İşlemci`, `guc→Güç`, `cizim→Çizim`, `sema/seme→Şema` durumlarını test et <!-- claude/sonnet -->
- [x] [claude] §1.2: `stateSchema.projectSpaces` (proje alanı şeması, `default([])`) ekle; `PUT /api/state` alanı göndermeyen eski istemcide D1'deki proje alanlarını korusun; yama/409 davranışını değiştirmeden `tests/worker.test.mjs`'e test ekle <!-- claude/sonnet -->
- [x] [claude] §2.1 + §2.4: `migrations/0003_notes.sql` yaz, `tests/helpers/sqlite-d1.mjs` migrasyon listesine ekle, `tests/helpers/memory-r2.mjs` bellek-içi R2 taklidini (put/get+range/head/delete, bayt sınırı, çağrı sayacı) ve kendi testini yaz <!-- claude/sonnet -->
- [x] [claude] §2.2: `worker/notes.ts` not uçlarını (`GET /api/notes?since`, `GET /api/notes/:id/scene`, `PUT /api/notes/:id` sürüm kilidi + 409, `DELETE`) yaz, `worker/index.ts`'ten yönlendir; `tests/notes-api.test.mjs` ile 401/403/400/409/413 ve sürüm artışını test et <!-- claude/sonnet -->
- [x] [claude] §2.3: `worker/media.ts` medya uçlarını (`PUT/GET/DELETE /api/media/:id`, MIME beyaz listesi + magic number, boyut sınırları, Range, `MEDIA` yoksa 503) yaz, `Env` tipine `MEDIA?: R2Bucket` ve `AI?` ekle, `wrangler.example.jsonc`'a R2/AI binding örneği ekle; `tests/media-api.test.mjs` yaz <!-- claude/sonnet -->
- [x] [claude] §3.1 + §3.2: JSON dışa aktarımına `notes` ekle, `src/lib/import-backup.ts` + `worker/import.ts` ile `/api/import/notes` aşamasını ve atomik onayı yaz; eski notsuz yedeklerin içe aktarılmasını ve `maxQueries` bütçesini `tests/import-backup.test.mjs`'te test et <!-- claude/sonnet -->
- [x] [agy] §3.3: `src/lib/demo.ts` önizleme verisine proje alanı, 2 proje fikri (BOM + linkler), 1 lab notu ve 1 gelen kutusu notu ekle; demo verisinin şemalardan geçtiğini test et <!-- agy/gemini-4-neon-high -->
- [x] [agy] `REVIEW_REPORT.md` içindeki KRİTİK/ÖNEMLİ bulgularını eksiksiz düzelt ve doğrula: (1) [ÖNEMLİ] worker/notes.ts:52 — Aynı updated_at değerini paylaşan 500'den fazla not (import commit hepsine aynı Date.now() yazar) imleç tekrarlanınca sayfalamada atlanıyor. <!-- agy/gemini-4-neon-high -->
- [x] [DURAK] Aşama onayı: Faz 1 — veri modeli, D1/R2 uçları, yedekleme ve önizleme verisi (npm test + build + review kanıtı) <!-- onay: 2026-12-04 19:56 — kullanıcı Faz 1'i onayladı -->

## Faz 2 — Notlar & Fikirler arayüzü, hızlı yakalama, TipTap, şablonlar

- [x] [claude] §4.1: `src/components/ErrorBoundary.tsx` ile `main.tsx` kökünü sar; `happy-dom` + `vite build --ssr` ile `/onizleme`'yi gerçekten mount eden `npm run test:smoke` script'ini ve `tests/smoke/` testini ekle <!-- claude/sonnet -->
- [x] [agy] §4.2: Notlar & Fikirler sekmesi iskeleti — `NAV_ITEMS` girişi, `?bolum=notlar`, Gelen Kutusu/Tümü/Alanlar/Arşiv görünümleri, `src/lib/notes-api.ts` (gerçek API + önizleme için bellek-içi uyarlayıcı), §1.3 arama kutusu; smoke testine sekmeyi ekle <!-- agy/gemini-4-neon-high -->
- [x] [claude] §4.4: TipTap editörünü `React.lazy` ile ekle (başlıklar, listeler, görev listesi, satır içi kod, lowlight ESM kod blokları C/C++/Python/Arduino/MATLAB/Bash), 800 ms debounce kaydetme ve 409 çakışma seçeneklerini uygula; editör için yeni smoke durumunu ayrı `tests/smoke/note-editor.smoke.mjs` dosyasına ekle (önceki deneme smoke düzeneğindeki çift createRoot hatası yüzünden düştü, düzenek düzeltildi) <!-- claude/sonnet -->
- [x] [agy] §4.2: Not ayrıntı paneli — alan seçimi (ders + proje alanı), etiketler, aşama, öncelik, BOM kontrol listesi, https linkler; Notlar sekmesinde proje alanı oluştur/düzenle/arşivle <!-- agy/gemini-4-neon-high -->
- [x] [agy] §4.2: Fikir Panosu — aşama sütunları (Fikir→Araştırma→Tasarım→Prototip→Tamamlandı), sürükle-bırak ve klavyeyle aşama değiştirme, öncelik/etiket filtresi <!-- agy/gemini-4-neon-high -->
- [x] [agy] §4.3: Her sekmede sabit "+ Hızlı Not" düğmesi (metin; ses/çizim Faz 3'te bağlanacak), `Alt+N`, `Ctrl+K` komut paleti, `?hizli=` parametresi; odak tuzağı ve `Esc` ile erişilebilirlik <!-- agy/gemini-4-neon-high -->
- [x] [agy] §4.5 + §4.6: Proje Fikri / Ders-Lab Notu şablonları, `noteToMarkdown` (.md indirme) ve `@media print` yazdırma stili; `tests/note-export.test.mjs` yaz <!-- agy/gemini-4-neon-high -->
- [x] [agy] `REVIEW_REPORT.md` içindeki KRİTİK/ÖNEMLİ bulgularını eksiksiz düzelt ve doğrula: (1) [ÖNEMLİ] src/notes/note-saver.ts:79 — NoteEditor söküldükten sonra flush ağ veya sunucu hatası alırsa silent modunda bile 5 saniyelik sonsuz yeniden deneme döngüsü ve zombi kaydedici yarışı oluşuyor.; (2) [ÖNEMLİ] src/notes/NotesView.tsx:393 — Editörde kaydedilmemiş değişiklik varken Şablon ekle çağrıldığında şablonlu içerik önce kaydedilip ardından 800 ms sonra eski taslakla sunucuda sessizce eziliyor.; (3) [ÖNEMLİ] src/notes/NotesView.tsx:527 — Bekleyen düzenlemesi olan not silindiğinde NoteEditor sökülürken flushNow çalışıp silinmiş not için sunucuya PUT isteği gönderiyor.; (4) [ÖNEMLİ] src/note-editor.css:115 — globals.css içindeki h3 kuralı (display flex, gap 8px, margin) editördeki Başlık 3 öğelerinde sıfırlanmadığı için satır içi biçimlendirmelerde metin akışını ve aralıkları bozuyor. <!-- agy/gemini-4-neon-high -->
- [x] [claude] Faz 2 inceleme ÖNERİ'lerini düzelt ve her biri için test ekle (`.agent/review_history/` raporları): (1) `Ctrl+K` açık ve doldurulmuş modalı koşulsuz `setModal(null)` ile kapatıp formu kaybettirmesin (modal açıksa paleti açma ya da önce onay iste); (2) `QuickCapture` kaydı bitince sonradan açılan komut paletini kapatmasın; (3) Arşiv görünümünde 409 'kopya olarak sakla' sonrası yeni kopya görünür olsun (görünümü kopyanın bulunduğu listeye geçir); (4) `.note-editor-lang` dil seçicisi palet değişkenleriyle (`--field-bg`, `--line`, `--ink`) stillensin; (5) `note-saver` `pause()` kalıcı bayrak tutsun, silme/şablon sürerken yazılan metin zamanlayıcıyı kurmasın ve şablonun üzerine eski taslak yazılmasın <!-- claude/sonnet -->
- [x] [agy] `REVIEW_REPORT.md` içindeki KRİTİK/ÖNEMLİ bulgularını eksiksiz düzelt ve doğrula: (1) [KRİTİK] src/notes/NoteEditor.tsx:181 — editor.setEditable varsayılan emitUpdate=true ile çağrıldığı için pause ve resume sırasında onUpdate tetiklenir ve şablon uygulamasından sonra eski belge yeni şablonun üstüne yazılır.; (2) [ÖNEMLİ] src/notes/NoteEditor.tsx:258 — pause sırasında araç çubuğu butonları ve kod dili seçicisi etkin kaldığından programatik TipTap komutları kilidi atlayıp saver.edit tetikleyerek şablonun üstüne eski içeriği yazabilir. <!-- agy/gemini-4-neon-high -->
- [x] [DURAK] Aşama onayı: Faz 2 — Notlar arayüzü 6 palet × açık/koyu temada elle kontrol, smoke + test + build kanıtı <!-- onay: 2026-12-04 21:48 — kullanıcı devam istedi; 6 palet görsel kontrolü teyit edilmedi -->

## Faz 3 — Excalidraw, fotoğraf/PDF ekleri, sesli not, AI transkripsiyon, CSP

- [x] [agy] §0.8: Notlar & Fikirler sekmesini (`NotesView`, Fikir Panosu ve yalnızca bu sekmenin kullandığı modüller) `React.lazy` + `Suspense` ile sekme açılınca yükle; Hızlı Not ve `Ctrl+K` her sekmede anında çalışmaya devam etsin; yükleme sırasında palete uygun kısa bir bekleme göstergesi olsun; tüm smoke durumları geçsin; değişiklik öncesi/sonrası ilk açılış paketi (index-*.js gzip) boyutunu `PROJE_DURUMU.md`'ye yaz <!-- agy/gemini-4-neon-high -->
- [x] [claude] §5.5 + §5.3: `public/_headers` CSP'yi ve `Permissions-Policy: microphone=(self)` değişikliğini gerekçe yorumlarıyla yap; `_headers`'ı ayrıştırıp izinli/yasak yönergeleri doğrulayan `tests/headers.test.mjs` yaz <!-- claude/sonnet -->
- [x] [claude] §5.1: Excalidraw'ı `React.lazy` ile çizim açılınca yükle, asset/fontları `/excalidraw-assets/`'ten sun (build kopyalama adımı), tam ekran düzenleme, sahne + SVG önizleme kaydı, 1.5 MB uyarısı; hızlı yakalamadaki "Çizim"i bağla <!-- agy 3 deneme (ağ kesintisi/zaman aşımı) + claude kurtarma; kapı test düzeneği yüzünden düşmüştü — ajan çıktısı + elle: ortak load-tsx (acefa9a), TipTap kardeş-DOM yalıtımı (.note-editor-slot), §5.2/§5.3 ile birleştirme -->
- [x] [claude] §5.2: Fotoğraf/PDF ekleri — kamera destekli dosya seçimi, istemcide görsel küçültme, `uploadMedia()` ile yükleme, küçük resim/PDF önizleme, silme <!-- claude/sonnet; kapı yalnızca test düzeneği (katı mock eşlemesi) yüzünden düşmüştü — ajan çıktısı + elle: ortak load-tsx (acefa9a), '3,0 MB' beklentisi, §5.3 ile çift notesRef birleştirmesi -->
- [x] [claude] §5.3: `MediaRecorder` tek dokunuş sesli not (MIME sırası, süre göstergesi, 15 dk sınır), oynatıcı, başarısız yüklemede yeniden dene; hızlı yakalamadaki "Ses"i bağla <!-- claude/sonnet -->
- [x] [claude] §5.4 (A): `POST /api/media/:id/transcribe` Workers AI uç noktası (Whisper + Llama özet, `AI` yoksa 501, kota 429); sahte `AI` binding ile `tests/transcribe-api.test.mjs` yaz <!-- claude/sonnet -->
- [x] [claude] §5.4 (B): `src/lib/transcribe.ts` Gemini/Groq istemcisi (fetch enjekte edilebilir), Ayarlar'da cihazda saklanan anahtar + sil düğmesi, sağlayıcı seçimi sırası, yapılandırma yoksa Ayarlar yönlendirmesi; sahte fetch testleri <!-- claude/sonnet -->
- [x] [agy] `REVIEW_REPORT.md` içindeki KRİTİK/ÖNEMLİ bulgularını eksiksiz düzelt ve doğrula: (1) [KRİTİK] src/lib/transcribe.ts:204 — viaGroq ses dosyasını uzantısız 'audio' adıyla gönderdiği için Groq API 400 ile reddeder ve statusError 400 yanıtını yanlışlıkla invalid_key olarak raporlar.; (2) [ÖNEMLİ] src/components/VoiceCapture.tsx:121 — getUserMedia beklenirken bileşen sökülürse veya kayıt butonuna tekrar tıklanırsa MediaStream, MediaRecorder ve zamanlayıcı durdurulamaz biçimde sızar.; (3) [ÖNEMLİ] src/components/SettingsView.tsx:88 — TranscribeSettings demo prop'u almadığı için /onizleme modunda gerçek hesabın localStorage API anahtarını gösterip silebilir veya üzerine yazabilir.; (4) [ÖNEMLİ] src/notes/NotesView.tsx:709 — Kaydedilen sesli notları oynatan AudioPlayer (mediaId) ve §5.4 Yazıya dök akışı not ayrıntısına bağlı olmadığı için ses kayıtları dinlenemiyor ve transkripsiyon erişilemiyor.; (5) [ÖNEMLİ] worker/media.ts:212 — 25 MB ses dosyasının ara string ile base64'e çevrilmesi Workers 128 MB bellek sınırında OOM riski yaratıyor ve Llama özet hatası başarılı Whisper transkriptini 502 ile düşürüyor. <!-- agy/gemini-4-neon-high -->
- [ ] [DURAK] Aşama onayı: Faz 3 — çizim/ses/ek akışları yerelde denendi, CSP testi, bundle boyutu raporu

## Faz 4 — Offline PWA ve IndexedDB kuyruğu

- [ ] [claude] §7.2: `src/lib/local-db.ts` sürümlü IndexedDB şeması, `safe()` sarmalayıcı, bellek-içi yedek, bozuk şemada yeniden kurulum, çıkışta silme; `fake-indexeddb` ile `tests/local-db.test.mjs` (SchemaError/VersionError/QuotaExceeded senaryoları)
- [ ] [claude] §7.3: Notlar ve medya için outbox senkronizasyonu (online olayı, 30 sn aralık, üstel geri çekilme, 409 çakışma akışı, 401 bekletme); not listesi çekilirken sayfalama imlecini `since` + not kimliğiyle birlikte taşı (Faz 1 review ÖNERİ'si: aynı `updated_at`'li 500+ not atlanmasın); sesli not ve ek yüklemesini outbox'a bağla (`src/lib/voice.ts` ve `src/lib/media.ts`'deki iki ayrı `uploadMedia`'yı tek fonksiyonda birleştir); sahte fetch ile `tests/sync.test.mjs`
- [ ] [agy] §7.3: Mevcut sekmeler için çevrimdışı salt-okunur önbellek (`state-cache`), "Çevrimdışı — son senkron" bandı, çevrimdışıyken düzenleme kontrollerini devre dışı bırak; `PUT /api/state`/409 akışına dokunma
- [ ] [agy] §7.1: Bağımlılıksız Service Worker + build sonunda asset listesini üreten Vite eklentisi, `/api/*` önbelleğe alınmaz, "Yeni sürüm hazır" bildirimi; üretilen listeyi doğrulayan test
- [ ] [agy] §7.4: `manifest.webmanifest` `shortcuts` (Hızlı not / Sesli not / Çizim) + 96×96 ikonlar, giriş sonrası `?hizli=` parametresinin korunması
- [ ] [DURAK] Aşama onayı: Faz 4 — uçak modunda not/ses/çizim oluşturup tekrar bağlanınca senkron, mevcut sekmeler çevrimdışı okunuyor

## Faz 5 — Tüm Ritim genelinde TR/EN ve son doğrulama

- [ ] [claude] §6.1: Kütüphanesiz i18n altyapısı (`src/i18n/`), `en` için derleme zamanı anahtar eşitliği, boyamadan önce dil uygulama, Ayarlar'da Türkçe ↔ English geçişi, `formatDate`'e locale parametresi (varsayılan `tr-TR`)
- [ ] [agy] §6.2: Giriş ekranı, ErrorBoundary, Tracker kabuğu/gezinme ve Günüm ekranı metinlerini i18n anahtarlarına taşı
- [ ] [agy] §6.2: Gün planı (`Timeline.tsx` ve plan modalları) metinlerini i18n anahtarlarına taşı
- [ ] [agy] §6.2: Odaklan, Alışkanlıklar ve Haftalık bakış metinlerini i18n anahtarlarına taşı
- [ ] [agy] §6.2: Dersler & takvim, Hedeflerim, Ayarlar ve yedek içe aktarma (`ImportControl.tsx`) metinlerini i18n anahtarlarına taşı
- [ ] [agy] §6.2: Notlar & Fikirler modülü, hızlı yakalama, komut paleti, çizim/ses/ek ve çevrimdışı bant metinlerini i18n anahtarlarına taşı
- [ ] [claude] §6.3: Worker hata yanıtlarına `code` alanı ekle (mevcut `error` metinleri ve testleri korunarak), istemcide `en` için koddan çeviri
- [ ] [agy] §6.2: `tr`/`en` anahtar eşitliği ve `en` içinde Türkçe karakter kalmadığını doğrulayan `tests/i18n.test.mjs`; kalan sabit Türkçe metinleri tara ve taşı
- [ ] [claude] §8: `docs/ARCHITECTURE.md` ve `README.md`'ye yeni bölümleri ekle, `docs/CANLIYA_CIKIS.md`'de canlıya çıkış komutlarını sırayla listele (çalıştırma)
- [ ] [DURAK] Aşama onayı: Faz 5 — npm test + test:smoke + build + yerel wrangler dev (D1/R2) uçtan uca doğrulama ve canlıya çıkış komut listesi
