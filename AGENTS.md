# AGENTS.md — ritim

> Profil: **Web Uygulaması (Node / Frontend / Backend)** (`web`)
> Bu dosya Claude Code, Antigravity (`agy`) ve diğer tüm agent araçları için ortak anayasadır.
> Token tasarrufu için bu dosyayı **150 satırın altında** tut.

## Kullanıcı ve Çalışma Tarzı
- Dil: **Türkçe** yanıt ver (kod, dosya adları ve standart teknik terimler İngilizce olabilir).
- Öğretici ol: Kritik mühendislik kararlarının *nedenini* 1-2 cümleyle açıkla.
- Minimum ve temiz değişiklik yap; görev kapsamı dışındaki dosyalara dokunma.

## Maliyet ve Kalite Kuralları
1. **Deterministik önce:** Derleme, test, ERC/DRC gibi kontroller AI incelemesinden önce çalışır.
2. **Temiz bağlam:** Her görev tek seferlik odaklı çalışır; durum sohbette değil `PROJE_DURUMU.md`, `TASKS.md` ve Git geçmişinde tutulur.
3. **Bulgu disiplini:** İncelemelerde yalnızca gerçek sorunları `KRİTİK / ÖNEMLİ / ÖNERİ` olarak raporla; körü körüne değişiklik yapma.
4. **Şeffaflık:** Emin olmadığın donanım/yazılım varsayımını uydurma; `PROJE_DURUMU.md` içinde "Açık Sorular" kısmına yaz.

## Profile Özel Kurallar (web)
- Gizli anahtarları (API key, token) asla koda gömme; `.env.example` / `.dev.vars.example` kullan, gerçek değerler gitignore'daki `.env.local` / `.dev.vars` dosyasında kalır.
- Yeni npm paketi gerekiyorsa yalnızca `package.json`'a tam sürümle ekle; kurulumu (`npm install`) Tier 0 kapısı yapar. Kurulum betiği (postinstall) gerektiren paketlerden kaçın.
- Bileşenleri küçük, okunabilir ve yeniden kullanılabilir tut.
- React kökü bir `ErrorBoundary` ile sarılı olmalı: çalışma zamanı hatasında boş ekran yerine anlaşılır hata + kurtarma (yeniden yükle / verileri dışa aktar) ekranı görünsün.
- Kullanıcı arayüzünü değiştiren görevlerde derlenmiş uygulamanın gerçekten açıldığını (mount) doğrulayan `npm run test:smoke` testi olmalı; yoksa ilk arayüz görevinde ekle. Yalnızca `build` geçmesi beyaz ekranı yakalamaz.
- Her değişiklikte lint/test/build kontrolünden geçmeden görevi bitmiş sayma; mevcut testleri silme veya zayıflatma.
- Cloudflare Workers / D1 / R2 projelerinde uzak ortama dokunan komut (`wrangler deploy`, `wrangler d1 ... --remote`, `wrangler secret put`, `wrangler r2 ... --remote`) asla çalıştırma veya script'e ekleme; doğrulama yerelde (`wrangler dev --local`, bellek-içi D1/R2 taklitleri) yapılır.
- Veritabanı şemasını yalnızca yeni numaralı migrasyon dosyasıyla değiştir; uygulanmış migrasyon dosyalarını düzenleme.
- `public/_headers` içindeki güvenlik başlıklarını (CSP vb.) gevşetirken yalnızca gereken kaynağı ekle ve nedenini yaz; `unsafe-eval` veya joker (`*`) kaynak ekleme.

## Ritim'e Özel Kurallar
- **Canlı veri:** Uzak Cloudflare komutu yok; Worker/D1/R2 yalnızca testlerdeki bellek-içi taklitlerle ve yerel `wrangler dev` ile doğrulanır.
- **Şartname:** Görevin atıf yaptığı `docs/NOTLAR_YOL_HARITASI.md` bölümünü (§) önce oku; yalnızca onu uygula.
- **Sıfır regresyon:** `PUT /api/state` + 409 kilidi, gelecek tarih korumaları, uyku doğrulaması, parçalı yedekleme ve mevcut testlerin tamamı (başlangıçtaki 107, v3.0.0'da 608) aynen kalır.
- **Stil:** Tailwind yok. Yeni stiller ayrı `src/*.css` dosyasında, renkler yalnızca palet değişkenleriyle (`--paper`, `--ink`, `--green`, …); 7 palet × açık/koyu temada WCAG AA (≥ 4,5) okunur olmalı.
- **Testler:** Node yerleşik koşucusu, `.ts` uzantılı importlar; bileşen testleri `renderToStaticMarkup` ile yazılır ve bileşeni `tests/helpers/load-tsx.mjs` içindeki `loadComponent(yol, import.meta.url, mocks)` ile yükler. Yükleyicinin kopyasını test dosyasına yazma. Eşlemede olmayan yerel içe aktarmalar otomatik çözülür; `mocks`'u yalnızca ağır/tembel modülleri (TipTap vb.) yer tutucuyla değiştirmek için kullan. Bir bileşene yeni yerel içe aktarma eklediğinde testteki mock listesine eklemen gerekmez.
- **Arayüz dili:** Varsayılan Türkçe; her yeni metin `src/i18n/tr.ts` + `src/i18n/en.ts`'e aynı anahtar ve aynı `{param}` yer tutucularıyla eklenir (`tests/i18n.test.mjs`).
- **Büyük bağımlılıklar ve yeni sekme/görünümler** (TipTap dilleri, ayar kartları, paneller) `React.lazy` / dinamik `import()` ile yüklenir; ilk açılış paketi şişmez.
- **Smoke testleri:** `tests/smoke/harness.mjs` + durum başına bir `tests/smoke/<durum>.smoke.mjs` dosyası (her dosya ayrı Node sürecinde tek durumu mount eder). Aynı dosyaya ikinci durum ekleme, `entry.js`'i sorgu parametresiyle içe aktarma: tembel parçalar varken `main.tsx` iki kez çalışır.
