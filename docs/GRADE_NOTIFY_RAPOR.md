# Canvas not bildirimleri

## Değişiklikler
- Canvas not kontrolü mevcut Cron Trigger üzerinden 15 dakikada bir çalışır; duyuru taraması yine yalnızca `:30` zamanında yapılır. Yeni tetikleyici eklenmedi (Workers Free sınırı hesap başına 5; yapılandırmada 2 tetikleyici var).
- Her assignment için son `graded_at` D1'de saklanır. İlk tarama mevcut notları sessizce başlangıç verisi yapar; sonraki yeni/değişmiş notlar tek Web Push içinde listelenir. EE101 bildirim dışıdır.
- Ayarlar'a varsayılan açık “Canvas notları açıklandığında anında bildirim” seçeneği eklendi.

## Test
- Otomatik: `npm test`, `npm run test:smoke`, `npm run build`
- Elle: Ayarlar'da bildirimleri ve Canvas not anahtarını aç; Canvas'ta bir assignment'ı notlandır. Bildirim en geç yaklaşık 15 dakika içinde gelmeli; aynı `graded_at` tekrar bildirilmemeli. İlk cron çalışması sessizdir.

## Dağıtım için
1. `docs/DEPLOY.md` adımlarına göre JSON, D1 ve R2 yedeklerini al.
2. Yeni migration'ı Worker'dan önce uzak D1'e uygula: `npx wrangler d1 migrations apply ritim-db --remote`
3. Root `wrangler.jsonc` içindeki Cron listesinin `wrangler.example.jsonc` ile aynı olduğunu doğrula.
4. `npm run deploy` çalıştır; Canvas `CANVAS_TOKEN` ve VAPID anahtarlarının ayarlı, bildirimin alınacağı cihazın push aboneliğinin etkin olduğunu doğrula.

Uzak migration veya deploy bu çalışma sırasında çalıştırılmadı.
