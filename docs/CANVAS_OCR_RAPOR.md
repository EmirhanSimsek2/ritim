# Canvas Taranmış PDF OCR Yedeği — Uygulama Raporu

- **Dal (branch):** `feat/canvas-ocr` (`feat/canvas-files-mcp` üzerinden oluşturuldu; yalnızca yerel commit, push/deploy yapılmadı)
- **Kapsam:** `read_canvas_file` MCP aracına taranmış / el yazısı PDF'ler için sıfır bağımlılıklı gömülü görüntü çıkarıcı (`worker/pdf-images.ts`) ve çift modlu OCR yedeği (`worker/canvas-ocr.ts`: Workers AI görme modeli veya 0 nöronlu ham MCP görsel döndürme) eklenmesi.
- **Veritabanı / R2 / Migration etkisi:** Yeni migration **yok**. Canvas'a karşı hâlâ yalnızca `GET` isteği atılır ve kullanıcı verisine yazılmaz. İzin verilen tek yeni yazma, ücretli Workers AI çağrıları için mevcut `usage_counters` tablosunda `ocr:<gün>` alt sayacıyla yapılan atomik `reserveUsage` / `releaseUsage` korumasıdır (tablo anahtar-değer yapısında olduğundan şema değişikliği gerekmez). OCR çıktıları önbelleğe alınmaz.

---

## 1. Ne Yapıldı ve Neden?

Canlı sürümde (`a2806bed`, `feat/canvas-files-mcp`) `read_canvas_file` metin katmanlı PDF'lerde (ör. MATH165 `Syllabus.pdf`, `fileId: 2313`) `env.AI.toMarkdown()` ile sorunsuz çalışıyordu; ancak taranmış/el yazısı ders notlarında (`Week_10.pdf` `fileId: 72787`, `Week_11_part_a.pdf` `fileId: 77082`) `toMarkdown()` yalnızca boş sayfa başlıkları (`### Page 1`, `### Page 2`, ...) döndürüyordu.

Bu sorunu Workers Free plan sınırları içinde çözmek için şu bileşenler eklendi:

| Dosya | Durum | Özet |
|---|---|---|
| `worker/pdf-images.ts` | Yeni (50,0 KB ham TS) | Sıfır bağımlılıklı, bayt tabanlı PDF sayfa görseli çıkarıcı. Klasik `xref` tabloları, `/Type /XRef` akışları (Flate + PNG predictor 10–15), `/Prev` artımlı güncellemeler, `/Type /ObjStm` nesne akışları (`DecompressionStream('deflate')`), bozuk xref için sınırlı doğrusal tarama yedeği (`degraded`), kalıtılan `/Resources`, Form XObject içi görseller (en fazla 2 seviye), `/DCTDecode` JPEG doğrudan çıkarımı (CMYK işaretleme dahil) ve 8-bit `DeviceGray`/`DeviceRGB` `/FlateDecode` → PNG sarmalama. |
| `worker/canvas-ocr.ts` | Yeni (20,9 KB ham TS) | `toMarkdown` sayfa başlığı bölücü (`splitMarkdownPages`), neredeyse boş sayfa algılama (< 40 boşluksuz karakter; bölünemezse < 20 karakter), `@cf/moondream/moondream3.1-9B-A2B` ile sıralı görme OCR'ı, 0 nöronlu `ocr: 'images'` modu, yerel `Uint8Array.prototype.toBase64` (+ parçalı `btoa` yedeği) ve günlük bütçe ayırma/iade mantığı. |
| `worker/usage-budget.ts` | Güncellendi | `USAGE_BUDGET.canvasOcrNeuronsPerDay = 2_500`, `CANVAS_OCR_NEURONS_PER_PAGE = 200` ve `ocrAiKey` (`ocr:<YYYY-MM-DD>`) eklendi. |
| `worker/mcp-canvas-files.ts` | Güncellendi | `read_canvas_file` aracına `ocr` (`auto` \| `text` \| `images` \| `off`), `pageStart`, `maxPages` girdileri, PDF üst verisine her zaman dahil edilen `ocr` nesnesi ve güncellenmiş araç açıklaması eklendi. |
| `worker/mcp.ts` | Güncellendi | `McpContent` tipi dışa aktarıldı (yalnızca tip). |
| `tests/pdf-images.test.mjs` | Yeni | Sentetik PDF'lerle 10 birim testi (klasik xref, xref+ObjStm akışı, CMYK, kalıtılan Resources + Form XObject + iç içe `/Kids`, CCITT/JBIG2/JPX/ImageMask, vektör-only, Flate→PNG, dolaylı `/Length` + `/Prev`, doğrusal yedek, bozuk dosya/boyut/sayfa/derinlik sınırları, `splitMarkdownPages`). |
| `tests/mcp-canvas-files.test.mjs` | Genişletildi | Mevcut 12 test korunarak 7 yeni uçtan uca OCR testi eklendi (toplam 19 test). |
| `docs/ARCHITECTURE.md`, `docs/STATUS.md`, `docs/CANVAS_OCR_RAPOR.md` | Güncellendi / Yeni | Mimari notu, sonraki hedef durumu ve bu rapor. |

**Önemli koruma:** Metin katmanı zaten yeterli olan PDF'lerde (seçilen aralıkta neredeyse boş sayfa yoksa) `worker/pdf-images.ts` ve görme AI modeli **hiç çalışmaz**; sıfır ek CPU, sıfır nöron ve sıfır D1 bütçe yazması oluşur.

---

## 2. Cloudflare Workers Üzerinde Dürüst Yapılabilirlik Analizi

Taranmış PDF OCR'ındaki asıl darboğaz OCR modeli değil, **PDF sayfalarını görüntüye render etmektir**. Mevcut hesapta (**Workers Free:** istek başına **10 ms CPU**, **3 MB** sıkıştırılmış betik sınırı, **50** alt istek) alternatifler şöyledir:

| Yaklaşım | Free Planda Durum | Neden Seçildi / Seçilmedi? |
|---|---|---|
| **Gömülü raster görsel çıkarımı (seçilen yöntem)** | **Uygulanabilir** | Taranmış PDF'lerin büyük kısmı her sayfayı tek bir gömülü JPEG (`/DCTDecode`) veya sıkıştırılmış bitmap (`/FlateDecode`) XObject olarak saklar. Görüntü baytları PDF'den çözülmeden/yeniden kodlanmadan doğrudan çıkarılır; ek npm paketi gerekmez ve CPU süresi birkaç ms düzeyinde kalır. **Kısıt:** Yalnızca vektör mürekkepten oluşan tablet notları (GoodNotes, Notability, OneNote vektör dışa aktarımı) render edilemez ve `no_raster_image` olarak raporlanır. |
| **pdf.js / WASM PDF render (PDFium, MuPDF)** | **Uygulanamaz** | `pdf.js` Workers ortamında bulunmayan bir Canvas uygulaması ister; PDFium/MuPDF WASM ikilileri 3 MB sıkıştırılmış betik sınırını aşar ve tek sayfa render etmek bile 10 ms CPU sınırını (hata 1102) patlatır. |
| **`env.AI.toMarkdown()` OCR seçeneği** | **Mevcut değil** | `toMarkdown()` yalnızca PDF `metadata` seçeneği sunar; yerleşik OCR bayrağı yoktur. |
| **Cloudflare AI Search (eski AutoRAG)** | **Kapsam dışı** | Taranmış PDF'lerde OCR destekler ancak R2 tabanlı bir indeks, kalıcı yazma, yeniden indeksleme ve ayrı faturalandırma gerektirir. |
| **Cloudflare Browser Rendering (Browser Run)** | **Free planda pratik değil** | Headless Chrome (`browser` binding + `@cloudflare/puppeteer`) sayfa içinde `pdf.js` ile vektör mürekkebi bile render edebilir; ancak Free planda günde 10 tarayıcı-dakikası, 60 sn zaman aşımı ve 20 sn'de bir yeni tarayıcı sınırı vardır. Ayrıca 5–10 MB PDF'yi tarayıcıya aktarmak (CDP üzerinden base64 veya herkese açık URL/R2 yazması) ve büyük ekran görüntülerini geri almak Free CPU sınırını zorlar. Workers Paid planına geçilirse vektör mürekkepli PDF'ler için en temiz yol budur (bkz. Bölüm 9). |

---

## 3. Adım 0 Bulguları — Gerçek MATH165 Canvas PDF'leri

Kullanıcının `Downloads` klasörüne indirdiği iki gerçek Canvas dosyası, repoya veya commit'e dahil edilmeden geçici bir scratch betiğiyle yeni `worker/pdf-images.ts` ayrıştırıcısından geçirildi:

### `Week_10.pdf` (`fileId: 72787`, 1.765,0 KB, 15 sayfa)
- **Sonuç:** **Tamamen desteklenen raster tarama (15/15 sayfa `ok`).**
- **Yapı:** `degraded: false`. Her sayfada doğrudan `/Resources /XObject` altında tek bir `DCTDecode` (JPEG) görsel (`Im1`..`Im15`), `2340×1654` px, `DeviceRGB`, `8-bpc`, `ImageMask=false`, `insideForm=false`.
- **Boyutlar:** Sayfa başına **105,5 KB – 133,4 KB** (hem `ocr: 'images'` 1,5 MiB/görsel ve 4 MiB/yanıt sınırının hem `ocr: 'text'` 4 MiB sınırının çok altında). Çıkarılan JPEG'lerin başlık/bitiş baytları (`FF D8 ... FF D9`) doğrulandı.
- **İçerik akışı:** Sayfa başına yalnızca 46–47 bayt (tek bir görüntü çizim komutu).
- **Ölçülen ayrıştırma süresi (Node, 4 sayfa ısınmış çalışma):** **2,40 ms** (ilk tam 15 sayfa tarama + tanılama 34,2 ms; başlık penceresi optimizasyonuyla 4 sayfa çıkarımı 8,33 ms'den 2,40 ms'ye indirildi).

### `Week_11_part_a.pdf` (`fileId: 77082`, 184,9 KB, 8 sayfa)
- **Sonuç:** **Siyah-beyaz faks sıkıştırmalı raster tarama — 8/8 sayfa `unsupported_filter` (`CCITTFaxDecode (1-bpc)`).**
- **Yapı:** `degraded: false`. Her sayfada doğrudan `/Resources /XObject` altında tek bir `CCITTFaxDecode` görsel (`Im1`..`Im8`), `1656×2339` px, `DeviceGray`, **`1-bpc`**, `ImageMask=false`, `insideForm=false`.
- **Boyutlar:** Sayfa başına **14,5 KB – 28,1 KB**; içerik akışı 59 bayt.
- **Değerlendirme:** Bu dosya vektör çizim **değil**, 1-bit siyah-beyaz tarayıcı sıkıştırması (`CCITTFaxDecode`) kullanan bir tarama. Tasarım gereği `unsupported_filter` olarak raporlanıyor ve Türkçe notta açıkça `CCITTFaxDecode` adı veriliyor. Gelecek adımda hafif bir saf JS CCITT Group 4 → 1-bit PNG çözücüsü eklenirse bu tür tarayıcı PDF'leri de render gerekmeden desteklenebilir (bkz. Bölüm 9).

---

## 4. Model Seçimi, Nöron Maliyeti ve Günlük Kapasite

Tek sabitte (`worker/canvas-ocr.ts` → `CANVAS_OCR_MODEL`) **`@cf/moondream/moondream3.1-9B-A2B`** seçildi:

| Model | Girdi Fiyatı | Çıktı Fiyatı | Tipik 1 Sayfa Tahmini (~2k girdi, ~1k çıktı) | Günlük Kapasite (2.500 nöron alt tavanı) |
|---|---|---|---|---|
| **`@cf/moondream/moondream3.1-9B-A2B`** *(seçilen)* | \$0,30 / 1M token (27.273 nöron/M) | \$1,00 / 1M token (90.909 nöron/M) | ~55 + ~91 = **~146 nöron/sayfa** (`reasoning: false`) | Gerçek ~17 sayfa/gün; temkinli **200 nöron/sayfa** rezervasyonuyla **12 sayfa/gün** |
| `@cf/qwen/qwen3.8-27b` *(elendi)* | \$0,45 / 1M token (40.909 nöron/M) | \$3,20 / 1M token (290.909 nöron/M) | ~82 + ~291 = **~373 nöron/sayfa** (`reasoning_effort: 'low'`) | ~6 sayfa/gün |

**Neden `moondream3.1-9B-A2B` + `ocr: 'images'` ikilisi?**
- `moondream3.1-9B-A2B`, 9B MoE (2B etkin parametre) mimarisiyle OCR sorgularında hem hızlı hem de `qwen3.8-27b`'ye göre çıktı tarafında ~3,2× daha ucuzdur. `reasoning: false` ile gereksiz zincir-düşünce token'ları engellenir.
- **El yazısı matematik ve şekillerde `ocr: 'images'` en güçlü seçenektir:** Workers AI çağrısı yapmaz (**0 nöron**), gömülü JPEG/PNG sayfalarını doğrudan MCP `image` bloğu olarak Claude'a iletir; Claude el yazısını ve formülleri küçük görme modellerinden çok daha isabetli okur. Bu tercih hem araç açıklamasına hem bu rapora eklendi.
- **Günlük bütçe koruması:** `USAGE_BUDGET.canvasOcrNeuronsPerDay = 2_500` (`ocr:<gün>`) + ortak `USAGE_BUDGET.aiNeuronsPerDay = 8_000` (`ai:<gün>`). Diğer alt tavanlarla (`mailAi` 3.000 + `canvasAi` 1.500 + `canvasOcr` 2.500 = 7.000 ≤ 8.000) birlikte sesli not dökümü için en az 1.000 nöron her zaman korunur. AI çağrısı hata fırlatırsa ayrılan 200 nöron her iki sayaçtan geri iade edilir (`releaseUsage`).

---

## 5. Sınırlar ve Bilinen Kısıtlar

- **Vektör mürekkep (tablet notları):** GoodNotes, Notability, OneNote gibi uygulamaların vektör PDF dışa aktarımlarında gömülü sayfa raster görseli bulunmaz → `no_raster_image`.
- **Desteklenmeyen görüntü filtreleri:** `CCITTFaxDecode` (bkz. `Week_11_part_a.pdf`), `JBIG2Decode`, `JPXDecode`, `ImageMask` ve `< 8 bpc` görseller → `unsupported_filter` (filtre adı Türkçe notta belirtilir).
- **Dosya indirme sınırı:** PDF için mevcut **10 MiB** üst sınırı korunur; OCR sırasında dosya ikinci kez indirilmez.
- **Sayfa ve görsel boyut sınırları:**
  - `worker/pdf-images.ts`: en fazla **60 sayfa** taranır, sayfa ağacı derinliği **32**, düğüm sayısı **500**, görsel başına **4 MiB** (yerel `toBase64` yoksa **1,5 MiB**).
  - `ocr: 'auto' | 'text'`: varsayılan **4**, en fazla **6** sayfa/çağrı.
  - `ocr: 'images'`: varsayılan **3**, en fazla **4** sayfa/çağrı; görsel başına en fazla **1,5 MiB** ham bayt, yanıt toplamı en fazla **4 MiB** ham bayt (aşan sayfalar `too_large`).
- **Önbellek yok:** OCR sonucu D1/R2'ye yazılmaz; aynı sayfa tekrar istenirse OCR yeniden çalışır.
- **El yazısı matematik doğruluğu:** Workers AI vision OCR el yazısı sembollerde, alt/üst indislerde ve matrislerde hata yapabilir; kritik notlarda `ocr: 'images'` tercih edilmelidir.
- **Workers Free 10 ms CPU riski (Hata 1102):** `Week_10.pdf` (1,76 MB, 15 sayfa) yerel ölçümde 4 sayfa için ~2,4 ms sürse de, çok parçalı xref/ObjStm veya sıkıştırılmış büyük `FlateDecode` görseller içeren 8–10 MiB PDF'lerde Workers Free 10 ms CPU sınırına çarpma riski canlıda izlenmelidir.

---

## 6. Test Sonuçları, Derleme ve Paket Etkisi

### Test Sonuçları
- **Hedefli paket** (`node --experimental-strip-types --test tests/pdf-images.test.mjs tests/mcp-canvas-files.test.mjs tests/mcp-canvas.test.mjs tests/pptx-text.test.mjs`):
  - `tests/pdf-images.test.mjs`: **10 / 10 geçti**
  - `tests/mcp-canvas-files.test.mjs`: **19 / 19 geçti** (12 mevcut + 7 yeni OCR testi)
  - `tests/mcp-canvas.test.mjs`: **10 / 10 geçti**
  - `tests/pptx-text.test.mjs`: **6 / 6 geçti**
  - Toplam hedefli: **45 / 45 geçti**.
- **Tüm birim test paketi (`npm test`):**
  - Toplam **877 test** (860 mevcut + 17 yeni).
  - Sandbox içinde **876 / 877** geçti (yalnızca gerçek Windows HKCU kayıt defterine yazan `tests/install-desktop-registry.test.mjs` sandbox izni gereği ayrı çalıştırılıp **2 / 2 geçti**).
- **Derleme (`npm run build`):**
  - `tsc --noEmit` ve `vite build` hatasız tamamlandı.
  - `src/` altında değişiklik yapılmadığı için `npm run test:smoke` gerekmedi.

### Paket / Worker Boyutu Etkisi ve Bağımlılıklar
- **Eklenen npm paketi:** **Yok** (`package.json` değiştirilmedi).
- **Ön yüz (SPA) paketi:** **0 bayt değişiklik** (`dist/assets/index-*.js`: 785,45 kB ham / 240,57 kB gzip).
- **Worker kodu:** `worker/pdf-images.ts` (50,0 KB ham TS) + `worker/canvas-ocr.ts` (20,9 KB ham TS) + `worker/mcp-canvas-files.ts` (+2,7 KB) ≈ **~74 KB ham TypeScript** (~13–15 KB sıkıştırılmış JS; 3 MB Workers Free sınırının %0,5'inden az).

---

## 7. Açık Sorular

1. **`claude.ai` MCP `image` yanıt boyutu sınırı:** `ocr: 'images'` için görsel başına 1,5 MiB ve yanıt toplamı 4 MiB (base64 ile ~5,3 MB JSON) sınırları seçildi; `claude.ai` bağlayıcısının tek araç yanıtındaki gerçek üst sınırı canlıda `Week_10.pdf` (`maxPages: 3`, ~370 KB ham / ~500 KB base64) ile doğrulanmalı.
2. **`@cf/moondream/moondream3.1-9B-A2B` canlı şeması ve gerçek nöron tüketimi:** Belgelerdeki `{ task: 'query', image, question, reasoning: false }` şeması ve `{ answer }` yanıt alanı canlıda ilk `ocr: 'text'` çağrısında doğrulanmalı; gerçek sayfa başı nöron tüketimi Cloudflare Workers AI panelinden kontrol edilmeli.
3. **Workers Free CPU süresi (1102 riski):** `Week_10.pdf` üzerinde `toMarkdown` + 4 sayfa JPEG çıkarımı + 4 base64 kodlamasının toplam Worker CPU süresinin 10 ms altında kaldığı canlıda gözlemlenmeli.

---

## 8. Kullanıcının Yapması Gereken Elle Adımlar

> Uzak Cloudflare kaynaklarına ve `git push` işlemine ajan tarafından dokunulmadı.

1. **İnceleme:**
   ```powershell
   git status
   git diff feat/canvas-files-mcp..feat/canvas-ocr --stat
   ```
2. **Deploy (`docs/DEPLOY.md` sırasıyla):**
   - Yeni D1 migration yoktur; yine de deploy öncesi yerel D1 SQL yedeği al (`C:\Projects\ritim-yedekler\`).
   - Ardından Worker'ı yayınla:
     ```powershell
     npm run deploy
     ```
3. **`claude.ai` bağlayıcısını yenileme:**
   - Ritim MCP bağlayıcısını yeniden bağla ki `read_canvas_file` aracının yeni `ocr`, `pageStart`, `maxPages` şeması ve güncellenmiş açıklaması yüklensin.
4. **Canlı test (MATH165, `courseId: 406`):**
   - `fileId: 72787` (`Week_10.pdf`):
     - `read_canvas_file(fileId=72787, courseId=406, ocr='images', pageStart=1, maxPages=3)` → 3 JPEG sayfa görselinin Claude tarafından doğrudan okunduğunu ve `ocr.nextPage=4` döndüğünü doğrula.
     - `read_canvas_file(fileId=72787, courseId=406, ocr='text', pageStart=1, maxPages=2)` → `moondream3.1-9B-A2B` OCR çıktısını, `--- Page N (OCR) ---` başlıklarını ve `usage_counters` (`ocr:<gün>`) artışını doğrula.
   - `fileId: 77082` (`Week_11_part_a.pdf`):
     - `read_canvas_file(fileId=77082, courseId=406, ocr='auto')` → `unsupported_filter` ve `CCITTFaxDecode` açıklamasının temiz biçimde döndüğünü doğrula.
   - Metin katmanlı kontrol (`fileId: 2313`, `Syllabus.pdf`):
     - `ocr.used: false` olduğunu ve eski davranışın korunduğunu doğrula.

---

## 9. Önerilen Sonraki Adımlar (Uygulanmadı)

1. **Hafif CCITT Group 4 → 1-bit PNG çözücüsü (`Week_11_part_a.pdf` için):** Adım 0'da `Week_11_part_a.pdf`'nin tamamen `CCITTFaxDecode` (1-bit siyah-beyaz tarayıcı) olduğu görüldü. Küçük, sıfır bağımlılıklı bir CCITT T.6 (Group 4) çözücü + 1-bit PNG sarmalayıcı (yaklaşık 200–300 satır TS) eklenirse siyah-beyaz fakslı ders notları da Free planda okunabilir.
2. **OCR metin önbelleği:** Yeni bir D1 migration (`0015_*`) ile `(file_id, updated_at, page, model)` anahtarlı kısa ömürlü OCR metin önbelleği tutulabilir; aynı sayfa tekrar okunduğunda nöron harcanmaz.
3. **Workers Paid üzerinde Browser Run (vektör mürekkep için):** Workers Paid planına geçilirse `browser` bağlamı + `@cloudflare/puppeteer` ile `pdf.js` üzerinden vektör mürekkepli tablet PDF'leri (GoodNotes/Notability/OneNote) gerçek sayfa görüntüsüne render edilebilir.
4. **MCP gömülü PDF kaynağı (`embedded resource`):** `claude.ai` bağlayıcısı MCP `resource` (`application/pdf`, base64) bloklarını desteklerse, küçük taranmış PDF'ler doğrudan PDF olarak istemciye aktarılabilir.

---

## 10. İnceleme Düzeltmeleri

Kod incelemesi sonrasında `feat/canvas-ocr` dalında şu 4 iyileştirme eklendi:

1. **`auto` modunda küçük görsel / logo eşiği (`small_image`):** Başlık slaytları ("Introduction", "Questions?") gibi az metinli sayfalardaki küçük logoların her okumada günlük OCR nöron bütçesini tüketmemesi için `worker/canvas-ocr.ts` içine `MIN_SCAN_IMAGE_PIXELS = 1_000_000` (1 MP; `Week_10.pdf` taramaları ~3,9 MP) eşiği eklendi. Yalnızca `ocr: 'auto'` modunda bu eşiğin altındaki görseller görme modeline gönderilmez, bütçeden düşülmez ve yeni `small_image` durumu (`imageBytes`, `width`, `height` ile birlikte; `worker/pdf-images.ts` seçilen görselin boyutlarını doğrudan dışa aktarır) raporlanır; tüm aday sayfalar `small_image` ise `ocr.used: false` kalır ve Türkçe not `ocr='text'` veya `ocr='images'` önerir. Açıkça istenen `ocr: 'text'` ve `ocr: 'images'` modları eşiği yoksaymaya devam eder.
2. **Sayfa başı `max_tokens` ve nöron bütçesi uyumu:** `moondream3.1-9B-A2B` çağrısındaki `max_tokens` sınırı `2048`'den **`1500`**'e (`CANVAS_OCR_MAX_TOKENS`) indirildi. En kötü durumda çıktı (`1.500 × 90.909 / 1M ≈ 136` nöron) + girdi (`~2.000 × 27.273 / 1M ≈ 55` nöron) ≈ **191 nöron/sayfa** ile `CANVAS_OCR_NEURONS_PER_PAGE = 200` rezervasyonunun güvenli altında kalır (`canvasOcrNeuronsPerDay = 2.500` değişmedi).
3. **`images` modunun metin takasının belgelenmesi:** `ocr: 'images'` davranışı değiştirilmeden (`totalChars: 0`, yalnızca sayfa görselleri) `read_canvas_file` araç açıklamasına metin katmanlı sayfalar için `ocr='off'` ile yeniden çağırma notu eklendi; aralıkta `text_layer` sayfası varsa `ocr.note` alanı da bu durumu Türkçe olarak belirtir.
4. **Daha ucuz boşluksuz karakter sayımı (`nonWhitespaceLength`):** Her karakter için ayrı düzenli ifade çalıştıran döngü `s.replace(/\s+/g, '').length` ile değiştirildi; ASCII (boşluk, sekme, CRLF) ve Unicode boşlukları (NBSP, em-space, U+3000, BOM vb.) üzerinde birebir eşdeğerlik birim testiyle doğrulandı.
- **Güncel test sayısı:** Hedefli paket **48 / 48**, toplam birim test paketi **880 test** (3 yeni test eklendi), `npm run build` hatasız.

---

## 11. Canlı Test ve `auto` → Görüntü Kararı

Worker sürümü `06dabdd1` üzerinde MATH165 (`courseId: 406`) ile yapılan canlı deneme sonuçları:

- **`Week_10.pdf` (`fileId: 72787`), `ocr: 'images'`:** Sorunsuz çalıştı. Gömülü JPEG sayfaları **0 nöronla** MCP `image` bloğu olarak döndü; istemci modeli (Claude) 90° dönük taramalarda bile el yazısı ve matematik ifadelerini doğru okudu.
- **`Week_10.pdf`, `ocr: 'text'`, `maxPages: 1`:** Sayfa 1 `status: 'failed'` ve `"OCR modeli yanıt vermedi"` notuyla döndü; üç farklı hata yolu (alt istek sınırı, boş/beklenmeyen model yanıtı, `ai.run` hatası) aynı `failed` durumuna düştüğü ve günlük yazılmadığı için kök neden canlıda ayırt edilemedi.
- **`Week_11_part_a.pdf` (`fileId: 77082`):** `unsupported_filter` (`CCITTFaxDecode (1-bpc)`) doğru raporlandı; ancak notun sonunda `"Sonraki sayfalar için pageStart=5 ile yeniden çağır"` yazması, kalan sayfalar da aynı sıkıştırmayı kullandığı için yanıltıcıydı.

Bu bulgularla **0 nöronlu görsel yolu ana yol** yapıldı, `moondream` ise açıkça seçilen deneysel seçenek haline getirildi:

1. **`ocr: 'auto'` artık gömülü sayfa görsellerini döndürür (`effectiveMode: 'images'`):**
   - `MIN_SCAN_IMAGE_PIXELS` (1 MP) üzerindeki neredeyse boş sayfalar **0 nöron** ve **0 bütçe yazmasıyla** MCP görseli olarak döndürülür (`maxPages` 1–4, varsayılan 3; görsel ≤ 1,5 MiB, yanıt ≤ 4 MiB). `small_image` eşiği `auto` modunda korunur.
   - Karma PDF'lerde (`ocr: 'auto'`) `toMarkdown` çıktısında anlamlı metin varsa metin bloğu (`offset`/`maxChars` sayfalamasıyla) korunur ve taranmış sayfa görselleri peşinden eklenir; saf taranmış PDF'lerde yalnızca üst veri ve görseller döndürülür.
   - `ocr` üst verisine `effectiveMode` (`'images' | 'text' | 'off'`) eklendi (`mode` istenen değeri, `effectiveMode` fiilen çalışan yolu gösterir).
   - `ocr: 'text'` mevcut deneysel `moondream3.1-9B-A2B` yolunu (`max_tokens: 1500`, bütçe rezervasyonu, `small_image` muafiyeti) korur; `ocr: 'images'` ve `ocr: 'off'` değişmedi.
2. **Tanılanabilir OCR hataları (`reason` + güvenli `console.error`):**
   - `status === 'failed'` sayfalarına `reason` eklendi: `'ai_error'` (`ai.run` hata fırlattı, bütçe rezervasyonu iade edilir), `'empty_response'` (yanıttan metin okunamadı, çağrı tamamlandığı için bütçe rezervasyonu korunur) veya `'subrequest_limit'` (alt istek koruması).
   - `ai_error` durumunda `[canvas-ocr] ai_error` ile yalnızca `model`, `page`, `imageBytes`, `mimeType`, `name` ve en fazla 200 karakterlik `message`; `empty_response` durumunda `[canvas-ocr] empty_response` ile yalnızca `model`, `page`, `responseType` ve en fazla 20 üst düzey anahtar (`Object.keys(out)`) yazılır. Veri URI'si, görsel baytları, yanıt değerleri, OCR metni veya token/URL asla loglanmaz.
   - Türkçe `ocr.note` alanı neden adını açıkça içerir ve `ocr='images'` önerisini korur.
   - **Canlıda hata inceleme:** Kullanıcı kendi terminalinde `npx wrangler tail` çalıştırıp `ocr: 'text'` çağrısı yaparak `[canvas-ocr]` satırlarından `ai_error` / `empty_response` kök nedenini doğrudan görebilir.
3. **Desteklenmeyen sıkıştırma için düzeltilmiş devam notu:**
   - İstenen aralıktaki tüm sayfalar `unsupported_filter` ise `ocr.nextPage` üst veride korunur, ancak Türkçe not `"yeniden çağır"` demek yerine kalan sayfaların da muhtemelen aynı sıkıştırmayı kullandığını ve kontrol etmek için `pageStart=N` kullanılabileceğini belirtir.
- **Güncel test sayısı:** Hedefli paket **50 / 50**, toplam birim test paketi **882 test** (2 yeni test), `npm run build` hatasız. Bu değişiklik henüz deploy edilmedi (`feat/canvas-ocr`).
