# Ritim — Komutlar ve örnek akış

> Bu dosya sadece senin için. Ajanlar bu dosyayı okumuyor: Claude Code'da okuması yasak, `AGENTS.md` de diğer
> ajanlara okumamalarını söylüyor. Bu yüzden token harcatmıyor. Bir kuralı değiştirmek istersen bu dosyayı değil,
> `AGENTS.md`'yi değiştir.

## Oturum açınca ne yazacaksın?

Hiçbir şeyi kopyalayıp yapıştırmana gerek yok. Kuralları her araç kendisi yüklüyor: Claude `CLAUDE.md` üzerinden,
Antigravity ve Copilot `AGENTS.md`'den okuyor. Sadece aşağıdaki komutlardan birini yaz.

| Ne istiyorsun | Yazacağın | Ajan ne yapar |
| :--- | :--- | :--- |
| Yeni iş planlatmak | `/gorev <kısa istek>` veya `görev yaz: …` | `docs/handoff/TASK.md`'yi yazar, kod yazmaz |
| Planı uygulatmak | `/uygula` veya `görevi uygula` | Kodu yazar, testleri çalıştırır, `docs/handoff/REPORT.md`'yi yazar |
| Sonucu kontrol ettirmek | `/incele` veya `raporu incele` | Raporu ve kod farkını okur, kararını söyler; eksik varsa önerilerini `TASK.md`'ye yazar |
| Küçük, tek seferlik iş | İsteği doğrudan yaz | Görev dosyası olmadan yapar |
| Commit | `commit et` | Sormadan commit eder (yerelde kalır) |
| GitHub'a göndermek | `pushla` | Onay ister, sonra push eder |
| Canlıya almak | `deploy et` | Yedek → migration (varsa) → deploy; onay ister |

Bir araç kuralları kendiliğinden okumuyorsa ilk mesajın başına `AGENTS.md'yi oku, sonra` ekle.

**Slash komutları:** `/gorev`, `/uygula`, `/incele` Claude Code, Antigravity ve VS Code Copilot sohbetinde
aynı çalışır; `/` yazınca listede çıkar. Komutun arkasına yazdığın metin isteğin olur (`/gorev …`); `/uygula` ve
`/incele`'nin arkasına not ekleyebilirsin. Dosyalar `.claude/skills/`, `.agents/skills/`, `.github/skills/` altında,
üçü birebir aynı: birini değiştirirsen üçünü de değiştir. Adlarda `ö` yok, çünkü VS Code Türkçe harf kabul etmiyor.

## Örnek akış

1. **Claude Code:** `/gorev okuma formuna günlük sayfa hedefi ekle`
   → `TASK.md` oluşur. İstersen açıp bak; yanlış bir şey varsa Claude'a söyle, düzeltsin.
2. **Antigravity:** `/uygula`
   → Kod yazılır, `npm test` + `npm run build` çalışır, `REPORT.md` yazılır. Bu sırada başında durman gerekmez.
3. **Claude Code (veya başka bir ajan):** `/incele`
   → "Tamam" der ya da önerilerini `TASK.md`'ye yazar. Eksik varsa herhangi bir ajana (aynısı da olur)
   `/uygula`, sonra yine `/incele`.
4. **Herhangi bir ajan:** `commit et`, sonra `pushla`.
5. **Canlıya almak istersen:** `deploy et`.
6. **Telefondan / tarayıcıdan son kontrol:** giriş yap, değişen özelliği dene.

Üç adımı tek bir ajana da yaptırabilirsin (ör. diğerinin kullanım sınırı bittiyse). Farklı bir ajanın
incelemesi iyi olur ama şart değil.

**İnceleme önerileri:** `/incele` bulduklarını emir olarak değil öneri olarak yazar: `[must]` (hata, kırık test,
kural ihlali) veya `[should]` (iyileştirme). `/uygula` her birini değerlendirir: katıldığını yapar, katılmadığını
gerekçesiyle reddeder ve raporda hangisini yapıp hangisini reddettiğini yazar. Bir `must` maddesini reddetmeden önce
sana sorar. İnceleyen reddedilen bir maddeye en fazla bir kez itiraz eder; yine anlaşamazlarsa iki görüş raporun
Özet'ine yazılır ve kararı sen verirsin. Bir maddeyi istemiyorsan `/uygula 2'yi yapma` yazman yeterli.

**Arayüz testi:** Ajanlar arayüzü (tarayıcıda uygulamayı) kendileri denemez; testleri ve kontrolleri çalıştırır,
denemen gereken adımları raporda `Senin deneyeceklerin` altına yazar ve sohbette "arayüz test edilmedi" der.
Denemelerini istersen görevde açıkça söyle: `/gorev … tarayıcıda da test et`. Bu çok daha uzun sürer.

## Ajanların izinleri (Claude Code)

- **Sormadan yapar:** dosya düzenleme (`src/`, `worker/`, `tests/`, `docs/`, `public/`, `scripts/`), testler, build,
  `git add` / `commit`, dal açma.
- **Sorar:** `git push`, `npm install`, deploy, `wrangler` komutları, migration / `package.json` / `_headers` değişikliği.
- **Asla yapmaz:** `wrangler secret`, zorla push, `git reset --hard`, `rm -rf`, `.dev.vars` / `.env` okuma.
- Antigravity bu ayarları okumuyor. Onda aynı yasakları kendi ayarlarından ayrıca gir.

## Dikkat

- İki ajan aynı anda dosya yazmasın. Biri bitirince öbürüne geç.
- Deploy sırası: yedek → migration (varsa) → deploy. Ajan bunu kendisi uyguluyor, yine de onay verirken kontrol et.
- Yedekler `C:\Projects\ritim-yedekler\` klasöründe. JSON dışa aktarımı ve R2 medya yedeği senin giriş bilgini
  istediği için onları sen alıyorsun.
- Ajanın yazdığı `TASK.md` / `REPORT.md` her görevde baştan yazılıyor. Eskileri `git log`'da duruyor.
