# Canlıya Çıkış — Faz 0–4 (Notlar, Envanter, çevrimdışı/PWA)

Bu komutları sırayla `C:\Projects\ritim` içinde çalıştır (AI ajanları bu komutları yalnızca kullanıcının açık
isteğiyle çalıştırır; canlıda gerçek kişisel veri var, yayından önce her zaman yedek al). Faz 5 (TR/EN dil desteği) bittiğinde bu belge güncellenir.

## 0. Ön koşullar (bir kez)

- `npx wrangler whoami` → Ritim'in bulunduğu Cloudflare hesabını göstermeli (`ritim-habit-tracker` Worker'ı ve `ritim-db`
  bu hesapta; Cloudflare hesabı: **`1531`'li e-posta**). Değilse: `npx wrangler logout` ve ardından `npx wrangler login`.
- Kök dizinde `wrangler.jsonc` olmalı (gitignore'da; `wrangler.example.jsonc`'den, gerçek `account_id` ve `database_id` ile).
- Doğrulama (hiçbir şey yüklemez): `npm run build` ve ardından `npx wrangler deploy --dry-run`. Bağlamalar listesinde
  `env.DB`, `env.MEDIA`, `env.AI` ve `env.ASSETS` görünmeli.

## 0.5 Yerel doğrulama (yayından önce)

```
npm test
npm run test:smoke
npm run build
```
Üçü de yeşil olmalı. İsteğe bağlı yerel uçtan uca: `npx wrangler d1 migrations apply ritim-db --local`, `npm run dev`;
giriş → not oluştur → ses yükle → çevrimdışı → tekrar çevrimiçi senkron.

## 1. Yedek al (yayından önce, mutlaka)

1. Canlı uygulamada **Ayarlar → Verilerimi indir**. JSON dosyasını güvenli bir yere kaydet.
2. Veritabanının SQL kopyası (yalnızca okur; küçük veritabanında birkaç saniye sürer):
   ```
   npx wrangler d1 export ritim-db --remote --output ritim-yedek-ONCESI.sql
   ```
   Dosya kişisel veri içerir: GitHub'a ekleme, güvenli bir klasöre taşı.
3. **R2 medya yedeği** (not ekleri: fotoğraf/ses/PDF + ders fotoğrafları). JSON yedeği ve SQL kopyası bu dosyaları
   **içermez**; yalnızca okur, artımlıdır (daha önce inen dosyalar atlanır):
   ```
   npm run backup:media -- --dry-run
   npm run backup:media
   ```
   - Varsayılan klasör `C:\Projects\ritim-yedekler\media` (`--out <klasör>` ile değişir); dosyalar `notes/` ve
     `course-photos/<ders>/w<hafta>/` altına, liste `manifest.json`'a yazılır. Sunucudan silinen dosyalar yerelde
     silinmez, `manifest.json`'da `onServer: false` olarak kalır.
   - Adres ve giriş anahtarı çevre değişkeninden okunur, yoksa terminal sorar (anahtar ekranda görünmez, diske yazılmaz):
     `$env:RITIM_URL='https://<canlı-adres>'`. Betik geçici bir oturum açar ve bitince kapatır.
   - Her dosya bir R2 B sınıfı okumasıdır (aylık 5 milyon sınır); sınır dolarsa betik durur, sonraki ay kaldığı yerden devam eder.
   - **Neden önemli:** **Ayarlar → Yedekten geri yükle** notları değiştirirken yedekte olmayan notların eklerini
     R2'den kalıcı olarak siler. Eski bir JSON yedeğini geri yüklemeden önce mutlaka bu adımı çalıştır.

## 2. R2'yi etkinleştir ve bucket'ı oluştur (bir kez)

1. dash.cloudflare.com → sol menü **R2 Object Storage** → etkinleştir (ücretsiz kota: 10 GB depolama; Cloudflare kart
   bilgisi isteyebilir, kota aşılmadıkça ücret alınmaz).
2. Bucket'ı oluştur:
   ```
   npx wrangler r2 bucket create ritim-media
   ```

## 3. Veritabanı migration'ları

```
npx wrangler d1 migrations apply ritim-db --remote
```
Bekleyenler `0003_notes.sql`, `0004_inventory.sql`, `0005_inventory_import_flag.sql` ve `0006_usage_counters.sql`.
**Faz 6 (Masaüstü Hızlı Not):** `0003`–`0006` 2026-12-05'te uygulandı; bu yayında bekleyen yalnızca `0007_device_tokens.sql`
(yalnızca yeni `device_tokens` tablosu; mevcut veriye dokunmaz, geri almada kalması zararsızdır). Migration'ı yayından **önce** uygula.
Wrangler onay ister: `y`. Dördü de yalnızca yeni tablo/index ve varsayılan değerli sütun ekler; mevcut kayıtlar değişmez. Eski Worker sürümü
yeni tabloları görmezden geldiği için migration'ları geri almak gerekmez.

## Ücretsiz kota koruması (para harcamamak için)

Cloudflare R2 ve Workers AI'da "şu tutarı geçince dur" diye bir harcama sınırı yok. Bu yüzden sınır uygulamanın
içinde (`worker/usage-budget.ts`): ücretli olabilecek her çağrıdan önce sayaçtan pay ayrılır, sınır doluysa
Cloudflare'e hiç gidilmez ve kullanıcı Türkçe bir mesaj görür.

| Kaynak | Cloudflare ücretsiz kotası | Ritim sınırı | Sınır dolunca |
|---|---|---|---|
| R2 depolama | 10 GB | 9 GB (media tablosundaki toplam) | Yeni yükleme reddedilir (507); silme serbest |
| R2 A sınıfı (yükleme) | 1 milyon/ay | 500 000/ay | Ay sonuna kadar yükleme reddedilir (429) |
| R2 B sınıfı (görüntüleme) | 10 milyon/ay | 5 milyon/ay | Ay sonuna kadar görüntüleme reddedilir (429) |
| Workers AI (yazıya dökme) | 10 000 neuron/gün | 8 000 neuron/gün (kötümser tahminle) | Ertesi güne kadar reddedilir (429) |

R2 silme işlemleri ücretsizdir ve hiç engellenmez. Ek güvenlik için (isteğe bağlı) panelde e-posta uyarısı kur:
dash.cloudflare.com → **Notifications** → **Add** → "Usage Based Billing" türü. Uyarı yalnızca haber verir, durdurmaz;
durdurma işini yukarıdaki sınırlar yapar. Workers planının **Free** olduğunu da kontrol et (Workers & Pages → Plans):
Free planda Workers, D1 ve AI sınır aşınca ücret yazmaz, yalnızca hata döner.

## 4. Yayın

```
npm run deploy
```
(`npm run build` + `wrangler deploy`.) Sonda yeni bir **Version ID** yazar; not al.

## 5. Kontrol (5 dakika)

1. Canlı adresi aç, giriş yap. Günüm, Odaklan, Alışkanlıklar ve Ayarlar eskisi gibi açılmalı; kayıtların yerinde olmalı.
2. **Notlar**: yeni not, başlık yaz, "+ Ekle → Fotoğraf/PDF" ile küçük bir görsel ekle (R2 kontrolü).
3. **Envanter**: bir parça ekle, − / + ile adedi değiştir, sayfayı yenile; değer kalmalı.
4. Telefonda: tarayıcı menüsünden "Ana ekrana ekle". Simgeye basılı tutunca Hızlı not / Sesli not / Çizim çıkmalı.
5. Uçak modu: uygulama açılmalı, üstte "Çevrimdışı — son senkron" bandı görünmeli; uçak modunu kapatınca not senkronlanmalı.
6. Faz 6: **Hesap ve ayarlar → Masaüstü Hızlı Not** kartı açılmalı. Bağlantı kodu oluştur, `ritim-quick-note.exe`'ye yapıştır
   (README "Desktop Quick Note"), Win+Alt+N ile bir not yaz; Notlar'da Gelen Kutusu'nda görünmeli. Yardımcı eski Worker sürümüne
   (geri almadan sonra) not gönderemezse notlar `%LOCALAPPDATA%\Ritim\outbox`'ta bekler, kaybolmaz.

## Geri alma

```
npx wrangler deployments list
npx wrangler rollback <önceki-version-id>
```
Önceki sürüme döner. Service Worker bir kez kurulmuş tarayıcılarda eski sürümün gelmesi için sayfayı bir iki kez yenilemek
gerekebilir. Veri kaybı olursa: 1. adımdaki JSON yedeğini **Ayarlar → Yedekten geri yükle** ile yükle (önce
`npm run backup:media`; geri yükleme yedekte olmayan notların eklerini siler).

### Proje & Odak Merkezi (`feat/project-focus-hub`) için özel yayın ve geri dönüş notu
Bu özellik yeni migration gerektirmez; ancak `Project.status` değer kümesine `parked` ve `idea` ile isteğe bağlı alanlar
(`kind`, `courseId`, `dueDate`, `location`, `parkNote`, `steps`) ve yapılandırmaya `projectWipLimit` eklenir. `5869b90` ve
daha eski Worker sürümleri bu değerleri tanımaz.
- **Yayın öncesi:** Mutlaka JSON (**Ayarlar → Verilerimi indir**) + SQL yedeği al
  (`npx wrangler d1 export <veritabanı> --remote --output <dosya>.sql`).
- **Önerilen 2 adımlı yayın (veri kaybı olmadan geri dönebilmek için):**
  1. `5869b90` üzerine yalnızca şemayı genişleten bir **uyumluluk sürümü** çık; bu sürümün Version ID'sini geri dönüş hedefi
     olarak yayın kayıtlarına yaz. Arayüz değişmez; içermesi gerekenler:
     - `src/lib/projects.ts`: `PROJECT_STATUSES` içinde `parked` ve `idea`; `projectSchema` içinde opsiyonel `kind`, `courseId`,
       `dueDate`, `location`, `parkNote`, `steps` (ve `MAX_STEPS_PER_PROJECT` / `MAX_TOTAL_STEPS` sınırları); `projectWipLimitSchema`.
     - `src/lib/model.ts`: `stateSchema` içinde `projectWipLimit: projectWipLimitSchema.optional()`.
     - `worker/index.ts`: `projectWipLimit` göndermeyen istemcide eski değeri koruyan satır.
     - Eski arayüzün çökmemesi için `sortProjects` sıra tablosunda ve durum etiketlerinde `parked` / `idea` karşılıkları.
  2. Uyumluluk sürümü canlıda doğrulandıktan sonra tam arayüz sürümünü yayınla. Geri dönüş gerekirse hedef 1. adımdaki sürümdür.
- **Tek adımda yayınlanıp `5869b90`'a ya da daha eski bir sürüme dönülecekse:**
  - Eski Worker, `parked` / `idea` durumlu tek bir proje bile varsa yapılandırmaya dokunan her kaydı (alışkanlık, hedef, ders,
    şablon…) `400` ile reddeder; eski arayüz bunu kendi başına düzeltemez.
  - Durumlar `active` / `archived`'a çekilse bile eski Worker ilk yapılandırma kaydında `steps`, `kind`, `courseId`, `dueDate`,
    `location`, `parkNote` ve `projectWipLimit` alanlarını **sessizce siler** (`strip`). Yani durum dönüşümü veri kaybını önlemez.
  - Bu yüzden geri dönmeden hemen önce **Ayarlar → Verilerimi indir** ile yeni bir JSON yedeği al. Bu dosya eski sürüme yüklenemez (eski şema
    `parked` / `idea` durumlarını reddeder); yeni sürüme yeniden çıkıldığında **Ayarlar → Yedekten geri yükle** ile yüklenerek
    kaybolan proje alanları geri getirilir. Yayın öncesi SQL yedeğine dönmek, yayından sonra girilen tüm verinin kaybı demektir.
- **Geçiş anı:** Açık kalmış eski tarayıcı sekmeleri yeni Worker ile proje düzenleyemez (istemci tarafındaki eski şema
  `parked`'ı reddeder); proje düzenlemeden önce sayfa yenilenmelidir.

## Yayın kayıtları

| Tarih | İçerik | Version ID | Geri dönüş için önceki sürüm |
|---|---|---|---|
| 2026-12-05 | Faz 0–4 + ücretsiz kota koruması (migration 0003–0006, R2 `ritim-media`) | `c5d5dcc2-ee45-4654-827b-73d18ca20dd8` | `4bb74fe6-85e0-4ba2-9347-445995c1668c` (2026-11-19) |
| 2026-12-05 22:45 | Faz 5: TR/EN dil desteği, Worker hata kodları (`code` alanı); yeni migration yok. Yedek: `C:\Projects\ritim-yedekler\ritim-yedek-FAZ5-ONCESI-2026-12-05.sql` | `1f374289-7f78-405e-ae47-f925f0962441` | `c5d5dcc2-ee45-4654-827b-73d18ca20dd8` |
| 2026-12-06 00:25 | Faz 6: Masaüstü Hızlı Not (`/api/devices`, `POST /api/quick-notes`), migration `0007_device_tokens.sql`. Yedek: `C:\Projects\ritim-yedekler\ritim-yedek-FAZ6-ONCESI-2026-12-06.sql`. Commit `29f5d01` | `d4e6fade-f46c-49e2-8f8d-f08567e09d61` | `1f374289-7f78-405e-ae47-f925f0962441` |
| 2026-12-06 01:10 | Faz 7 (§11): senkron hataları kartı, Gelen Kutusu ayıklama, yedek hatırlatıcısı; yeni migration yok. Yedek: `C:\Projects\ritim-yedekler\ritim-yedek-FAZ7-ONCESI-2026-12-06.sql`. Commit `3044507` | `be3621a3-7935-4928-bae4-eb25dbcb79ba` | `d4e6fade-f46c-49e2-8f8d-f08567e09d61` |
| 2026-12-06 02:05 | Yeni arayüz: Cam/Klasik arayüz stili, Gece paleti (yalnızca istemci; Worker ve şema değişmedi, migration yok). Yedek: `C:\Projects\ritim-yedekler\ritim-yedek-CAM-ONCESI-2026-12-06.sql`. Commit `d3a4fb8` | `cf8b3430-c199-4a98-9879-64a5f3469e7c` | `be3621a3-7935-4928-bae4-eb25dbcb79ba` |
| 2026-12-06 02:15 | Arayüz sadeleştirme: gereksiz sekme/kart açıklamaları kaldırıldı (yalnızca istemci, migration yok). Yedek: `C:\Projects\ritim-yedekler\ritim-yedek-SADELESTIRME-ONCESI-2026-12-06.sql`. Commit `31b6d06` | `1b3add57-a3bf-4899-ac76-28a4a03fe8f7` | `cf8b3430-c199-4a98-9879-64a5f3469e7c` |

Sorun olursa: `npx wrangler rollback cf8b3430-c199-4a98-9879-64a5f3469e7c` (sadeleştirmeden önceki Cam arayüze döner; şema aynı, veri kaybı yok; Cam'dan önceye `be3621a3-7935-4928-bae4-eb25dbcb79ba`; daha eskileri `d4e6fade-f46c-49e2-8f8d-f08567e09d61`, `1f374289-7f78-405e-ae47-f925f0962441`, `c5d5dcc2-ee45-4654-827b-73d18ca20dd8`, `4bb74fe6-85e0-4ba2-9347-445995c1668c`)
| 2026-12-06 13:50 | Not çöp kutusu + kaydırma, telefonda çizim kapalı, Projeler sekmesi, eksilmeyen parça, envanter Hızlı ekle (liste + AI); Worker `projects` alanını eski istemciye karşı korur, migration yok. Yedek: `C:\Projects\ritim-yedekler\ritim-yedek-PROJELER-ONCESI-2026-12-06.sql`. Commit `70f984c` | `06166ec8-d4da-42fb-9a5b-f15f0b791427` | `1b3add57-a3bf-4899-ac76-28a4a03fe8f7` |
| 2026-12-06 14:05 | Not seçenek menüsüne cam stili damla animasyonu (yalnızca istemci, migration yok). Yedek: `C:\Projects\ritim-yedekler\ritim-yedek-DAMLA-ONCESI-2026-12-06.sql`. Commit `a10a04e` | `2bc76887-b80c-4cf5-8990-a16a2660d134` | `06166ec8-d4da-42fb-9a5b-f15f0b791427` |
| 2026-12-06 15:28 | Geliştirme turu + genel kontrol düzeltmeleri: azalma uyarısı, "Aldım", proje–not bağı, aralıklı tekrar, uyku–odak içgörüsü, tembel sekmeler (ilk paket 179 kB gzip), medya yükleme yarışı, IndexedDB engel beklemesi, "Sunucuya ulaşılamıyor" etiketi. Worker şemaları yeni isteğe bağlı alanları (`minQuantity`, `spaceId`) kabul eder; migration yok. Yedek: `C:\Projects\ritim-yedekler\ritim-yedek-GELISTIRME-ONCESI-2026-12-06.sql`. Commit `7eab406` | `b2847c16-5741-4873-9c01-6700862f2ab2` | `2bc76887-b80c-4cf5-8990-a16a2660d134` |
| 2026-12-06 16:07 | Yeniden adlandırma: görünen ad PID, Hızlı Not → Kıvılcım (EN Spark), marka işareti `p.` ve yeni ikonlar (`?v=pid-1`); iç anahtarlar (`ritim-*`, Worker, D1) aynı, yalnızca istemci, migration yok. Yedek: `C:\Projects\ritim-yedekler\ritim-yedek-PID-ONCESI-2026-12-06.sql`. Commit `3027233` | `8c2a8e84-7fd2-42b1-8193-93e40101e67f` | `b2847c16-5741-4873-9c01-6700862f2ab2` |
| 2026-12-06 18:30 | İngilizce eksikleri: süre birimleri (dk/sa → min/h), 6 form/kart çeviriye taşındı, varsayılan faaliyet adları ve lib hata mesajları çevriliyor (yalnızca istemci, migration yok). Yedek: `C:\Projects\ritim-yedekler\ritim-yedek-INGILIZCE-ONCESI-2026-12-06.sql`. Commit `367949c` | `01ff402d-ede3-4885-ae55-17414e394b12` | `8c2a8e84-7fd2-42b1-8193-93e40101e67f` |
| 2026-12-06 18:20 | Envanter Hızlı ekle: PDF fatura ve ürün bağlantısından tanıma (Gemini; yalnızca istemci, migration yok). Yedek: `C:\Projects\ritim-yedekler\ritim-yedek-PDFLINK-ONCESI-2026-12-06.sql`. Commit `d2dbca4` | `069eee57-da75-4615-807f-c37609ef9e1d` | `01ff402d-ede3-4885-ae55-17414e394b12` |
| 2026-12-06 18:25 | AI modeli: kapatılan `gemini-2.5-flash` → `gemini-3.6-flash` (envanter tanıma + ses yazıya dökme), anlaşılır AI hata mesajları (yalnızca istemci, migration yok). Yedek: `C:\Projects\ritim-yedekler\ritim-yedek-GEMINI36-ONCESI-2026-12-06.sql`. Commit `739a4c8` | `c00ebc14-6949-4deb-b6b6-7a4d8b5a5b46` | `069eee57-da75-4615-807f-c37609ef9e1d` |
| 2026-12-06 18:35 | Ayarlar "Anahtarı dene" (kaydedince otomatik), Gemini/Groq ret nedeninin gösterimi, anahtarda görünmez karakter temizliği (yalnızca istemci, migration yok). Yedek: `C:\Projects\ritim-yedekler\ritim-yedek-ANAHTARDENE-ONCESI-2026-12-06.sql`. Commit `f64e05c` | `2bc5cfd0-35ea-4ac4-9e2b-5752b8dd44f8` | `c00ebc14-6949-4deb-b6b6-7a4d8b5a5b46` |
| 2026-12-06 18:55 | Panodan yapıştırma (Hızlı ekle + not ekleri), çoklu fotoğrafla envanter tanıma, Gemini düşük düşünme düzeyi (yalnızca istemci, migration yok). Yedek: `C:\Projects\ritim-yedekler\ritim-yedek-PANO-ONCESI-2026-12-06.sql`. Commit `6be20d7` | `b0a0ece1-0a2a-4d98-a058-2c2eb96a9158` | `2bc5cfd0-35ea-4ac4-9e2b-5752b8dd44f8` |
| 2026-12-06 19:08 | Envanter: Entegre kategorisi, toplu "Kategori değiştir" ve entegre öneri bandı (yalnızca istemci, migration yok; canlı parçalara otomatik dokunulmaz). Yedek: `C:\Projects\ritim-yedekler\ritim-yedek-ENTEGRE-ONCESI-2026-12-06.sql`. Commit `d32b7e0` | `8a192fb2-6adf-49e7-acc8-88e2097b93dd` | `b0a0ece1-0a2a-4d98-a058-2c2eb96a9158` |
| 2026-12-06 19:22 | Bağlantıdan ekleme: sayfayı Worker getirir (`POST /api/link-page`, oturumlu, SSRF sınırlı), metni tarayıcı çıkarır, AI okur; Groq da desteklenir, Gemini `url_context` yedek (migration yok). Yedek: `C:\Projects\ritim-yedekler\ritim-yedek-BAGLANTI-ONCESI-2026-12-06.sql`. Commit `756e3f5` | `85f1de33-5d76-4729-afcb-bfa47bc2ab33` | `8a192fb2-6adf-49e7-acc8-88e2097b93dd` |
| 2026-12-06 19:43 | Bağlantıdan ekleme hızlandırma: Worker HTMLRewriter ile sayfayı küçültür ve sıkıştırılabilir döner, AI kısa dizi biçiminde yanıt verir, hazır metinde Gemini minimal düşünme (migration yok). Yedek: `C:\Projects\ritim-yedekler\ritim-yedek-HIZ-ONCESI-2026-12-06.sql`. Commit `f41161e` | `94b6d108-78ee-4851-a5e2-8a2b2eabaa9a` | `85f1de33-5d76-4729-afcb-bfa47bc2ab33` |
| 2026-12-06 19:58 | Hızlı ekle önizlemesinde yazarken odak kaybı düzeltmesi (sabit satır anahtarı; yalnızca istemci, migration yok). Yedek: `C:\Projects\ritim-yedekler\ritim-yedek-ODAK-ONCESI-2026-12-06.sql`. Commit `abfd52a` | `87376803-9101-43ee-a095-15d65f37cff3` | `94b6d108-78ee-4851-a5e2-8a2b2eabaa9a` |
| 2026-12-06 20:12 | Ana sayfadaki Gün planı kısayol kartı ilk açılışta stilsiz kalıyordu; `.habit-home-link` stili tembel habits.css'ten workspace.css'e taşındı (yalnızca istemci, migration yok). Yedek: `C:\Projects\ritim-yedekler\ritim-yedek-KAYMA-ONCESI-2026-12-06.sql`. Commit `8e504b9` | `39ea530e-f09e-4624-8ffc-d435d5071533` | `87376803-9101-43ee-a095-15d65f37cff3` |
| 2026-12-06 20:32 | Boş bırakılan yeni not otomatik silinir: not bırakılınca (başka nota geçiş, telefonda Geri, Notlar'dan çıkış) hâlâ boşsa (`isBlankNote`) sürüm kilidiyle silinir (yalnızca istemci, migration yok). Yedek: `C:\Projects\ritim-yedekler\ritim-yedek-BOSNOT-ONCESI-2026-12-06.sql`. Commit `a322ac6` | `236c65c8-e2aa-4179-8323-6ad63c0e058b` | `39ea530e-f09e-4624-8ffc-d435d5071533` |
| 2026-12-06 22:25 | Genel inceleme düzeltmeleri (`b7dc32a`..`e96fccf`): Worker medya/R2 yarışı + 1000'lik silme + AI nöron iadesi + `/api/quick-notes` IP hız sınırı, yedekte yetim medya/gelecek tarih/not kimliği sertleştirmesi, `link-page` SSRF/MIME/6 MB akış koruması, SW Cache-First kabuk + precache 169→55 + çoklu sekme güncellemesi, outbox uçuş kilidi/rebase/çıkış mühürlemesi, notlar/projeler yarış korumaları, TipTap 6 dil (`NoteEditor` −35,4 kB gzip), i18n eksikleri, WCAG AA kontrast + reduced-motion + lightbox odak tuzağı (migration yok). Yedek: `C:\Projects\ritim-yedekler\ritim-yedek-INCELEME-ONCESI-2026-12-06.sql`. Commit `e96fccf` | `839a8972-00c3-48c7-8c1e-35777f2b3f66` | `236c65c8-e2aa-4179-8323-6ad63c0e058b` |
| 2026-12-07 13:04 | **PID v3.0.0 (Faz 1–7):** Excalidraw kaldırma (salt-okunur SVG önizleme korundu), okuma hedefi kırmızı/yeşil göstergesi, uyku içgörü hedefi, menü gruplama & Alışkanlıklar gizleme; dinamik dersler/takvim/haftalık program + iki seviyeli üstü çizme; kapsamlı cihaz anahtarları + uzak MCP (`/mcp`); R2 ders fotoğrafları + EXIF/ZIP + MCP fotoğraf okuma; PWA Web Push + saatlik Cron (`0 * * * *`) + VAPID gizli anahtarları; Apple Sağlık uyku senkronu (`POST /api/sleep-sync`); mobil/web MCP OAuth 2.1 PKCE + DCR. Migrasyonlar `0008`–`0011` uygulandı. Yedek: `C:\Projects\ritim-yedekler\ritim-yedek-V3-ONCESI-2026-12-07.sql` (82 647 bayt). Commit `42bd55d` | `e4c10e42-745b-4e14-a8a8-6b9a54520123` | `839a8972-00c3-48c7-8c1e-35777f2b3f66` |
| 2026-12-07 13:27 | Ders fotoğrafları çoklu yükleme (`multiple`, tek seferde 50 fotoğraf, önizleme ızgarası, sırayla ilerlemeli yükleme + kısmi hata kurtarma; yalnızca istemci, migration yok). Commit `4173f87` | `4d07f467-9c58-49df-8376-b718a53e7268` | `e4c10e42-745b-4e14-a8a8-6b9a54520123` |
| 2026-12-07 14:05 | Zen tarzı sol Alan Şeridi (`SpaceRail`, renkli yuvarlaklar + kısa kod) ve Windows masaüstü uygulaması için alan seçici (`GET /api/quick-notes/spaces`, `POST /api/quick-notes` `space` alanı; migration yok). Commit `abea1df` | `0bc16220-dfe4-401c-8006-e07629368a97` | `4d07f467-9c58-49df-8376-b718a53e7268` |
| 2026-12-07 14:22 | 16 renk seçeneği + özel renk seçici (`input[type=color]`), `SpaceRail`'de varsayılan kapalı açılır/kapanır ders yuvarlakları ve koyu/tema uyumlu masaüstü alan seçici (`RitimSpacePopover` + üst çubuk hızlı proje yuvarlakları; migration yok). Commit `04978a0` | `d2e11cea-664a-4715-a85d-ab795252d89b` | `0bc16220-dfe4-401c-8006-e07629368a97` |
| 2026-12-07 15:39 | **Tema Stüdyosu (`ThemeStudio`):** Zen tarzı çok noktalı sürüklenebilir ortam ışığı (Mesh/Aurora/Doğrusal, açı kadranı, armoni üretici, 6 hazır stüdyo teması), 3 bağımsız renk bölgesi (vurgu + WCAG AA otomatik kontrast, arka plan, kart yüzeyi), cam saydamlığı/bulanıklık/köşe/gren kaydırıcıları ve ilk boyama öncesi `theme.js` desteği (yalnızca istemci, migration yok). Commit `68cb218` | `47ea070f-ab60-4c07-bcf6-b26bd92cb97c` | `d2e11cea-664a-4715-a85d-ab795252d89b` |
| 2026-12-07 16:40 | v3.0.0 inceleme düzeltmeleri (K1, O1–O10, Ö1–Ö13): OAuth yetkilendirme Origin/CSRF + PKCE + başarısız giriş sınırı, DCR IP sınırı, `GET/DELETE /api/devices/oauth`, ders fotoğrafı idempotent yükleme + sayfalı liste + ZIP parçaları, Web Push uç nokta izin listesi, MCP/uyku revizyon kilitli gün yazımı, özel tema kontrastı (migration yok). Yedek: `C:\Projects\ritim-yedekler\ritim-yedek-V3-INCELEME-ONCESI-2026-12-07.sql`. Commit `1e31fa4` | `6559464b-7c96-484b-8298-451854b3cdf1` | `47ea070f-ab60-4c07-bcf6-b26bd92cb97c` |
| 2026-12-07 17:42 | Tema Stüdyosu önizleme pedi: 2. ışık noktası 12 px karolara bölünüyordu (nokta ızgarası ışık katmanlarıyla aynı `background` listesindeydi; ızgara `::before` katmanına taşındı). Yalnızca istemci, migration yok. Yedek: `C:\Projects\ritim-yedekler\ritim-yedek-TEMAPED-ONCESI-2026-12-07.sql`. Commit `73f87cc` | `17fdb9f0-0301-48ca-9f6c-2b56539a09c5` | `6559464b-7c96-484b-8298-451854b3cdf1` |
| 2026-12-07 18:05 | Tema Stüdyosu ortam ışığı Cam stilinde sayfaya ulaşmıyordu: glass.css ortam lekesi kuralı (0,4,1) özel tema kuralını (0,3,1) eziyordu; özel tema seçici öneki `[data-palette][data-style]` (0,5,1). Yalnızca istemci, migration yok. Yedek: `C:\Projects\ritim-yedekler\ritim-yedek-CAMISIK-ONCESI-2026-12-07.sql`. Commit `e4e9afb` | `0726920b-a1f0-4e3f-a072-a87fe9c30bb7` | `17fdb9f0-0301-48ca-9f6c-2b56539a09c5` |
| 2026-12-07 18:50 | Tema Stüdyosu: ışık başına yoğunluk (genel yoğunluğun yüzdesi, `theme.js` aynı hesap), adla kaydedilen şablonlar (`ritim-custom-theme-templates`, en fazla 12, bu cihazda), Mesh modunda pasif açı kadranı, ışık noktaları ped araç çubuklarının üstünde. Yalnızca istemci, migration yok. Yedek: `C:\Projects\ritim-yedekler\ritim-yedek-SABLON-ONCESI-2026-12-07.sql`. Commit `f4d71e9` | `171e4fe0-62f4-4cf1-95af-1293e8a4f956` | `0726920b-a1f0-4e3f-a072-a87fe9c30bb7` |
| 2026-12-07 19:20 | Tema Stüdyosu: Mesh modunda açı kadranı ışıkları ped merkezi etrafında döndürür (`rotateStops`; sürükleme başındaki konumlardan, geri çevirince aynen döner; ok tuşları 15°). Aurora/Doğrusal değişmedi. Yalnızca istemci, migration yok. Yedek: `C:\Projects\ritim-yedekler\ritim-yedek-MESHKADRAN-ONCESI-2026-12-07.sql`. Commit `6111b22` | `a373e325-6a06-421e-8977-f2fd14def432` | `171e4fe0-62f4-4cf1-95af-1293e8a4f956` |
| 2026-12-07 19:15 | AGÜ Mail Öneri Hattı (Faz 7 A): Gmail → Google Apps Script → `POST /api/mail-ingest` (Bearer `mail-ingest` kapsamı, günde 100 mail, Workers AI alt tavanı 3 000 nöron + kural tabanlı yedek), onaylı öneriler (`GET /api/mail-suggestions`, `POST /api/mail-suggestions/:id/resolve`), acil mail push tercihi. Migrasyon `0012_mail_suggestions.sql` (yeni tablo + `notification_prefs.mail_enabled DEFAULT 1`; Worker'dan **önce** uygulanmalı, eski Worker'a geri dönüş güvenli). Yedek: `C:\Projects\ritim-yedekler\ritim-yedek-MAIL-ONCESI-2026-12-07.sql`. Commit `1c7f01b` | `9ea73ef6-b2e9-4480-a8b8-400a922242a1` | `a373e325-6a06-421e-8977-f2fd14def432` |
| 2026-12-07 19:40 | AGÜ mail kalite düzeltmeleri: aynı duyurunun kopyaları (gönderen + konu, 48 saat) tek öneri, kampüs etkinliği duyuruları elenir, Ayarlar "Son aktarım" (`device_tokens.last_used_at`) yazılır, "dersler online" değişiklik sayılır (migration yok). Yedek: `C:\Projects\ritim-yedekler\ritim-yedek-MAILKALITE-ONCESI-2026-12-07.sql`. Commit `cd8def1` | `0711f8c5-fd70-4c64-b854-3262633c4079` | `9ea73ef6-b2e9-4480-a8b8-400a922242a1` |
| 2026-12-07 20:00 | Workers AI modeli değişti: `@cf/meta/llama-3.1-8b-instruct` 2026-05-30'da kaldırılmıştı (mail önerisi ve sesli not özeti sessizce yedeğe düşüyordu) → `@cf/meta/llama-3.3-70b-instruct-fp8-fast`; okunur kural tabanlı mail özeti, öneri kartında "Gmail'de aç" bağlantısı (migration yok). Yedek: `C:\Projects\ritim-yedekler\ritim-yedek-MAIL-AI-MODEL-ONCESI-2026-12-07.sql`. Commit `48501e7` | `ecb7b057-ab36-4aad-a7d5-3d93c6812aba` | `0711f8c5-fd70-4c64-b854-3262633c4079` |
| 2026-12-07 20:05 | "Gmail'de aç" bağlantısı hesap seçiminde `?authuser=<e-posta>` kullanır (Gmail `/mail/u/<e-posta>/` biçimini 404 ile reddediyordu). Yedek: `C:\Projects\ritim-yedekler\ritim-yedek-GMAIL-LINK-ONCESI-2026-12-07.sql`. | `5cdebfba-67ac-4636-8401-77180e7e6b8a` | `ecb7b057-ab36-4aad-a7d5-3d93c6812aba` |
| 2026-12-09 16:28 | **Proje & Odak Merkezi (`feat/project-focus-hub`) + Günüm Azalan parçalar görünürlük anahtarı:** 5 proje durumu (`active/parked/idea/done/archived`), ortak WIP sınırı (`projectWipLimit`, varsayılan 2, takas diyalogu + yumuşak aşım), tür/ders/teslim/konum/park notu/adımlar, sessiz aktif proje dürtüsü, yaklaşan sınav uyarısı, katlanabilir BOM, Günüm `ActiveProjectsCard` + bugünkü Gün Planı esnek blok bağlantısı, MCP `list_projects` WIP/aktif özeti ve Ayarlar › Görünüm'de Azalan parçalar kartı anahtarı (`ritim-show-low-stock`). Migration yok. Yedek: `C:\Projects\ritim-yedekler\ritim-yedek-PROJE-ODAK-ONCESI-2026-12-09.sql`. Commits `448b19a..c5f3459`. *(Not: tek adımda yayınlandı; `5cdebfba`'ya geri dönmeden önce JSON dışa aktarımı gerekir.)* | `20174af0-8066-4a16-9791-b5d5a3de33c3` | `5cdebfba-67ac-4636-8401-77180e7e6b8a` |
