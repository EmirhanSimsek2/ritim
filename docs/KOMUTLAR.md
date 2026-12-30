# Ritim — Komutlar ve örnek akış

> Bu dosya sadece senin için. `AGENTS.md`, ajanlara sen açıkça istemedikçe bu dosyayı okumamalarını söylüyor; bu
> yüzden normalde token harcatmıyor. Güncellemek için "KOMUTLAR.md'yi güncelle" yaz. Bir kuralı değiştirmek istersen
> bu dosyayı değil, `AGENTS.md`'yi değiştir.
>
> **Senin sözün önce gelir:** Sohbette açıkça istediğin şey `AGENTS.md`'deki kuralların ve komutların üstündedir. Canlı
> veri, gizli anahtar veya geri alınamayan bir iş söz konusuysa ajan riski söyleyip bir kez onay ister. Claude Code'un
> izin ayarlarındaki yasaklar ise yine geçerlidir.

## Oturum açınca ne yazacaksın?

Hiçbir şeyi kopyalayıp yapıştırmana gerek yok. Kuralları her araç kendisi yüklüyor: Claude `CLAUDE.md` üzerinden,
Antigravity ve Copilot `AGENTS.md`'den okuyor. Sadece aşağıdaki komutlardan birini yaz.

| Ne istiyorsun | Yazacağın | Ajan ne yapar |
| :--- | :--- | :--- |
| Repoyu baştan sona denetletmek | `/denetle` veya `/denetle <konu>` | Hiçbir dosyayı değiştirmez; sohbete puanlı bir rapor yazar |
| Yeni iş planlatmak | `/gorev <kısa istek>` veya `görev yaz: …` | `docs/handoff/TASK.md`'yi yazar, kod yazmaz |
| Planı uygulatmak | `/uygula` veya `görevi uygula` | Kodu yazar, testleri çalıştırır, `docs/handoff/REPORT.md`'yi yazar |
| Sonucu kontrol ettirmek | `/incele` veya `raporu incele` | Raporu ve kod farkını okur, kararını söyler; eksik varsa önerilerini `TASK.md`'ye yazar |
| Küçük, tek seferlik iş | İsteği doğrudan yaz | Görev dosyası olmadan yapar |
| Commit | `commit et` | Sormadan commit eder (yerelde kalır) |
| GitHub'a göndermek | `pushla` | Onay ister, sonra push eder |
| `main`'e kontrollü almak | `pull request aç`, sonra `CI geçince birleştir` | Dalı push eder, PR açar, testler geçince birleştirir |
| Canlıya almak | `deploy et` | Yedek → migration (varsa) → deploy; onay ister |

Bir araç kuralları kendiliğinden okumuyorsa ilk mesajın başına `AGENTS.md'yi oku, sonra` ekle.

**Slash komutları:** `/denetle`, `/gorev`, `/uygula`, `/incele` Claude Code, Antigravity ve VS Code Copilot sohbetinde
aynı çalışır; `/` yazınca listede çıkar. Komutun arkasına yazdığın metin isteğin olur (`/gorev …`); `/uygula` ve
`/incele`'nin arkasına not ekleyebilirsin. Dosyalar `.claude/skills/`, `.agents/skills/`, `.github/skills/` altında,
üçü birebir aynı: birini değiştirirsen üçünü de değiştir. Adlarda `ö` yok, çünkü VS Code Türkçe harf kabul etmiyor.

## Ajan ne kadar sorsun?

| Seviye | Sormadan yapar | Sorar |
| :--- | :--- | :--- |
| `dikkatli` | Kod ve testler | Her commit, push, birleştirme, deploy ve belirsizlik |
| `normal` | + commit (dalda, testler geçince), küçük kararlar | Push, birleştirme, migration ve deploy'u sen istersin |
| `serbest` | + push (açık repoya da), PR, CI geçince birleştirme, yedek alıp migration, deploy | Yalnızca aşağıdaki riskli işler |

- **Bu sohbet için:** `serbest çalış`, `normal çalış` veya `dikkatli çalış` yaz.
- **Kalıcı olarak:** terminalde `node C:\Projects\Bireysel\ai-workflow\serbestlik.mjs ritim serbest`. Geri almak için sona `normal`
  yaz; seviye yazmazsan şu anki durumu gösterir. Proje adı yerine `hepsi` yazarsan bütün projelere uygulanır. `serbest`, push, deploy ve `wrangler` için çıkan izin pencerelerini de kapatır; sohbette yazmak
  o pencereleri kapatmaz. Antigravity ve Copilot yalnızca seviyeyi okur, izin pencereleri kendi ayarlarındadır.
- **Bu projede seçtiğin (2026-12-25):** `serbest`.
- **Her seviyede sorar:** canlı veriyi silme veya üzerine yazma, gizli anahtarlar, yeni paket, özel bir repoyu ya da
  içeriğini herkese açma, para harcama, push edilmiş geçmişi değiştirme.

## Örnek akış

1. **Claude Code:** `/gorev okuma formuna günlük sayfa hedefi ekle`
   → `TASK.md` oluşur. İstersen açıp bak; yanlış bir şey varsa Claude'a söyle, düzeltsin.
2. **Antigravity:** `/uygula`
   → Kod yazılır, `npm test` + `npm run build` çalışır, `REPORT.md` yazılır. Bu sırada başında durman gerekmez.
3. **Claude Code (veya başka bir ajan):** `/incele`
   → "Tamam" der ya da önerilerini `TASK.md`'ye yazar. Eksik varsa herhangi bir ajana (aynısı da olur)
   `/uygula`, sonra yine `/incele`.
4. **Herhangi bir ajan:** `commit et`, sonra `pushla`. Büyük değişiklikte: `pull request aç`, `CI geçince birleştir`.
5. **Canlıya almak istersen:** `deploy et`.
6. **Telefondan / tarayıcıdan son kontrol:** giriş yap, değişen özelliği dene.

Üç adımı tek bir ajana da yaptırabilirsin (ör. diğerinin kullanım sınırı bittiyse). Farklı bir ajanın
incelemesi iyi olur ama şart değil.

**Denetim:** `/denetle` her şeye bakar ve uzun sürer; `/denetle güvenlik` gibi konu yazarsan yalnızca ona bakar.
Bulgular K1 (kritik), O2 (orta), D3 (düşük) gibi numaralanır. Düzeltmek istediklerini **aynı sohbette**
`/gorev K1, O2` diye yaz, çünkü rapor dosyaya kaydedilmez. Sonra akış aynı: `/uygula`, `/incele`.

**İnceleme önerileri:** `/incele` bulduklarını emir olarak değil öneri olarak yazar: `[must]` (hata, kırık test,
kural ihlali) veya `[should]` (iyileştirme). `/uygula` her birini değerlendirir: katıldığını yapar, katılmadığını
gerekçesiyle reddeder ve raporda hangisini yapıp hangisini reddettiğini yazar. Bir `must` maddesini reddetmeden önce
sana sorar. İnceleyen reddedilen bir maddeye en fazla bir kez itiraz eder; yine anlaşamazlarsa iki görüş raporun
Özet'ine yazılır ve kararı sen verirsin. Bir maddeyi istemiyorsan `/uygula 2'yi yapma` yazman yeterli.

**Arayüz testi:** Ajanlar arayüzü (tarayıcıda uygulamayı) kendileri denemez; testleri ve kontrolleri çalıştırır,
denemen gereken adımları raporda `Senin deneyeceklerin` altına yazar ve sohbette "arayüz test edilmedi" der.
Denemelerini istersen görevde açıkça söyle: `/gorev … tarayıcıda da test et`. Bu çok daha uzun sürer.

## Git ve GitHub: ne ne demek?

Sıra: **commit → push → pull request → merge → deploy**. Her adım ayrıdır; hangisinin sormadan yapılacağını serbestlik seviyesi belirler.

| Terim | Ne yapar | Yazacağın |
| :--- | :--- | :--- |
| **Commit** | Değişikliği açıklamasıyla bu bilgisayarda kaydeder. GitHub'da henüz görünmez. | `commit et` |
| **Dal (branch)** | Ana daldan (`main`) ayrı çalışma kopyası. Yarım iş ana dalı bozmaz. | `yeni dalda yap` |
| **Push** | Commit'leri GitHub'a yükler; yedek de olur. | `pushla` |
| **Pull** | Push'un tersi: GitHub'daki yeni commit'leri bu bilgisayara indirir. Başka bir cihazda çalıştıysan işe başlamadan önce yap. | `pull yap` |
| **Pull request (PR)** | "Bu dalı `main`'e al" isteği. Değişiklikleri tek sayfada görürsün. Adı benzese de pull ile aynı şey değildir. | `pull request aç` |
| **CI** | GitHub'ın testleri kendi bilgisayarında otomatik çalıştırması. Yeşil = geçti. Kırmızı = hata var, düzelmeden birleştirilmemeli. | `CI geçti mi?` |
| **Merge (birleştirme)** | PR'daki değişiklikleri `main`'e katar. | `CI geçince birleştir` |
| **Çakışma (conflict)** | Aynı satır iki yerde farklı değişmiş. Hangisinin kalacağı seçilir. | `çakışmayı çöz`; emin değilse ajan sana sorar |
| **Deploy** | Uygulamayı canlı siteye çıkarır. Merge tek başına siteyi değiştirmez. | `deploy et` |

**Ne zaman PR?** Büyük veya riskli değişikliklerde PR aç; testlerin GitHub'da da geçtiğini birleştirmeden önce görürsün. Küçük
işte `commit et` ve `pushla` yeterli.

**Hepsini tek seferde istemek:** `yeni dalda commit et, push et, pull request aç, CI geçince birleştir`

## Ajanların izinleri (Claude Code)

- **Sormadan yapar:** dosya düzenleme (`src/`, `worker/`, `tests/`, `docs/`, `public/`, `scripts/`), testler, build,
  `git add` / `commit`, dal açma.
- **Sorar:** `git push` (`serbest` komutunu çalıştırınca pencere çıkmaz), `npm install`, deploy, `wrangler` komutları, migration / `package.json` / `_headers` değişikliği.
- **Asla yapmaz:** `wrangler secret`, zorla push, `git reset --hard`, `rm -rf`, `.dev.vars` / `.env` okuma.
- Antigravity bu ayarları okumuyor. Onda aynı yasakları kendi ayarlarından ayrıca gir.

## Dikkat

- İki ajan aynı anda dosya yazmasın. Biri bitirince öbürüne geç.
- Deploy sırası: yedek → migration (varsa) → deploy. Ajan bunu kendisi uyguluyor, yine de onay verirken kontrol et.
- Yedekler `C:\Projects\Bireysel\yedekler\ritim-yedekler\` klasöründe. JSON dışa aktarımı ve R2 medya yedeği senin giriş bilgini
  istediği için onları sen alıyorsun.
- Ajanın yazdığı `TASK.md` / `REPORT.md` her görevde baştan yazılıyor. Eskileri `git log`'da duruyor.
