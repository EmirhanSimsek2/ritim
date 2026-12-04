@AGENTS.md

## Claude Code'a Özel Kota Koruma Kuralları
- Varsayılan model: **Sonnet**. Opus'u yalnızca karmaşık mimari kararlarda veya çözülemeyen hatalarda kullan.
- Uzun sohbetlerde bağlam %50 civarına gelince `/compact` çalıştır; görev bitince `PROJE_DURUMU.md`'yi güncelleyip `/clear` ile temiz oturuma geç.
- Rutin keşif ve toplu görevler için terminalden `agentctl.py run` (varsayılan `agy` / Gemini) kullan.
