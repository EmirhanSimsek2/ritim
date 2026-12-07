# Proje Durumu — ritim

- **Profil:** `web` · **Dal:** `feat/notes-voice-offline-i18n` · **Son güncelleme:** 2026-12-07

## Özet
PID v3.0.0: React 19 + TS + Vite 8 SPA, Cloudflare Worker (`worker/`) + D1 (`migrations/`). **Canlıda gerçek kişisel
verilerle çalışıyor.** Bu dalda Notlar & Fikirler, sesli not, R2 medya, çevrimdışı PWA, TR/EN ve v3 (Faz 1–7) özellikleri yer alıyor.
Şartname: `docs/NOTLAR_YOL_HARITASI.md` (görevler § ile atıf yapar).

## Kritik bağlam
- Durum: `GET/PUT /api/state`, diff yaması (`src/lib/patch.ts`, en çok 35 kayıt), revizyon kilidi → HTTP 409.
- Doğrulama: Zod şemaları `src/lib/*.ts` içinde, istemci + Worker ortak. Testler `node --experimental-strip-types --test tests/*.test.mjs`,
  Worker testleri `tests/helpers/sqlite-d1.mjs` (gerçek migrasyonlar + `maxQueries` bütçesi).
- Temel çizgi: başlangıçta 107 test (hepsi korunuyor); şu an 535 birim + 13 smoke, ilk paket ~198,2 kB gzip (`NoteEditor` 149,3 kB gzip). Gezinme: `src/Tracker.tsx` `NAV_ITEMS`. Önizleme: `/onizleme` → `src/lib/demo.ts`.
- Tema: `src/palettes.css` 7 palet (Gece eklendi) × açık/koyu; renkler yalnızca CSS değişkenleriyle. Arayüz stili `data-style` = `glass` (varsayılan, `src/glass.css`) | `classic`; `ritim-style` cihaz başına.

## Tamamlananlar
- [x] Faz 0: Build_System `web` profili/doctor düzeltmeleri, `agentctl init`, şartname ve fazlı TASKS.md.
- [x] Faz 1: Not/medya veri modeli, `0003_notes.sql`, D1/R2 uçları, yedekleme ve `/onizleme` verileri.
- [x] Faz 2 (başlangıç): Kök/bölüm `ErrorBoundary` + `test:smoke`; Notlar & Fikirler sekmesi iskeleti (`?bolum=notlar`, Gelen Kutusu/Tümü/Alanlar/Arşiv, `notes-api.ts` API + önizleme bellek-içi uyarlayıcısı, §1.3 arama).
- [x] Faz 2 (§4.2 ayrıntı paneli & proje alanları): `NoteDetailMeta` (alan, tür, aşama, öncelik, etiketler, BOM kontrol listesi, https linkler) ve Notlar sekmesinde `ProjectSpaceManager` (proje alanı oluştur/düzenle/arşivle, `PUT /api/state` + 409 akışıyla).
- [x] Faz 2 (§4.2 Fikir Panosu): `IdeaBoard` + `board.ts` ile 5 aşama sütunu (Fikir→Araştırma→Tasarım→Prototip→Tamamlandı), sürükle-bırak ve klavye/düğme/seçici ile aşama değiştirme, öncelik ve etiket filtresi.
- [x] Faz 2 (§4.3 Hızlı yakalama & komut paleti): Tüm sekmelerde sabit `+ Hızlı Not` düğmesi ve `Metin · Ses · Çizim` menüsü (metin aktif, ses/çizim Faz 3 yer tutucu), `Alt+N`, `Ctrl+K`/`⌘K` komut paleti (sekmeler, işlemler, §1.3 not araması), `?hizli=` parametresi (`history.replaceState` ile temizlenir), odak tuzağı ve `Esc` erişilebilirliği.
- [x] Faz 2 (§4.5 + §4.6 Şablonlar, Markdown dışa aktarım & yazdırma): `src/lib/note-templates.ts` (Proje Fikri: 5 BOM kalemi + başlıklar; Ders / Lab Notu: görev listesi + aktif ders eşleme; dolu notta sona ekleme), `src/lib/note-export.ts` (`noteToMarkdown`, `ritim-not-<slug>.md` indirme), `NoteDocView`, `src/print.css` (`@media print`) ve `tests/note-export.test.mjs`.
- [x] Faz 2 (§4.4 TipTap editörü): `src/notes/NoteEditor.tsx` (`React.lazy`; H1–H3, listeler, görev listesi, satır içi kod, lowlight ESM kod blokları C/C++/Python/Arduino/MATLAB/Bash), `src/notes/note-saver.ts` (800 ms debounce, sayfa gizlenince flush, 409'da "Sunucudakini al" / "Benimkini kopya olarak sakla"), `src/note-editor.css`, `tests/note-saver.test.mjs`, `tests/smoke/note-editor.smoke.mjs`.
- [x] Faz 3 (§0.8 Notlar tembel yükleme): `NotesView` (Fikir Panosu, `NoteDetailMeta`, `NoteDocView`, `ProjectSpaceManager`, `note-templates`, `note-export`, `project-spaces` ve `notes.css`) `React.lazy` + `Suspense` ve palet uyumlu `TabLoading` ile sekme açılınca yüklenecek şekilde ayrıldı; Hızlı Not ve `Ctrl+K` her sekmede anında kaldı. İlk açılış paketi (`index-*.js`): öncesi `530.33 kB` (`153.97 kB` gzip, `index-CE9qA_ok.js`; CSS `113.56 kB` / `21.77 kB` gzip; §0.8 uyarı eşiği `~163 kB` gzip) → sonrası Tier 0 `npm run build` çıktısı ile doğrulanacak.
- [x] Faz 3 inceleme düzeltmeleri (`REVIEW_REPORT.md` KRİTİK/ÖNEMLİ): Groq ses dosya uzantısı + HTTP 400 anahtar ayrımı (`src/lib/transcribe.ts`), `VoiceCapture` `mountedRef`/`starting` kilidi, `TranscribeSettings` `demo` izolasyonu, `NoteAudioSection` (`AudioPlayer` + §5.4 Yazıya dök akışı) ve `worker/media.ts` akışlı base64 + 15 MB Workers AI tavanı + izole özet `try/catch`.
- [x] Faz 3 (§5.1 Excalidraw): `DrawingEditor` (tam ekran, `React.lazy` ile `DrawingEditorHost` üzerinden; sahne JSON + `exportToSvg` önizleme, 1,5 MB üstü kayıt engellenip Ekler önerilir), `DrawingPanel` (not ayrıntısı + listede SVG `<img data:>` önizleme), Hızlı Not "Çizim" bağlandı (gelen kutusuna not + sahne). Fontlar `scripts/copy-excalidraw-assets.mjs` ile `dist/excalidraw-assets/`'e kopyalanır (`EXCALIDRAW_ASSET_PATH`), `tests/drawing.test.mjs`.
- [x] Faz 3b (§9.1 düzenlenebilir başlık & önizleme): Not ayrıntısında büyük, çerçevesiz düzenlenebilir başlık (`NotesView`), başlık + TipTap editörü için tek paylaşılan `createNoteSaver` (800 ms debounce + sürüm kilidi, `handleUpdateNote`/şablon/ek/çizim öncesi `pause`/`flush`), yeni notta başlığa otomatik odak, `src/notes/preview.ts` (`noteDisplayTitle` / `notePreview`), `tests/note-title-preview.test.mjs` ve `tests/smoke/note-title.smoke.mjs`.
- [x] Faz 3b (§9.1 not ayrıntısı sadeleştirme): `NoteDetailMeta` tek meta satırı (alan, öncelik, etiket çipleri + etiket ekle); tür/aşama, şablon çubuğu, BOM ve bağlantı düzenleyicileri arayüzden kalktı (veri/`.md` dışa aktarım duruyor). Yeni `PopupMenu` ("⋯" ve "+ Ekle ▾"), `CollapsibleSection` (`<details>`; Ekler/Çizim/Ses yalnızca içerik varsa), `src/note-detail.css`, `tests/note-detail-ui.test.mjs`. Ses kaydı mevcut nota `VoiceCapture` ile eklenir (`handleAttachVoice`).
- [x] Faz 3b (§9.1 liste & filtreler sadeleştirme): `NotesView` tek segment görünüme (`Tümü · Gelen Kutusu · Arşiv`), tek `Yeni not` düğmesine, `SpaceFilterMenu` (içinde `Alanları düzenle` diyalogu) + öncelik açılır menüsüne, tıklanabilir etiket filtreli sade liste kartına (tür rozeti/aşama/BOM/düşük öncelik yok, tek satır önizleme) ve dar ekranda liste → not (`Listeye dön`) geçişine geçirildi; `tests/notes-list-filters.test.mjs` ve güncel smoke testleri eklendi.
- [x] Faz 3b (§9.2 envanter veri katmanı): `src/lib/inventory.ts` (Zod şeması, varsayılan kategoriler, `matchesInventory`), `migrations/0004_inventory.sql` (`inventory` + `import_inventory`, `import_jobs.inventory_count`), `worker/inventory.ts` (GET ≤5000, PUT sürüm kilidi + 409, DELETE), yedek dışa/içe aktarım (`inventory` alanı; envantersiz eski yedek canlı envantere dokunmaz), `demoInventory()` ve `tests/inventory*.test.mjs`. Arayüz sonraki görevde.
- [x] Faz 3b (§9.2 envanter arayüzü): `NAV_ITEMS` "Envanter" (`?bolum=envanter`, mobilde "Diğer"), `React.lazy` `src/inventory/InventoryView.tsx` + `InventoryItemForm.tsx` + `logic.ts` (filtre/gruplama/`createQuantityBatcher`: − / + dokunuşları 600 ms içinde birleşir, parça başına sıralı gönderim → art arda 409 yok), `src/lib/inventory-api.ts` (API + bellek-içi istemci), `src/inventory.css`, komut paletinde "Envanter'e git" / "Parça ekle", `tests/inventory-render.test.mjs` + `tests/smoke/inventory.smoke.mjs`. Silme, formun içinde satır içi onayla yapılır (native `confirm` yok). Testler (birim + smoke + build) Tier 0 kapısında geçti. İnceleme düzeltmeleri: adet gönderimi 409 dışı hatada listeyi sunucudan yeniler; parça kimliği `[A-Za-z0-9_-]` ile sınırlı; yedekte `inventory` alanı varsa (boş dahil) canlı envanter temizlenir, yoksa dokunulmaz (`migrations/0005_inventory_import_flag.sql`, `import_jobs.inventory_present`). §9.1 bilinçli karar: Ek girdisinden `capture="environment"` kaldırıldı; tek `image/*,application/pdf` girdisi mobilde dosya seçici içinden kamerayı sunar, doğrudan kamera açılışı yoktur.
- [x] Faz 4 (§7.3 senkronizasyon): `src/lib/outbox.ts` (kuyruk/ikili veri yardımcıları), `src/lib/sync.ts` (`createSyncEngine`: açılış + `online` + 30 sn, üstel geri çekilme 2 sn→5 dk, 409 → `conflict` park + `resolveConflict('server'|'copy')`, 401 → duraklat/`resume()`; `pullNotes` since+`afterId` imleci state-cache'e kalıcı), `uploadMedia({ queueOffline })` ağ/5xx/401'de outbox'a düşer, `deleteMedia` kuyruktaki yüklenmemiş medyayı yerelde iptal eder; `Tracker` oturum açıkken motoru başlatır; `tests/sync.test.mjs`. Not kaydının UI'dan outbox'a yazılması ve çakışma arayüzü henüz bağlanmadı (motor hazır: `enqueueNotePut`).
- [x] Faz 4 (§7.3 + §9.2 envanter çevrimdışı önbellek & outbox): `local-db.ts` v2 (`inventory` deposu + `inventory-put`/`inventory-delete` outbox türleri), `outbox.ts` (birleştirme, gönderilmemiş eklemeyi iptal, `mergeServerInventory` ile `dirty`/kuyruk koruması), `sync.ts` (`pullInventory`, `rebaseInventory`, notlarla aynı outbox üzerinden senkron + 409 `'server'|'local'|'copy'` çözümü), `src/lib/inventory-offline.ts` (`createOfflineInventoryClient`, çevrimiçi 409 akışı korunur), `InventoryView` önbellek/bekleyen bandı + çakışma çözme paneli, `Tracker` bağlantısı; `tests/inventory-offline.test.mjs` + `tests/local-db.test.mjs` + `tests/inventory-render.test.mjs`.
- [x] Faz 4 (§7.1 Service Worker & Vite eklentisi): `public/sw.js` (uygulama kabuğu stale-while-revalidate, `/api/*` asla önbelleğe alınmaz, zorla `skipWaiting` yok), `scripts/sw-plugin.mjs` (`closeBundle`'da yalnızca istemci üretim build'inde `dist/` varlık listesi ve içerik hash'i ile `dist/sw.js` üretir), `src/lib/sw-register.ts` (yalnızca üretim + `https:`/`localhost` kaydı), `src/components/SwUpdateBanner.tsx` + `src/sw-update.css` ("Yeni sürüm hazır" bildirimi), `public/_headers` (`/sw.js` `Cache-Control: no-cache`) ve `tests/sw.test.mjs`.
- [x] Faz 4 (§7.4 Manifest kısayolları): `public/manifest.webmanifest` `shortcuts` ("Hızlı not" `/?hizli=not`, "Sesli not" `/?hizli=ses`, "Çizim" `/?hizli=cizim` + 96×96 ikonlar), kaynak SVG'ler (`public/shortcut-*.svg`), bağımlılıksız 96×96 PNG üretici/Vite eklentisi (`scripts/shortcut-icons.mjs` + `scripts/generate-app-icons.mjs`), giriş ekranı boyunca `?hizli=` parametresinin ve sekme oturumu niyetinin korunup giriş + veri yüklemesi sonrası açılıp temizlenmesi (`src/lib/quick-capture.ts`, `src/main.tsx`, `src/Tracker.tsx`), `tests/manifest-shortcuts.test.mjs` ve `tests/smoke/shortcut-login.smoke.mjs`.
- [x] Faz 4 (§7.3 mevcut sekmeler çevrimdışı salt-okunur önbellek): `src/lib/state-cache.ts` (son başarılı `GET /api/state` yanıtı IndexedDB `state-cache` deposuna `tracker-state` anahtarıyla yazılır/okunur; `notes-cursor` ve `inventory-synced` korunur), `OfflineBanner` (`src/offline-banner.css` yalnızca palet değişkenleriyle, `print.css`'te gizli), `main.tsx` + `Tracker.tsx` çevrimdışı önbellek açılışı (`PUT /api/state` ve 409 akışı değişmedi), mevcut sekmelerde (`Günüm`, `Gün planı`, `Odaklan`, `Alışkanlıklar`, `Dersler & takvim`, `Hedeflerim`, `Hesap ve ayarlar`) düzenleme kontrolleri `readOnly` ile devre dışı; `tests/state-cache.test.mjs` ve `tests/smoke/offline-readonly.smoke.mjs`.
- [x] Faz 6 (§10 Faz A Masaüstü Hızlı Not — sunucu + ayarlar): `migrations/0007_device_tokens.sql`, `worker/devices.ts` (`/api/devices` oturumla; `POST /api/quick-notes` yalnızca not ekleyen Bearer cihaz anahtarıyla, kopyasız yeniden gönderim, gelecek tarih koruması, günlük 500 sınırı), `worker/crypto.ts` (`digest` paylaşımı), `buildQuickTextNote`/`createEmptyNote` → `src/lib/notes.ts` (eski modüllerden yeniden dışa aktarılıyor), Ayarlar'da tembel `DesktopQuickNoteSettings` + `src/desktop-devices.css` + `desktopSet.*` TR/EN, `tests/desktop-devices.test.mjs` (11) + `tests/smoke/settings-desktop.smoke.mjs`. Doğrulama: 388/388 test, 10/10 smoke, build; ilk paket 190,04 → 191,42 kB gzip (artış TR/EN metinleri; kart ayrı 2,60 kB parça). Yeni hata kodları `err.*` TR/EN'de, `tests/server-errors.test.mjs` artık `worker/devices.ts`'i de tarıyor.
- [x] Faz 6 (§10 Faz B Masaüstü Hızlı Not — Windows yardımcısı): `desktop/quick-note/quicknote.c` (C/Win32; `RegisterHotKey` Win+Alt+N, tepsi menüsü, DWM yuvarlak köşe, monitör başına DPI, WinHTTP, DPAPI ile şifreli anahtar, `%LOCALAPPDATA%\Ritim\outbox` atomik kuyruk, 5 sn → 5 dk geri çekilme + ağ değişimi/uykudan uyanma tetikleyicisi, `HKCU…Run` otomatik başlatma, tek kopya mutex, gizliyken çalışma kümesini kırpma; `--selftest/--pair/--send/--flush` başsız kipleri), `scripts/gen-desktop-palette.mjs` → `palette.gen.h`, `scripts/build-desktop.mjs` (`npm run build:desktop`, `build`'e bağlı değil), `tests/desktop-palette.test.mjs` (4). Doğrulama: 392/392 test, 10/10 smoke, build (ilk paket 191,42 kB gzip, değişmedi); exe 62 KB, gizliyken ~3,5 MB çalışma kümesi / 3,4 MB özel bellek; yerel `wrangler dev`'e karşı eşleme, çevrimiçi/çevrimdışı gönderim, iptal edilen cihaz, Türkçe karakter/etiket ve yarım dosya kurtarma uçtan uca denendi.
- [x] Faz 6 (§10 Faz C belgeler): README "Desktop Quick Note (Windows)", `docs/ARCHITECTURE.md` §8, `docs/CANLIYA_CIKIS.md` (bekleyen `0007`, yayın sonrası kontrol 6).
- [x] Faz 6 yayın + onay (2026-12-06; canlı işlemler kullanıcının açık izniyle ajan tarafından): SQL yedeği (`C:\Projects\ritim-yedekler\ritim-yedek-FAZ6-ONCESI-2026-12-06.sql`) → `0007` uzak D1'e → Version `d4e6fade-f46c-49e2-8f8d-f08567e09d61` (geri dönüş `1f374289`). Canlı kontrol: `/api/quick-notes` anahtarsız/sahte anahtar 401, yabancı köken 403, ayarlar kartı parçası 200. Yardımcı `%LOCALAPPDATA%\Programs\Ritim\` içinde, canlıya bağlı; kullanıcı geri bildirimiyle yazı varken odak kaybında pencere gizlenmiyor (3224c7a). Kullanıcı uçak modunda yazılan notun bağlantı gelince Gelen Kutusu'na düştüğünü doğruladı.
- [x] Faz 7 (§11 iyileştirme turu, 2026-12-06): 11.1 senkron — kalıcı hatalı ek not kaydını bekletmez, Ayarlar'da "gönderilemeyen işler" (yeniden dene / eki at), zaman aşımı sonrası sahte 409 yok, çıkışta yerel DB mühürleme; 11.2 masaüstü — Esc onayı, tepsiden kısayol değiştirme, Run kaydı koruması, sürüm + `npm run install:desktop` + taslak kalıcılığı; 11.3 Gelen Kutusu klavyeyle ayıklama (`src/notes/triage.ts`, `InboxTriage.tsx`); 11.4 yedek hatırlatıcısı (`src/lib/backup-reminder.ts`, `BackupReminder.tsx`); 11.5 README. Doğrulama: 413/413 test, 11/11 smoke, build (ilk paket 191,42 → 194,33 kB gzip; artış TR/EN metinleri + Ayarlar/Bugün bileşenleri, ayıklama Notlar parçasında), `build:desktop` + öz-test (68 KB). Kurulu yardımcı `install:desktop` ile güncellendi.
- [x] Yeni arayüz (2026-12-06, kullanıcı isteği; tasarım kanvası: https://claude.ai/artifact/4EBDGVtm2oTe8TRDmV3ZHD): Ayarlar › Görünüm'e "Arayüz stili" (Cam / Klasik) — Klasik önceki tasarımın aynısı; Cam: üstte yüzen ada menü, cam kartlar, ortam ışığı, kademeli giriş + sekme "damla" animasyonu, telefonda yüzen cam sekme kapsülü, `prefers-reduced-motion` / `prefers-reduced-transparency` / backdrop-filter yoksa opak düşüş. Gece paleti (açık/koyu) `theme.tsx`, `public/theme.js`, `desktop-devices.ts`, `gen-desktop-palette.mjs` ve `palette.gen.h`'ye eklendi (kullanıcı Mercan'ı istemedi). Masaüstü Hızlı Not penceresi yeniden çizildi: 620×256, çerçevesiz 19 px yazı alanı, "Gelen Kutusu" hapı, canlı #etiket hapları, klavye tuşu ipuçları, tıklanabilir Kaydet hapı, odakta vurgu renginde kenar, koyu DWM çerçevesi, saydamdan yukarı süzülen açılış (Windows animasyonları kapalıysa yok). Doğrulama: 416/416 test, 11/11 smoke, build, `build:desktop` + öz-test; `/onizleme` tarayıcıda Cam/Klasik × açık/koyu × masaüstü/telefon gözle kontrol edildi. Kurulu yardımcı kullanıcı onayıyla `npm run install:desktop` ile güncellendi (2.8.0+758544b-dirty); GDI şekilleri kenar yumuşatmadığı için hap/işaretler 4× çizilip HALFTONE ile küçültülüyor (`aa_shape`); kullanıcı yeni pencereyi onayladı.

- [x] Telefon notları, Projeler ve kolay envanter (2026-12-06, kullanıcı isteği; commit `70f984c`):
  Notlarda çöp kutusu (`trashedAt`, migration yok; Çöp segmenti, Geri yükle / Kalıcı sil / Çöpü boşalt, 6 sn "Geri al" bandı),
  telefonda basılı tutma → seçenek sayfası ve kaydırma (sola çöp, sağa arşiv/geri yükle) — `src/notes/SwipeNoteCard.tsx`,
  `gestures.ts`, `NoteActionSheet.tsx`, `src/note-gestures.css`. Telefonda çizim kapalı (`src/lib/device.ts` `usePhoneViewport`;
  Hızlı Not menüsü, komut paleti, not ekle menüsü, `DrawingPanel allowEdit`). Yeni **Projeler** sekmesi (`?bolum=projeler`,
  `src/lib/projects.ts` → `state.projects`, Worker eski istemcinin eksik alanını korur; `src/projects/ProjectsView.tsx` tembel):
  parça yazarken envanter önerisi / "Envanterde yok", tek dokunuşla aktar (envanterden düşer), geri al, "Eksikleri kopyala".
  Envanterde `reusable` ("eksilmeyen": projeye ayrılır ama adetten düşmez), boş değerde "Değer belirtilmedi" yazısı kalktı,
  **Hızlı ekle** (`InventoryBulkAdd.tsx`, `bulk.ts`: alışveriş listesi ayrıştırma, mevcut parçaya adet ekleme;
  `src/lib/inventory-ai.ts`: Ayarlar'daki Gemini/Groq anahtarıyla fotoğraf/metin tanıma, istek tarayıcıdan doğrudan sağlayıcıya).
  Doğrulama: 437/437 test, smoke (aşağıdaki kararsızlık notu), build; tarayıcıda telefon/masaüstü gözle kontrol.
  Masaüstü yardımcısı incelemesi: Run kaydı etkin, eşleme geçerli (`--flush` başarılı); kullanıcının gördüğü eşleme penceresi
  depo içi build kopyasından elle açılmıştı. Kurulu kopya `--background` ile yeniden başlatıldı.
- [x] Hızlı ekle: **PDF fatura** ve **ürün sayfası bağlantısı** (kullanıcı isteği, şartname dışı, 2026-12-06).
  `inventory-ai.ts`: `{ pdf }` (Gemini satır içi `application/pdf`, ≤14 MB) ve `{ url }` (Gemini `url_context` aracı; araçla
  JSON yanıt türü kullanılamadığı için yanıt `parseAiItems` ile metinden ayıklanır; `urlContextMetadata` başarısızsa
  "Sayfa açılamadı" hatası). İkisi de yalnızca Gemini; Groq'ta istek atılmadan `unsupported`. Sayfayı Google açtığı için CSP
  değişmedi. Arayüz: "Fotoğraf / PDF (AI)" ve yeni "Bağlantı (AI)" sekmesi. Doğrulama: 460/460 test, 13/13 smoke, build;
  tarayıcıda sekmeler görsel olarak kontrol edildi, gerçek Gemini çağrısı yapılmadı.
  Yayın: Version `069eee57`, geri dönüş `01ff402d` (commit `d2dbca4`, migration yok).
- [x] AI modeli: `gemini-2.5-flash` 2026-12-01'de kapatıldı (kullanıcı "fotoğrafı tanımıyor" dedi) → `gemini-3.6-flash`
  (`transcribe.ts` `GEMINI_MODEL`, tek sabit). Gemini için `temperature` kaldırıldı; 403 SERVICE_DISABLED / 404 / HTTP kodlu
  hata mesajları. Yayın: Version `c00ebc14`, geri dönüş `069eee57` (commit `739a4c8`, migration yok).
- [x] Yeni anahtarla da "Anahtar reddedildi" (iPhone) → Ayarlar'a "Anahtarı dene" (kaydedince otomatik; Gemini
  `GET models/<model>`, Groq `GET /models`, kota harcamaz), ret/HTTP hatalarına sağlayıcının kendi mesajı eklenir
  (`withProviderDetail`, anahtar maskelenir), `cleanApiKey` görünmez karakterleri siler. Yayın: Version `2bc5cfd0`,
  geri dönüş `c00ebc14` (commit `f64e05c`, migration yok). Yeni anahtarla çalıştı.
- [x] Panodan yapıştırma + çoklu fotoğraf (kullanıcı isteği, şartname dışı): `src/lib/clipboard-files.ts` (tek pencere
  `paste` dinleyicisi, en üstteki açık modal kazanır, metin kutusuna metin yapıştırma ve Excalidraw'a karışmaz;
  `readClipboardFiles` = telefonda "Panodan yapıştır" düğmesi) + `usePasteFiles`. Hızlı ekle: çoklu seçim/yapıştırma,
  küçük önizlemeler, "Tanı (n)"; dosyalar tek istekte (kaydırılmış ekran görüntülerinde tekrar eden satır bir kez sayılır;
  Gemini ≤10 dosya/14 MB, Groq ≤5 görsel/3,5 MB). Notlar: "+ Ekle → Panodan yapıştır" ve Ctrl+V ile ek.
  Hız: Gemini `thinkingConfig.thinkingLevel: 'low'`; 400 "thinking" dönerse ayarsız bir kez yeniden dener.
  Yayın: Version `b0a0ece1`, geri dönüş `2bc5cfd0` (commit `6be20d7`, migration yok).
- [x] Entegre kategorisi + toplu kategori değiştirme (kullanıcı isteği; şartname §9 varsayılan listesi güncellendi):
  `DEFAULT_CATEGORIES`'e `Entegre` (EN "Integrated circuit"), `guessCategory`/`isIntegratedCircuit` (555, LM358, 74HC,
  78xx, ULN, PC817, AMS1117…; kart/modül/soket hariç) ve AI istemine kural. `InventoryCategoryMove` diyalogu: hedef ya da
  yeni kategori + çoklu seçim, her parça kendi sürüm kilidiyle sırayla kaydedilir. Canlı veriye otomatik dokunulmaz:
  "Entegre olabilecek N parça" bandı → kullanıcı gözden geçirip onaylar ("Gizle" cihazda `ritim-inv-ic-dismissed`).
  Doğrulama: 475/475 test, 13/13 smoke, build; önizlemede taşıma ve bant tarayıcıda denendi.
  Yayın: Version `8a192fb2`, geri dönüş `b0a0ece1` (commit `d32b7e0`, migration yok).
- [x] Bağlantıdan ekleme direnc.net kit sayfasında çalışmadı (Cloudflare korumalı mağaza; Gemini `url_context` sayfayı
  açamıyor). Yeni yol: `POST /api/link-page` (`worker/link-page.ts`, oturum + aynı köken; yalnızca herkese açık http(s)
  alan adı, IP/port/localhost/iç ad/kendi adımız yasak, yönlendirmeler tek tek denetlenir, yalnızca HTML, ≤3 MB, 12 sn;
  ham bayt `octet-stream` + nosniff + sandbox CSP döner) → `src/lib/link-page.ts` DOMParser ile menü/alt bilgi/betik
  atar, metni h1'den başlatır, JSON-LD açıklamasını yedek kullanır → `recognizeFromLink` metni AI'ya verir (artık
  Groq da çalışır); sayfa alınamazsa Gemini'de eski `url_context` yolu yedek. Gerçek sayfada 38 kalemin hepsi ≈2 KB
  metinde çıktı. Doğrulama: 486/486 test, 13/13 smoke, build. Yayın: Version `85f1de33`, geri dönüş `8a192fb2` (commit `756e3f5`, migration yok); canlıda uç nokta oturumsuz 401, yabancı köken 403. Kullanıcı denedi: çalıştı.
- [x] Bağlantıdan ekleme "epey yavaş" → hızlandırma: Worker `HTMLRewriter` ile script (JSON-LD hariç)/style/svg/
  header/nav/footer atar (direnc.net 915 → 513 KB, yerel workerd'de doğrulandı) ve `text/plain` döner (Cloudflare
  sıkıştırır, ~40 KB). AI yanıtı kısa biçim `[ad, özellik, kategori, adet]` (`normalizeRows` iki biçimi de okur,
  ~%40 daha az çıktı); hazır metinde Gemini `thinkingLevel: 'minimal'` → reddedilirse `low` → ayarsız.
  Doğrulama: 489/489 test, 13/13 smoke, build. Yayın: Version `94b6d108`, geri dönüş `85f1de33` (commit `f41161e`, migration yok).
- [x] Hızlı ekle önizlemesinde ad/değer düzenlerken her harften sonra odak kayboluyordu: satırın React anahtarı
  ad+değerden türüyordu (`planBulkAdd` `key`), her harfte satır yeniden kuruluyordu. Düzeltme: düzenlenebilir satıra
  sabit `uid`. Gerileme testi `tests/inventory-bulk-edit.test.mjs` (happy-dom + gerçek React; eski anahtarla
  başarısız olduğu doğrulandı; react-dom `window` kurulduktan sonra yüklenmeli). 490/490 test, 13/13 smoke, build;
  tarayıcıda harf harf yazma denendi. Yayın: Version `87376803`, geri dönüş `94b6d108` (commit `abfd52a`, migration yok).
- [x] Ana sayfadaki "Gün planı" kartı ilk açılışta stilsiz (ikon, metin ve ok alt alta) görünüyordu: `.habit-home-link`
  kuralları yalnızca tembel yüklenen `src/habits.css`'teydi. Kurallar ilk açılışta yüklenen `src/workspace.css`'e taşındı;
  gerileme testi `tests/home-link-style.test.mjs`. 491/491 test, 13/13 smoke, build; tarayıcıda sıfırdan açılışta denendi.
  Yayın: Version `39ea530e`, geri dönüş `87376803` (commit `8e504b9`, migration yok).
- [x] "Yeni not"a basıp hiçbir şey yazmadan bırakılan not artık listede kalmıyor: not
  bırakılınca (başka nota geçiş, telefonda Geri, Notlar'dan çıkış) bekleyen kayıt gönderilir, not hâlâ boşsa
  (`isBlankNote`, `src/lib/notes.ts`: başlık/metin/etiket/ek/çizim/işaret yok, belgede yalnız boş paragraf/başlık)
  sürüm kilidiyle kalıcı silinir (`NotesView.discardIfBlank`). Sekme açık kalan boş not kapatılırsa sunucuda kalır;
  sonra açılıp bırakılınca silinir. Test `tests/notes-blank-discard.test.mjs` (happy-dom + gerçek React, eski kodla
  2/5 başarısız). 496/496 test, 13/13 smoke (quick-shortcuts.smoke ~1/15 rastgele "Maximum update depth" verir;
  değişiklikten önce de var), build; tarayıcıda boş not silindi, yazılan not korundu.
  Yayın: Version `236c65c8`, geri dönüş `39ea530e` (commit `a322ac6`, migration yok).
- [x] Genel inceleme, 9 mantıksal düzeltme ve onaylı yayın (2026-12-06 22:25; commit `b7dc32a`..`e96fccf`, migration yok):
  Worker medya `PUT` koşulu (`etagDoesNotMatch: '*'`) + atomik D1 bütçe/ekleme, `DELETE` 1000'lik R2 parçalama + `try/catch`, `transcribe` R2 hatasında AI nöron iadesi, medya güvenlik başlıkları, çıkışta `Clear-Site-Data: "cache"`, atomik envanter tavanı, `/api/quick-notes` 20/15dk IP hız sınırı; yedek geri yüklemede yetim medya temizliği + gelecek tarih/uyku ve `noteSchema.id` doğrulaması; `worker/link-page.ts` SSRF/MIME/6 MB akış/504 sertleştirmesi; `sw.js` Cache-First kabuk + ağır parçaların precache'ten çıkarılması (169 → 55) + çoklu sekme güncelleme kilidi giderildi; `outbox`/`sync`/`local-db`/`inventory-offline` uçuş kilidi, taze `rebase`, kopya çakışma sırası, çıkış mühürlemesi ve 401/yedek sonrası önbellek temizliği; `ProjectsView`/`NotesView`/`Tracker` yarış ve yetim medya düzeltmeleri; `NoteEditor` `lowlight` `common` (37 dil) → 6 dil (`184,1` → `148,7 kB` gzip); 15 ASCII hata mesajı ve bileşen i18n tamamlaması; WCAG AA >= 4.5 kontrast (14/14 palet×tema, `.error-banner`, `habits.css`), `prefers-reduced-motion` sözde öğeleri, `:focus-within` halkaları, `ImportControl` gizli input `tabIndex={-1}` ve `NoteAttachments` lightbox `useDialogTrap`.
  Doğrulama: 524/524 birim testi (+28 yeni), 13/13 smoke, `npm run build` (`index-Bn8dQO5P.js` 191,87 kB gzip), `wrangler deploy --dry-run`.
  Yayın: Version `839a8972-00c3-48c7-8c1e-35777f2b3f66`, geri dönüş `236c65c8-e2aa-4179-8323-6ad63c0e058b`, yedek `C:\Projects\ritim-yedekler\ritim-yedek-INCELEME-ONCESI-2026-12-06.sql` (57 397 bayt); canlı kontrol: `/` 200 (yerel paketle aynı), `/api/state` 401, yabancı `Origin` 403, `/api/quick-notes` anahtarsız 401, `/sw.js` 200 (`no-cache`).

- [x] PID v3.0.0 (Faz 1–7) ve onaylı canlı yayın (2026-12-07 13:04; tasarım: `docs/V3_YOL_HARITASI_TASLAK.md`; commit `42bd55d`, migrasyon `0008`–`0011`):
  - **Faz 1:** Excalidraw editörü ve bağımlılığı kaldırıldı (eski çizimli notlar için `drawing` veri alanı + salt-okunur `<img data:>` önizlemesi ve `?hizli=cizim` → metin notu yedeği korundu); *Günüm* okuma kartı ve *Hedeflerim* satırında 2 durumlu renkli hedef göstergesi (`readingGoalStatus`), `insights.ts` `goal.sleepHours` eşiği; *Alışkanlıklar* varsayılan gizli (`src/lib/nav-prefs.ts`, Ayarlar'dan geri açılır, veri silinmez); menüde *Günlük & Okul* / *Atölye* ayrımı.
  - **Faz 2:** Dinamik dersler (`src/lib/academics.ts`, `state.courses`, eski 6 ID korunur + arşivleme), akademik dönem/hafta takvimi (`state.terms`), haftalık ders programı (`state.scheduleSlots`) ve iki seviyeli üstü çizme / boş zaman görünümü (`state.scheduleWeekSkips`); `worker/index.ts` eski Cache-First istemciler için 4 yeni alanı korur; `worker/notes.ts` dinamik ders alanı doğrulaması.
  - **Faz 3:** `migrations/0008_device_token_scopes.sql` (`quick-note`, `mcp-read`, `mcp-append`, `sleep-sync`), Streamable HTTP Remote MCP sunucusu (`worker/mcp.ts`, `/mcp`, 8 salt-okunur + 5 güvenli ekleme aracı; silme/geçmiş değiştirme yok) ve Ayarlar'da tembel `McpSettings` kartı.
  - **Faz 4:** `migrations/0009_course_photos.sql`, EXIF `DateTimeOriginal` okuyucu + bağımlılıksız STORE ZIP üretici (`src/lib/course-photos.ts`), R2 bütçe korumalı `/api/course-photos` uçları (`worker/course-photos.ts`), iki aşamalı MCP fotoğraf araçları (`list_course_photos`, `get_course_photo` image content) ve *Dersler* altında tembel `CoursePhotosSection` (native `capture="environment"` + "Kaydet & bir tane daha çek").
  - **Faz 5:** `migrations/0010_push_notifications.sql`, bağımlılıksız Web Crypto VAPID ES256 + RFC 8291 `aes128gcm` (`worker/web-push-crypto.ts`, resmi Appendix A vektörüyle testli), `worker/push.ts` + saatlik `Europe/Istanbul` Cron (`wrangler.jsonc` `triggers.crons`, okuma + yaklaşan sınav, 404/410 temizliği), `public/sw.js` `push`/`notificationclick`, çıkışta abonelik iptali, tembel `PushSettings` kartı ve `scripts/generate-vapid-keys.mjs`.
  - **Faz 6:** `worker/sleep-sync.ts` (`POST /api/sleep-sync`, `sleep-sync` kapsamı, Apple Sağlık parçalı uyku birleştirme, gelecek tarih reddi, idempotent + manuel kaydı ezmeme) ve Ayarlar'da tembel `SleepSyncSettings` iOS Kestirmeler kurulum kartı.
  - **Faz 7:** `migrations/0011_mcp_oauth.sql`, `worker/mcp-oauth.ts` (RFC 9728/8414/7591/6749/7636 OAuth 2.1 + PKCE S256 + DCR, `claude.ai` Custom Connectors uyumlu) ve `/mcp` OAuth token entegrasyonu.
  - Doğrulama: `npm install --offline` (−220 paket), 535/535 birim testi, 13/13 smoke testi, `npm run build` (`index-Cc4ZXjiJ.js` 198,19 kB gzip), `wrangler.jsonc` `run_worker_first` + `sw.js` bypass (`/mcp`, `/.well-known/*`, `/oauth/*`).
  - Yayın: Version `e4c10e42-745b-4e14-a8a8-6b9a54520123`, geri dönüş `839a8972-00c3-48c7-8c1e-35777f2b3f66`, Cron `0 * * * *`, VAPID gizli anahtarları (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`) tanımlandı, yedek `C:\Projects\ritim-yedekler\ritim-yedek-V3-ONCESI-2026-12-07.sql` (82 647 bayt); canlı kontrol: `/` 200 (`index-Cc4ZXjiJ.js`), `/sw.js` 200 (`no-cache`), `/api/state` 401, `/mcp` 401 (`WWW-Authenticate`), `/.well-known/oauth-protected-resource` ve `/.well-known/oauth-authorization-server` 200 JSON, `/api/sleep-sync` 401, `/api/quick-notes` aynı kökenden 401 / yabancı kökenden 403.

## Sıradaki Hedef
- İngilizce eksikleri canlıda (2026-12-06 18:30, kullanıcının "hepsini yap" izniyle; commit `367949c`, Version `01ff402d-ede3-4885-ae55-17414e394b12`, geri dönüş `8c2a8e84`, yedek `ritim-yedek-INGILIZCE-ONCESI-2026-12-06.sql`, migration yok; canlı kontrol: ana sayfa 200, ana paket yerel build ile aynı ve EN metinlerini içeriyor, `/api/state` 401, yabancı köken 403, `/api/quick-notes` anahtarsız 401):
  `duration()` Türkçe birim (dk/sa) veriyordu → Tracker/GoalsForm/SleepFields/PlanBacklog `localizedDuration`; tarih
  biçimleri `INTL_LOCALES` ile. i18n'e hiç taşınmamış 6 bileşen (`EntryForm`, `SleepFields`, `LearningsCard`, `GoalsForm`,
  `PlanBacklog`, `PlanResults`) `entry.* / sleepForm.* / learn.* / goalsForm.* / backlog.* / planRes.*` anahtarlarına geçti;
  varsayılan faaliyet adları `activity.*` (`display.ts activityLabel`, kayıtlı değer Türkçe kalır). `src/lib` hata metinleri
  Türkçe kaynak olarak kaldı; ekranda `localizeText` + `src/i18n/lib-text.ts` sözlüğüyle çevriliyor (tam eşleşme, `{0}`
  yer tutucu, cümle cümle bileşik), uyarı alanlarında `<LocalText>`. `tests/i18n-coverage.test.mjs`: lib'deki her Türkçe
  hata cümlesinin İngilizcesi var mı + 6 bileşende sabit Türkçe kalmadı mı. Bilinçli olarak çevrilmeyen: ders/sınav notları
  (`COURSES`), önizleme örnek verisi, not şablonları, Markdown dışa aktarım başlıkları, AI istemleri. Doğrulama: tsc, 456/456
  test, 13/13 smoke, build (ilk paket 179,4 → 188,3 kB gzip: yeni TR/EN anahtarları + lib sözlüğü); `/onizleme` EN'de Günüm ve
  Haftalık bakışta yalnızca örnek veri Türkçe kaldı.
- Masaüstü yardımcısı PID Kıvılcım (2026-12-06, kullanıcı onayı "Evet, kur"; commit `49f07c4`): pencere/tepsi/eşleme metinleri
  PID · Kıvılcım, tepsi ikonu "p" (kuyruklu harf için satır kutusu yukarı kaydırıldı; GDI DrawText ile denendi). Pencereyi bulan
  iç kimlik `INSTANCE_TITLE` = "Ritim Hızlı Not" görünen addan ayrıldı: yeni exe'nin `--quit`'i eski sürümü buldu; mutex, Run kaydı
  (`RitimQuickNote`), `%LOCALAPPDATA%\Ritim\` veri klasörü, kurulum klasörü ve `ritim1|` kod biçimi bilinçli olarak aynı. Doğrulama:
  `build:desktop` + öz-test, 453/453 test; `install:desktop` (2.8.0+49f07c4) eski kopyayı kapatıp kurdu, tek süreç (1,9 MB),
  `--flush` eşleme geçerli (bekleyen 0), Run kaydı yerinde. Pencere başlığındaki nabız çizgisi işareti değişmedi.
- Yeniden adlandırma canlıda (2026-12-06 16:07, kullanıcının "Commit + yayınla" izniyle ajan yayınladı; commit `3027233`,
  Version `8c2a8e84-7fd2-42b1-8193-93e40101e67f`, geri dönüş `b2847c16`, yedek `ritim-yedek-PID-ONCESI-2026-12-06.sql`,
  migration yok; girişsiz canlı kontrol: ana sayfa 200 ve başlık "PID · Kişisel takip", `/api/state` 401, yabancı köken 403,
  `/api/quick-notes` aynı kökenden anahtarsız 401, manifest PID/Kıvılcım, `icon-192.png?v=pid-1` 200, ana paket yerel build ile
  aynı `index-CblUErjo.js`, 179,4 kB gzip): görünen ad **PID**
  (EEM'deki PID denetleyici: ölç · karşılaştır · düzelt), Hızlı Not özelliği **Kıvılcım** (EN **Spark**). Değişenler yalnızca
  görünen yerler: `index.html` başlığı, manifest `name`/`short_name` + kısayol adı, giriş ekranı (başlık + "ÖLÇ · KARŞILAŞTIR ·
  DÜZELT"), marka işareti `r.` → `p.` (Tracker, main, ErrorBoundary, `favicon.svg` → `generate-app-icons.mjs` ile PNG'ler yeniden
  üretildi, ikon sürümü `?v=pid-1`), kenar çubuğu/alt bilgi, TR/EN `quick.*`, `cmd.newNote`, `desktopSet.title`, hata metinleri,
  `QUICK_CAPTURE_LABELS.note`. **Değişmeyenler (bilinçli):** `ritim-*` localStorage/IndexedDB/önbellek anahtarları, paket adı,
  canlı adres, Worker adı, yedek dosya adı `ritim-yedek-*.json` (eski yedekler geçerli; içe aktarma hatası "PID (Ritim)" diyor),
  masaüstü yardımcısının kaynağı/kurulu exe'si (yeniden derleme + kurulum ayrı onay ister). Testler yeni adlara güncellendi,
  manifest testine ad kontrolü eklendi. Doğrulama: tsc, 453/453 test, 13/13 smoke, build; `:5175` tarayıcıda giriş ekranı ve
  `/onizleme` (sekme başlığı "PID · Kişisel takip", "+ Kıvılcım", alt bilgi "PID v2.8.0", eski ad metinde yok) kontrol edildi.
- Geliştirme turu canlıda (2026-12-06 15:28, kullanıcının açık izniyle ajan yayınladı; commit `7eab406`, Version `b2847c16-5741-4873-9c01-6700862f2ab2`, geri dönüş `2bc76887`, yedek `ritim-yedek-GELISTIRME-ONCESI-2026-12-06.sql`, migration yok; girişsiz canlı kontrol: ana sayfa 200, `/api/state` 401, yabancı köken 403, ana paket yerel build ile aynı, tembel parçalar 200):
  sekmeler tembel yükleniyor (Gün planı, Alışkanlıklar, Dersler, Hedefler, Ayarlar, plan sonuçları; `LazyTab`) → ilk paket
  197,9 → 179,4 kB gzip; `sync.ts` yükleme sürerken silinen medyayı sunucudan da siliyor (yetim R2 nesnesi yok);
  `src/lib/load-status.ts` (yükleme kararları saf fonksiyon + test, Tracker'da tekrarlanan önbellek kodu `showCached`);
  envanterde isteğe bağlı `minQuantity` (azalma uyarısı: rozet, "Azalanlar" filtresi, "Azalanları kopyala", Günüm'de
  `LowStockCard`); Projeler'de "Aldım / Hepsini aldım" (eksik adet envantere eklenir ya da parça oluşturulur, sonra aktarılır)
  ve `spaceId` ile Notlar proje alanına bağlantı ("… notlarını aç" → Notlar o alana süzülü); Günüm'de aralıklı tekrar
  (`LearningReviewCard`, 1/3/7/30 gün, ek veri saklanmaz); Haftalık bakışta uyku–odak içgörüsü (`src/lib/insights.ts`,
  `SleepFocusCard`, her grupta ≥3 gün). Yeni alanlar isteğe bağlı: eski kayıtlar geçerli; eski önbellekli istemci kaydederse
  `minQuantity`/`spaceId` düşebilir (zararsız). `sw.js` yönlendirme bulgusu geçersiz (tüm gezinmeler `/` kabuğuna gider).
  Doğrulama: 453/453 test, 13/13 smoke, build; `/onizleme` tarayıcıda Günüm/Projeler/Envanter/Notlar geçişi denendi.
- Genel kontrol (2026-12-06, commit `7b4d829`, yukarıdaki yayına dahil): başlangıçta tsc, 438 test, 12 smoke, build temizdi. Düzeltmeler:
  `local-db.ts` yükseltmeyi başka sekme engelleyince hemen bellek moduna düşmüyor, `OPEN_BLOCKED_TIMEOUT_MS` (5 sn) bekliyor
  (geç gelen bağlantı kapatılıyor); tarayıcı çevrimiçiyken sunucu 5xx/zaman aşımında durum etiketi ve bant "Sunucuya
  ulaşılamıyor" diyor (`sync.serverUnreachable`, `offline.serverDown*`, `tests/smoke/server-down.smoke.mjs`); bozuk yedek
  yolları (`\r` → satır sonu) onarıldı. Doğrulama: 440/440 test, 13/13 smoke, build (ilk paket 197,90 kB gzip).
- Not seçenek menüsü damla animasyonu canlıda (2026-12-06 14:05, commit `a10a04e`, Version `2bc76887-b80c-4cf5-8990-a16a2660d134`, geri dönüş `06166ec8`, yedek `ritim-yedek-DAMLA-ONCESI-2026-12-06.sql`, migration yok): Cam stilinde menü dokunulan noktadan su damlası gibi esneyip sıkışarak açılır (telefonda alttan), kapanırken geri çekilir; basılı tutarken kart sıkışır ve yaylanarak döner (`NoteActionSheet.tsx`, `SwipeNoteCard.tsx`, `note-gestures.css`; hareket azaltmada kapalı). Masaüstüne `Ritim.lnk` kondu: varsayılan tarayıcı Zen (Windows 11 `UserChoiceLatest`; eski `UserChoice` anahtarı Edge gösteriyordu), Zen'de çerçevesiz uygulama penceresi olmadığından `zen.exe -new-window <canlı adres>`. PID adına geçişte bu elle konmuş kısayol güncellenmemişti (ad "Ritim", simge `r.`); 2026-12-06 akşamı `PID.lnk` ile değiştirildi, simge `%LOCALAPPDATA%\Programs\Ritim\pid.ico` (`public/favicon.svg`'den sharp ile 16–256 px PNG gömülü ICO). Marka değişirse bu kısayol ve ikon elle yenilenmeli.
- Telefon notları / Projeler / kolay envanter canlıda (2026-12-06 13:50, kullanıcının "canlıya çıkar" isteğiyle): SQL yedeği `C:\Projects\ritim-yedekler\ritim-yedek-PROJELER-ONCESI-2026-12-06.sql`, migration yok, Version `06166ec8-d4da-42fb-9a5b-f15f0b791427` (geri dönüş `1b3add57`). Girişsiz canlı kontrol: ana sayfa 200, `/api/state` 401, yabancı köken 403, `/api/quick-notes` anahtarsız 401, Projeler parçası 200, ana paket yerel build ile aynı. Kullanıcının telefonda kaydırma/çöp, Projeler ve Hızlı ekle'yi denemesi bekleniyor.
- Arayüz sadeleştirme canlıda (2026-12-06 02:15, kullanıcı isteği): sekme alt başlıkları, Odaklan fikir kartı, Alışkanlıklar düzen kartı, başlığı tekrar eden kart ve Ayarlar açıklamaları kaldırıldı (commit `31b6d06`). Version `1b3add57-a3bf-4899-ac76-28a4a03fe8f7` (geri dönüş `cf8b3430`), yedek `ritim-yedek-SADELESTIRME-ONCESI-2026-12-06.sql`; canlı ana paket yerel build ile aynı.
- Yeni arayüz canlıda (2026-12-06 02:05, kullanıcının "yayınla" izniyle): SQL yedeği `C:\Projects\ritim-yedekler\ritim-yedek-CAM-ONCESI-2026-12-06.sql`, migration yok, Version `cf8b3430-c199-4a98-9879-64a5f3469e7c` (geri dönüş `be3621a3`). Girişsiz canlı kontrol: ana sayfa 200, `/api/state` 401, `/api/quick-notes` aynı kökenden anahtarsız 401, canlı CSS `data-style=glass` içeriyor. Kullanıcının telefonda (iPhone) Cam görünümünü denemesi bekleniyor.
- Faz 7 canlıda (2026-12-06 01:10, kullanıcının "yayınla" izniyle): SQL yedeği `C:\Projects\ritim-yedekler\ritim-yedek-FAZ7-ONCESI-2026-12-06.sql`, migration yok, Version `be3621a3-7935-4928-bae4-eb25dbcb79ba` (geri dönüş `d4e6fade`). Girişsiz canlı kontrol: ana sayfa 200, `/api/state` 401, `/api/quick-notes` anahtarsız 401, ana paket yerel build ile aynı. Kullanıcının canlıda ayıklama / Ayarlar yedek satırı / senkron kartını denemesi bekleniyor.

## Açık Sorular / Riskler
- `tests/smoke/quick-shortcuts.smoke.mjs` yoğun paralel yükte kararsız: happy-dom + TipTap DOM çakışması (`removeChild`) hata sınırı döngüsüne girip "Maximum update depth" / bellek hatası veriyor. HEAD'de de 10 paralel kopyada 2/30 düşüyor (önceden var); bu dalda 0/30. Tam pakette 12 süreç birden açılınca tetiklendiği için `test:smoke` artık `--test-concurrency=4` ile koşuyor (test zayıflatılmadı).
- ~~TipTap `3.0.0`, `Permissions-Policy: microphone=()`, Excalidraw `0.18.0` varlıkları, §3.1 yedek medya uyarısı ve §0.8 paket boyutu~~ — **2026-12-06 doğrulandı / kapandı**: `@tiptap/*@3.35.1` derleniyor; `public/_headers` `microphone=(self)`; `dist/excalidraw-assets/fonts` kopyalanıp `ASSETS` ile sunuluyor; `SettingsView` `settings.exportMediaWarning` gösteriyor; ilk paket `191,87 kB` gzip (`NoteEditor` `148,73 kB` gzip).
- Gemini model adları zamanla kapatılıyor; `aistudio.google.com/docs/deprecations` izlenmeli (sıradaki: `gemini-3.6-flash` için tarih yok).
- Bağlantı/PDF/fotoğraf tanıma ve yeni model gerçek Gemini anahtarıyla denenmedi. `url_context` yanıt alanı adları (`urlContextMetadata` /
  `url_context_metadata`) dokümantasyondan; giriş isteyen veya bot engelleyen mağazalarda sayfa açılmayabilir.
- Yedek geri yükleme (`worker/import.ts` `/commit`) yalnızca `tracker_meta.revision` kilidi tutar; geri yükleme penceresinde (~1–2 sn) başka sekmeden gelen eşzamanlı not/envanter düzenlemesini yakalamak için yeni migration (`0008`) ile `import_jobs` tablosuna sürüm özeti eklenmesi gerekir (2026-12-06 incelemesinde canlı şema güvenliği için ertelendi).

## Ertelenen inceleme önerileri (Faz 4, kullanıcı kararı 2026-12-05: "şimdilik yapma")

Bunlar TASKS.md'ye bilerek eklenmedi; kullanıcı isterse ayrı bir düzeltme görevi açılır. Kaynak: `.agent/review_history/` (2026-12-05 09:37 ve 09:41) ve c5f71d0 incelemesi.
- (Üç öncelikli öneri Faz 7 / §11.1'de düzeltildi; `local-db` `onblocked` ve 5xx'te "Çevrimdışı" 2026-12-06 genel kontrolde
  düzeltildi; envanter silme-çakışması yeniden üretilemedi, koruyucu test eklendi; `deleteMedia` yarışı ve `sw.js` maddesi
  2026-12-06 geliştirme turunda kapandı.)
- `src/main.tsx`: 401'de yalnızca `state-cache` siliniyor; not/envanter yerel verisinin kalması (outbox koruması) belgelenmeli.
- İlk paket 179 kB gzip (sekmeler tembel yüklendikten sonra); kalan büyük kısım react-dom.
