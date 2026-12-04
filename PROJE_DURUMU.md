# Proje Durumu — ritim

- **Profil:** `web` · **Dal:** `feat/notes-voice-offline-i18n` · **Son güncelleme:** 2026-12-04

## Özet
Ritim v2.8.0: React 19 + TS + Vite 8 SPA, Cloudflare Worker (`worker/`) + D1 (`migrations/`). **Canlıda gerçek kişisel
verilerle çalışıyor.** Bu dalda Notlar & Fikirler, sesli not, çizim, R2 medya, offline PWA ve TR/EN ekleniyor.
Şartname: `docs/NOTLAR_YOL_HARITASI.md` (görevler § ile atıf yapar).

## Kritik bağlam
- Durum: `GET/PUT /api/state`, diff yaması (`src/lib/patch.ts`, en çok 35 kayıt), revizyon kilidi → HTTP 409.
- Doğrulama: Zod şemaları `src/lib/*.ts` içinde, istemci + Worker ortak. Testler `node --experimental-strip-types --test tests/*.test.mjs`,
  Worker testleri `tests/helpers/sqlite-d1.mjs` (gerçek migrasyonlar + `maxQueries` bütçesi).
- Temel çizgi: 107/107 test, build ~123 kB gzip JS. Gezinme: `src/Tracker.tsx` `NAV_ITEMS`. Önizleme: `/onizleme` → `src/lib/demo.ts`.
- Tema: `src/palettes.css` 6 palet × açık/koyu; renkler yalnızca CSS değişkenleriyle.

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

## Sıradaki Hedef
- Faz 2 kalan: Faz 2 aşama onayı (Tier 0 kapısı `npm install` + test/smoke/build sonrası).

## Açık Sorular / Riskler
- TipTap paketleri `3.0.0` ile sabitlendi (elle, kurulum yapılmadan); `npm install` sonrası sürüm/API uyumu (`setContent(…, { emitUpdate })`, `useEditorState`, StarterKit'te `link`/`underline` kapatma) build ile doğrulanmalı.
- `Permissions-Policy: microphone=()` ses kaydını engelliyor (Faz 3'te `microphone=(self)`).
- §5.1 doğrulanmadı (terminal yok): `@excalidraw/excalidraw@0.18.0` kurulumundan sonra `dist/prod/fonts` yolu, `exportToSvg` `skipInliningFonts` seçeneği ve `index.css` import'u build/tsc ile teyit edilmeli; `dist/excalidraw-assets/` yerel `wrangler dev` ile sunuluyor mu bakılmalı.
- Medya ikili dosyaları JSON yedeğine girmeyecek (§3.1); kullanıcıya uyarı gösterilecek.
- §0.8 değişiklik sonrası `index-*.js` gzip boyutu: Bu oturumda terminal çalıştırma izni olmadığından kesin değer Tier 0 `npm run build` çıktısından okunup yukarıya işlenmeli (değişiklik öncesi: `153.97 kB` gzip).
