import { MAX_MAIL_INGEST_BYTES, MAX_SCRIPT_ITEM_BYTES } from './mail-suggestions.ts';

/** Ayarlar kartında kullanıcıya sunulan, ₺0 çalışan hazır Google Apps Script şablonu. */
export function buildAppsScriptSnippet(origin: string, token: string, gmailLabel = 'AGU'): string {
  const safeOrigin = origin.replace(/\/+$/, '');
  // Gmail aramasında etiket adındaki boşluklar "-" yazılır (label:AGU Dersler → label:AGU-Dersler).
  const safeLabel = gmailLabel.replace(/["'\\]/g, '').trim().replace(/\s+/g, '-') || 'AGU';
  return `// Ritim — Ücretsiz AGÜ Mail Aktarıcı (Google Apps Script)
// 1) Gmail'de AGÜ maillerine "${safeLabel}" etiketi basan bir filtre kur (veya altta from:agu.edu.tr kullan).
// 2) Bu kodu script.google.com'da yeni projeye yapıştır ve kaydet.
// 3) Tetikleyiciler (Triggers) -> syncAguMailsToPid -> Zaman odaklı -> 15 dakikada bir.

const PID_URL = '${safeOrigin}/api/mail-ingest';
const PID_TOKEN = '${token}';
const GMAIL_QUERY = 'label:${safeLabel} newer_than:7d';
// Etiket yerine doğrudan alan adı kullanmak istersen üstteki satırı şöyle değiştir:
// const GMAIL_QUERY = 'from:agu.edu.tr newer_than:7d';

// Mail başına en çok ${MAX_SCRIPT_ITEM_BYTES} bayt: 10 mail sunucunun ${MAX_MAIL_INGEST_BYTES} bayt sınırının altında kalır.
const MAX_ITEM_BYTES = ${MAX_SCRIPT_ITEM_BYTES};

// Yeni mail yokken bile en çok 6 saatte bir "nabız" gönderilir: Ritim'deki "Son aktarım" güncel kalır.
const PING_EVERY_MS = 6 * 60 * 60 * 1000;

function pidBytes_(value) {
  return Utilities.newBlob(JSON.stringify(value)).getBytes().length;
}

// Yalnızca HTML gövdeli duyurular boş gelmesin: stil/betik bloklarını at, etiketleri sıyır.
function pidHtmlToText_(html) {
  return String(html || '')
    .replace(/<(style|script|head)[^>]*>[\\s\\S]*?<\\/\\1>/gi, ' ')
    .replace(/<br\\s*\\/?>/gi, '\\n')
    .replace(/<\\/(p|div|li|tr|h[1-6])>/gi, '\\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \\t]+/g, ' ')
    .replace(/\\n\\s*\\n+/g, '\\n')
    .trim();
}

function pidPost_(payload) {
  const res = UrlFetchApp.fetch(PID_URL, {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + PID_TOKEN },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
  });
  return { code: res.getResponseCode(), text: res.getContentText() };
}

function syncAguMailsToPid() {
  const props = PropertiesService.getScriptProperties();
  const seenList = JSON.parse(props.getProperty('PID_SEEN_IDS') || '[]');
  const seen = new Set(seenList);

  const threads = GmailApp.search(GMAIL_QUERY, 0, 15);
  const emails = [];
  collect: for (const thread of threads) {
    for (const msg of thread.getMessages()) {
      const id = msg.getId();
      if (seen.has(id)) continue;
      let body = msg.getPlainBody() || '';
      if (!body.trim()) body = pidHtmlToText_(msg.getBody());
      const item = {
        messageId: id,
        sender: msg.getFrom().slice(0, 200),
        subject: msg.getSubject().slice(0, 300),
        body: body.slice(0, 4000),
        attachments: msg
          .getAttachments({ includeInlineImages: false })
          .map((a) => a.getName().slice(0, 120))
          .slice(0, 10),
        receivedAt: msg.getDate().getTime(),
      };
      // Emoji / Türkçe karakter yoğun gövdeler bayt olarak büyür: sığana kadar kısalt.
      while (item.body.length > 0 && pidBytes_(item) > MAX_ITEM_BYTES) {
        item.body = item.body.slice(0, Math.floor(item.body.length * 0.6));
      }
      emails.push(item);
      if (emails.length >= 10) break collect;
    }
  }
  if (!emails.length) {
    const lastPing = Number(props.getProperty('PID_LAST_PING') || 0);
    if (Date.now() - lastPing < PING_EVERY_MS) return;
    try {
      if (pidPost_({ emails: [] }).code === 200) props.setProperty('PID_LAST_PING', String(Date.now()));
    } catch (err) {
      Logger.log('Ritim nabiz gonderilemedi: ' + err);
    }
    return;
  }

  let code = 0;
  let text = '';
  try {
    const res = pidPost_({ emails });
    code = res.code;
    text = res.text;
  } catch (err) {
    Logger.log('Ritim mail-ingest ag hatasi, sonraki calismada yeniden denenecek: ' + err);
    return;
  }

  // Kalici istemci hatasi (400, 413...) ayni partiyi sonsuza dek tekrarlatmasin: parti atlanir.
  // 401/403 (anahtar iptal/yetki), 408 ve 429 (gunluk sinir) ile 5xx sonra yeniden denenir.
  const skipBatch = code >= 400 && code < 500 && code !== 401 && code !== 403 && code !== 408 && code !== 429;
  if (code === 200 || skipBatch) {
    const next = seenList.concat(emails.map((e) => e.messageId)).slice(-200);
    props.setProperty('PID_SEEN_IDS', JSON.stringify(next));
  }
  if (code === 200) props.setProperty('PID_LAST_PING', String(Date.now()));
  if (code !== 200) {
    Logger.log('Ritim mail-ingest hata ' + code + (skipBatch ? ' (parti atlandi)' : ' (yeniden denenecek)') + ': ' + text.slice(0, 300));
  }
}`;
}
