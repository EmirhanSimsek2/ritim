# Canlıya Çıkış — Faz 0–4 (Notlar, Envanter, çevrimdışı/PWA)

Bu komutları **sen**, sırayla ve `C:\Projects\ritim` içinde çalıştırırsın. Build_System ve ajanlar bu komutları
asla çalıştırmaz (canlıda gerçek kişisel veri var). Faz 5 (TR/EN dil desteği) bittiğinde bu belge güncellenir.

## 0. Ön koşullar (bir kez)

- `npx wrangler whoami` → Ritim'in bulunduğu Cloudflare hesabını göstermeli (`ritim-habit-tracker` Worker'ı ve `ritim-db`
  bu hesapta). Değilse: `npx wrangler logout` ve ardından `npx wrangler login`.
- Kök dizinde `wrangler.jsonc` olmalı (gitignore'da; `wrangler.example.jsonc`'den, gerçek `account_id` ve `database_id` ile).
- Doğrulama (hiçbir şey yüklemez): `npm run build` ve ardından `npx wrangler deploy --dry-run`. Bağlamalar listesinde
  `env.DB`, `env.MEDIA`, `env.AI` ve `env.ASSETS` görünmeli.

## 1. Yedek al (yayından önce, mutlaka)

1. Canlı uygulamada **Ayarlar → Verilerimi indir**. JSON dosyasını güvenli bir yere kaydet.
2. Veritabanının SQL kopyası (yalnızca okur; küçük veritabanında birkaç saniye sürer):
   ```
   npx wrangler d1 export ritim-db --remote --output ritim-yedek-ONCESI.sql
   ```
   Dosya kişisel veri içerir: GitHub'a ekleme, güvenli bir klasöre taşı.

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
Bekleyenler `0003_notes.sql`, `0004_inventory.sql` ve `0005_inventory_import_flag.sql`. Wrangler onay ister: `y`.
Üçü de yalnızca yeni tablo/index ve varsayılan değerli sütun ekler; mevcut kayıtlar değişmez. Eski Worker sürümü
yeni tabloları görmezden geldiği için migration'ları geri almak gerekmez.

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

## Geri alma

```
npx wrangler deployments list
npx wrangler rollback <önceki-version-id>
```
Önceki sürüme döner. Service Worker bir kez kurulmuş tarayıcılarda eski sürümün gelmesi için sayfayı bir iki kez yenilemek
gerekebilir. Veri kaybı olursa: 1. adımdaki JSON yedeğini **Ayarlar → Yedekten geri yükle** ile yükle.
