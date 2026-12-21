# Ritim — Komutlar ve örnek akış

> Bu dosya sadece senin için. Ajanlar bu dosyayı okumuyor: Claude Code'da okuması yasak, `AGENTS.md` de diğer
> ajanlara okumamalarını söylüyor. Bu yüzden token harcatmıyor. Bir kuralı değiştirmek istersen bu dosyayı değil,
> `AGENTS.md`'yi değiştir.

## Oturum açınca ne yazacaksın?

Hiçbir şeyi kopyalayıp yapıştırmana gerek yok. Kuralları her araç kendisi yüklüyor: Claude `CLAUDE.md` üzerinden,
Antigravity ve Copilot `AGENTS.md`'den okuyor. Sadece aşağıdaki komutlardan birini yaz.

| Ne istiyorsun | Yazacağın | Ajan ne yapar |
| :--- | :--- | :--- |
| Yeni iş planlatmak | `görev yaz: <kısa istek>` | `docs/handoff/TASK.md`'yi yazar, kod yazmaz |
| Planı uygulatmak | `görevi uygula` | Kodu yazar, testleri çalıştırır, `docs/handoff/REPORT.md`'yi yazar |
| Sonucu kontrol ettirmek | `raporu incele` | Raporu ve kod farkını okur, kararını sohbette söyler |
| Küçük, tek seferlik iş | İsteği doğrudan yaz | Görev dosyası olmadan yapar |
| Commit | `commit et` | Sormadan commit eder (yerelde kalır) |
| GitHub'a göndermek | `pushla` | Onay ister, sonra push eder |
| Canlıya almak | `deploy et` | Yedek → migration (varsa) → deploy; onay ister |

Bir araç kuralları kendiliğinden okumuyorsa ilk mesajın başına `AGENTS.md'yi oku, sonra` ekle.

## Örnek akış

1. **Claude Code:** `görev yaz: okuma formuna günlük sayfa hedefi ekle`
   → `TASK.md` oluşur. İstersen açıp bak; yanlış bir şey varsa Claude'a söyle, düzeltsin.
2. **Antigravity:** `görevi uygula`
   → Kod yazılır, `npm test` + `npm run build` çalışır, `REPORT.md` yazılır. Bu sırada başında durman gerekmez.
3. **Claude Code (veya başka bir ajan):** `raporu incele`
   → "Tamam" ya da "şunlar eksik" der. Eksik varsa: `şunları düzelt` veya Antigravity'ye yine `görevi uygula`.
4. **Herhangi bir ajan:** `commit et`, sonra `pushla`.
5. **Canlıya almak istersen:** `deploy et`.
6. **Telefondan / tarayıcıdan son kontrol:** giriş yap, değişen özelliği dene.

Mümkünse inceleme işini uygulayan ajandan farklı bir ajana yaptır.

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
