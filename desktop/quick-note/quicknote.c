/*
 * Ritim Kıvılcım (eski adlarıyla Ritim Hızlı Not, PID Kıvılcım) — Windows yardımcısı (§10 Faz B, docs/NOTLAR_YOL_HARITASI.md).
 *
 * Odak penceresi: ikinci kısayol (varsayılan Win+Alt+O) Ritim'in yalnızca Odak kartını gösteren küçük bir Edge
 * uygulama penceresini (`/odak`, `npm run install:app` ile aynı profil) gösterir / gizler.
 * Pencere arkada gizli hazır bekler (Edge'in her seferinde baştan açılması ~0,5–2 sn sürer): kısayol Spark kadar
 * hızlıdır. Tepside "hep üstte" ve "hazır tut" açılıp kapatılabilir.
 *
 * Sistem geneli kısayolla (varsayılan Win+Alt+N) küçük bir not penceresi açar; not önce diske
 * (%LOCALAPPDATA%\Ritim\outbox\<uuid>.json) atomik yazılır, sonra arka plandaki gönderici iş parçacığı
 * POST /api/quick-notes ile Ritim'e iletir. 2xx gelmeden dosya asla silinmez; 401'de kuyruk bekler,
 * 400/413'te not "failed" klasörüne taşınır (silinmez).
 *
 * Bağımlılık yok: yalnızca Windows'un kendi kitaplıkları (WinHTTP, DPAPI, DWM, Shell, BCrypt, IP Helper).
 * Derleme: npm run build:desktop  (scripts/build-desktop.mjs; gcc/MSYS2 UCRT64)
 *
 * Komut satırı:
 *   (argümansız)        tepsi + kısayol; bağlı değilse bağlantı penceresini açar
 *   --background        Windows açılışı için: sessiz başlar
 *   --pair <kod>        bağlantı kodunu doğrular ve kaydeder (pencere açmaz)
 *   --send <metin>      notu kuyruğa yazar ve bir kez göndermeyi dener (pencere açmaz)
 *   --flush             kuyruğu bir kez göndermeyi dener
 *   --selftest          saf mantık testleri (build sırasında çalışır)
 *   --version           sürümü yazar
 *   --quit              çalışan kopyayı (aynı veri klasörü) kapatır; taslak diske yazılır (npm run install:desktop)
 * RITIM_QN_HOME ortam değişkeni veri klasörünü değiştirir (testler gerçek kurulumuna dokunmaz).
 */
#ifndef UNICODE
#define UNICODE
#endif
#ifndef _UNICODE
#define _UNICODE
#endif
#define WIN32_LEAN_AND_MEAN
#define WINVER 0x0A00
#define _WIN32_WINNT 0x0A00
#include <winsock2.h>
#include <windows.h>
#include <shellapi.h>
#include <winhttp.h>
#include <dwmapi.h>
#include <shellscalingapi.h>
#include <dpapi.h>
#include <bcrypt.h>
#include <iphlpapi.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <wchar.h>
#include <wctype.h>
#include "palette.gen.h"

/* Sürüm derleme betiğinden gelir (package.json sürümü + git kısa özeti). */
#ifndef QN_VERSION
#define QN_VERSION "dev"
#endif
#define QN_VERSION_W L"" QN_VERSION

/* ---------------------------------------------------------------- Metinler (tek yerde) */
#define APP_NAME            L"Ritim Kıvılcım"
/* Pencereyi bulmak için iç kimlik (FindWindow/--quit): eski kurulu sürümle uyum için görünen addan bağımsız, değiştirme. */
#define INSTANCE_TITLE      L"Ritim Hızlı Not"
#define T_EYEBROW_NOTE      L"KIVILCIM"
#define T_EYEBROW_PAIR      L"RİTİM'E BAĞLAN"
#define T_PLACEHOLDER_NOTE  L"Aklındakini yaz… #etiket ekleyebilirsin"
#define T_PLACEHOLDER_PAIR  L"Bağlantı kodunu buraya yapıştır (ritim1|…)"
#define T_HINT_NOTE         L"Enter kaydet   ·   Shift+Enter yeni satır   ·   Esc vazgeç"
#define T_PILL_NOTE         L"Gelen Kutusu"
#define T_PILL_PAIR         L"Ritim'e bağlan"
#define T_PILL_HOTKEY       L"Kısayolu değiştir"
#define T_PILL_FOCUS_HOTKEY L"Odak kısayolu"
#define T_KBD_NEWLINE       L"Shift+Enter"
#define T_KBD_NEWLINE_LABEL L"yeni satır"
#define T_KBD_SPACE         L"Ctrl+Tab"
#define T_KBD_SPACE_LABEL   L"alan"
#define T_KBD_ESC           L"Esc"
#define T_KBD_ESC_LABEL     L"vazgeç"
#define T_SPACE_PROJECTS    L"Projeler"
#define T_SPACE_COURSES     L"Dersler"
#define T_BUTTON_SAVE       L"Kaydet  ↵"
#define T_BUTTON_PAIR       L"Bağlan  ↵"
#define T_HINT_KEPT         L"Taslak duruyor: devam etmek için pencereye tıkla ya da %ls kısayolunu kullan"
#define T_HINT_PAIR         L"Ritim → Hesap ve ayarlar → Masaüstü Kıvılcım → Bağlantı kodu oluştur. Kodu yapıştırıp Enter'a bas; Esc kapatır."
#define T_EYEBROW_HOTKEY    L"KISAYOLU DEĞİŞTİR"
#define T_PLACEHOLDER_HOTKEY L"Yeni tuş birleşimine bas (ör. Ctrl+Alt+Space)"
#define T_HINT_HOTKEY       L"Win/Ctrl/Alt/Shift + harf, rakam, F1–F24 ya da Space   ·   Enter kaydet   ·   Esc vazgeç"
#define T_HOTKEY_INVALID    L"Bu birleşim kullanılamaz: en az bir Win/Ctrl/Alt/Shift ile bir harf, rakam, F tuşu ya da Space gerekir."
#define T_HOTKEY_BUSY       L"Bu kısayol başka bir uygulamada kullanılıyor; başka bir birleşim dene."
#define T_HOTKEY_EMPTY      L"Önce yeni tuş birleşimine bas."
#define T_HOTKEY_SAVED      L"Yeni kısayol: %ls"
#define T_FOCUS_HOTKEY_SAVED L"Yeni Odak kısayolu: %ls"
#define T_HOTKEY_SAME       L"Bu birleşim diğer Kıvılcım kısayolunda kullanılıyor; başka bir birleşim dene."
#define T_EMPTY             L"Boş not kaydedilemez."
#define T_PASTE_TRUNCATED   L"Metin 20.000 karakter sınırını aştı; fazlası kırpıldı."
#define T_ESC_CONFIRM       L"Yazdığın silinecek. Silmek için Esc'ye tekrar bas; devam etmek için yazmayı sürdür."
#define T_SAVE_FAILED       L"Not diske yazılamadı."
#define T_PAIR_INVALID      L"Bu bir Ritim bağlantı kodu değil."
#define T_PAIR_CHECKING     L"Doğrulanıyor…"
#define T_PAIR_REJECTED     L"Kod geçersiz ya da cihaz kaldırılmış. Ayarlardan yeni kod oluştur."
#define T_PAIR_OFFLINE      L"Kod kaydedildi; bağlantı gelince doğrulanacak."
#define T_PAIR_OK           L"Bağlandı. Artık not yazabilirsin."
#define T_PAIR_SAVE_FAILED  L"Kod kaydedilemedi."
#define T_STATUS_PENDING    L"%d not bekliyor"
#define T_STATUS_AUTH       L"Bağlantı yenilenmeli"
#define T_TIP_READY         L"Ritim Kıvılcım — hazır (%ls)"
#define T_TIP_PENDING       L"Ritim Kıvılcım — %d not gönderilmeyi bekliyor"
#define T_TIP_UNPAIRED      L"Ritim Kıvılcım — bağlı değil"
#define T_TIP_AUTH          L"Ritim Kıvılcım — bağlantı yenilenmeli"
#define T_MENU_WRITE        L"Not yaz\t%ls"
#define T_MENU_CONNECT      L"Ritim'e bağlan…"
#define T_MENU_PENDING      L"%d not gönderilmeyi bekliyor"
#define T_MENU_SEND         L"Bekleyenleri şimdi gönder"
#define T_MENU_THEME        L"Tema"
#define T_THEME_SYSTEM      L"Windows ile aynı"
#define T_THEME_LIGHT       L"Açık"
#define T_THEME_DARK        L"Koyu"
#define T_MENU_AUTOSTART    L"Windows ile başlat"
#define T_MENU_HOTKEY       L"Kısayolu değiştir…\t%ls"
#define T_MENU_FOCUS        L"Odak penceresi\t%ls"
#define T_MENU_FOCUS_TOP    L"Odak penceresi hep üstte"
#define T_MENU_FOCUS_WARM   L"Odak penceresini hazır tut"
#define T_MENU_FOCUS_HOTKEY L"Odak kısayolunu değiştir…\t%ls"
#define T_MENU_PAIR         L"Bağlantı kodunu değiştir…"
#define T_MENU_FOLDER       L"Veri klasörünü aç"
#define T_MENU_EXIT         L"Çıkış"
#define T_MENU_VERSION      L"Sürüm %ls"
#define T_BALLOON_READY     L"%ls ile her yerden not alabilirsin; %ls Odak penceresini açar."
#define T_BALLOON_FOCUS_HOTKEY L"%ls (Odak penceresi) başka bir uygulama tarafından kullanılıyor. Tepsi menüsünden \"Odak kısayolunu değiştir…\" ile başka bir birleşim seç."
#define T_BALLOON_NO_EDGE   L"Odak penceresi açılamadı: Microsoft Edge bulunamadı."
#define T_BALLOON_HOTKEY    L"%ls başka bir uygulama tarafından kullanılıyor. Tepsi menüsünden \"Kısayolu değiştir…\" ile başka bir birleşim seç."
#define T_BALLOON_AUTH      L"Bağlantı geçersiz; notların güvende bekliyor. Tepsi menüsünden yeni bağlantı kodu gir."
#define T_BALLOON_FAILED    L"Bir not sunucu tarafından reddedildi ve failed klasörüne taşındı."

/* ---------------------------------------------------------------- Sabitler */
#define WM_APP_TRAY        (WM_APP + 1)
#define WM_APP_SYNC        (WM_APP + 2)
#define WM_APP_SHOW        (WM_APP + 3)
#define WM_APP_PAIRED      (WM_APP + 4)
#define WM_APP_SPACES      (WM_APP + 5)
#define MAX_SPACES         48
#define SPACES_REFRESH_MS  60000ULL
#define HOTKEY_ID          1
#define FOCUS_HOTKEY_ID    2
#define TRAY_ID            1
#define MAX_TEXT           20000
#define MAX_FILE_BYTES     200000
#define BACKOFF_MIN_MS     5000
#define BACKOFF_MAX_MS     300000
#define HTTP_TIMEOUT_MS    15000
#define QN_DEFAULT_HOTKEY     L"Win+Alt+N"
/* Win+Alt+F olmaz: RegisterHotKey başarılı olsa da Windows kabuğu onu Geri Bildirim Merkezi için önce yakalar. */
#define QN_DEFAULT_FOCUS_HOTKEY L"Win+Alt+O"
/* Odak penceresi: web tarafı (src/lib/focus-window.ts) bu yolu tanır ve başlığı sabit yazar; pencere başlıkla
   bulunur. İkisi tests/focus-window.test.mjs ile eşlenir. */
#define FOCUS_WINDOW_TITLE    L"Ritim Odak"
/* Ayrı yol şart: Edge uygulama penceresi boyutunu host + yol başına hatırlar (sorgu yok sayılır); "/?…" olsaydı ana
   Ritim penceresi de mini boyutta açılırdı. */
#define FOCUS_WINDOW_PATH     L"/odak"
/* Bağlı değilken kullanılan adres: scripts/desktop-app-shortcut.mjs DEFAULT_APP_URL ile aynı. */
#define QN_DEFAULT_APP_ORIGIN L"https://ritim-habit-tracker.sotm-proje-merkezi.workers.dev"
/* Mini oynatıcı boyutu (DIP, Edge başlık çubuğu dahil): yalnızca süre ve birkaç düğme. Edge uygulama pencerelerinin
   son boyutunu hatırladığı için her açılışta yeniden uygulanır (focus_apply_size). */
#define FOCUS_WINDOW_W        340
#define FOCUS_WINDOW_H        180
#define FOCUS_TIMER_ID        8
#define FOCUS_PREWARM_TIMER_ID 9
#define FOCUS_PREWARM_DELAY_MS 1500 /* açılışta ve pencere kapatıldıktan sonra (Edge sürecinin kapanması beklenir) */
#define FOCUS_PREWARM_LOGIN_MS 8000 /* Windows açılışında (--background): oturum açılışını yavaşlatmamak için */
#define FOCUS_WAIT_MS         100
#define FOCUS_WAIT_TICKS      120 /* 100 ms × 120 = 12 s: Edge soğuk açılışı */
#define QN_DEFAULT_PALETTE    L"youtube"
#define QN_DEFAULT_THEME      L"dark"
#define RUN_KEY            L"Software\\Microsoft\\Windows\\CurrentVersion\\Run"
#define RUN_VALUE          L"RitimQuickNote"
#define WINDOW_CLASS       L"RitimQuickNoteWindow"
#define POPOVER_CLASS      L"RitimSpacePopover"
#define MAX_HEADER_ORBS    8

#define QN_DWMWA_CORNER    33
#define QN_DWMWA_BORDER    34
#define QN_DWMWCP_ROUND    2
#define QN_DWMWA_DARK      20
#define ANIM_TIMER_ID      7
#define ANIM_STEPS         9
#define ANIM_RISE          12

enum { IDM_WRITE = 100, IDM_SEND, IDM_AUTOSTART, IDM_PAIR, IDM_FOLDER, IDM_EXIT,
       IDM_THEME_SYSTEM, IDM_THEME_LIGHT, IDM_THEME_DARK, IDM_HOTKEY,
       IDM_FOCUS, IDM_FOCUS_TOPMOST, IDM_FOCUS_HOTKEY, IDM_FOCUS_WARM,
       IDM_SPACE_INBOX = 300, IDM_SPACE_BASE = 301 };

#define RGBHEX(v) RGB(((v) >> 16) & 0xff, ((v) >> 8) & 0xff, (v) & 0xff)

typedef enum { MODE_NOTE, MODE_PAIR, MODE_HOTKEY } PopupMode;
typedef enum { FLUSH_DONE, FLUSH_RETRY, FLUSH_AUTH, FLUSH_UNPAIRED } FlushResult;
typedef enum { PAIR_OK, PAIR_OFFLINE, PAIR_REJECTED } PairResult;

typedef struct {
  wchar_t origin[256];
  char token[65];      /* 64 küçük harf hex; boşsa bağlı değil */
  wchar_t palette[16];
  wchar_t theme[8];    /* system | light | dark */
  wchar_t hotkey[64];
  UINT hotMods, hotVk;
  wchar_t focusHotkey[64];
  UINT focusMods, focusVk;
  BOOL focusTopmost;
  BOOL focusPrewarm;
} Config;

typedef struct {
  wchar_t origin[256];
  char token[65];
  wchar_t palette[16];
  wchar_t theme[8];
} Pairing;

typedef struct {
  char type[12];       /* "project" | "course" */
  char id[64];
  wchar_t name[64];
  wchar_t code[16];
  unsigned int color;  /* 0xRRGGBB */
} SpaceItem;

/* Dizinler çizim anındaki kopyaya aittir; arka plan yenilemesi listeyi kaydırabileceği için tıklamada
   tür+kimlikle güncel listeden yeniden çözülür (space_find). */
typedef struct {
  RECT rc;
  int spaceIdx;
  char spaceType[12];
  char spaceId[64];
} HeaderOrb;

enum { PROW_INBOX, PROW_SPACE, PROW_HEADER, PROW_COURSES_TOGGLE, PROW_SEP };

typedef struct {
  int kind;
  int spaceIdx;
  RECT rc;
  wchar_t label[96];
  wchar_t badge[20];
  unsigned int color;
  char spaceType[12];
  char spaceId[64];
} PopRow;

/* ---------------------------------------------------------------- Durum */
static HINSTANCE g_inst;
static HWND g_wnd, g_edit, g_popWnd;
static WNDPROC g_editProc;
static int g_editFirstLine = 0;
static HFONT g_font, g_fontSmall, g_fontEyebrow, g_fontPill;
/* Kaydet düğmesi, hedef alan hapı ve başlık renkli yuvarlakları; açılış animasyonu. */
static RECT g_btnRect, g_pillRect;
static HeaderOrb g_orbs[MAX_HEADER_ORBS];
static int g_orbCount;
static int g_hoverOrb = -1;
static BOOL g_mainTrackLeave;
static BOOL g_menuOpen;
static SpaceItem g_spaces[MAX_SPACES];
static int g_spaceCount;
static int g_selectedSpace = -1; /* -1: Gelen Kutusu */
static ULONGLONG g_spacesFetchedAt;
static PopRow g_popRows[MAX_SPACES + 8];
static int g_popRowCount;
static int g_popHover = -1;
static BOOL g_popShowCourses;
static BOOL g_popTrackLeave;
/* Uzun alan listesinde popover ekranın %70'iyle sınırlanır; içerik tekerlek/ok tuşlarıyla kayar. */
static int g_popScroll, g_popContentH, g_popViewH;
static int g_animStep, g_animY;
static UINT g_dpi = 96;
static PopupMode g_mode = MODE_NOTE;
/* Kısayol yakalama kipinde basılan birleşim; not kipinden çıkarken taslak burada saklanır. */
static UINT g_capMods, g_capVk;
static wchar_t *g_noteDraft;
static RitimColors g_c;
static HBRUSH g_fieldBrush;
static wchar_t g_status[256];
static BOOL g_statusError;
static BOOL g_verifying;
/* Yazı varken odak kaybedilince pencere gizlenmez; sönük görünür ve yerinde bekler. */
static BOOL g_inactive;
/* Yazı varken ilk Esc uyarır, ESC_CONFIRM_MS içinde ikinci Esc siler (kazara silmeye karşı). */
static DWORD g_escArmedAt;
#define ESC_CONFIRM_MS 3000
static NOTIFYICONDATAW g_nid;
static HICON g_icon;
static UINT g_taskbarCreated;
static BOOL g_hotkeyOk;
static BOOL g_focusHotkeyOk;
/* Kısayol yakalama penceresi hangi kısayolu değiştiriyor: not (HOTKEY_ID) ya da Odak (FOCUS_HOTKEY_ID). */
static int g_hotTarget = HOTKEY_ID;
static int g_focusWait;
/* Odak penceresi: başlatıldıktan sonra bulunduğunda gizlenecek mi (hazırda bekletme) yoksa gösterilecek mi. */
typedef enum { FOCUS_IDLE, FOCUS_PENDING_HIDE, FOCUS_PENDING_SHOW } FocusPending;
static FocusPending g_focusPending;
static HWND g_focusWnd;
static HWINEVENTHOOK g_focusShowHook, g_focusNameHook, g_focusDestroyHook;
/* Edge uygulama penceresinin sayfa yüklenmeden önceki başlığı ("<host>_/"): gizleme bu anda yapılır. */
static wchar_t g_focusBootTitle[300];
static const wchar_t *g_fontFace = L"Segoe UI";

static wchar_t g_home[MAX_PATH], g_outbox[MAX_PATH], g_failed[MAX_PATH], g_ini[MAX_PATH], g_spacesFile[MAX_PATH];
static Config g_cfg;
static CRITICAL_SECTION g_cfgLock;
static HANDLE g_wake;
static volatile LONG g_pending;
static volatile LONG g_lastResult = FLUSH_DONE;
static BOOL g_authNotified;

/* ---------------------------------------------------------------- Küçük yardımcılar */
static int S(int px) { return MulDiv(px, (int)g_dpi, 96); }

static void out(const wchar_t *fmt, ...) {
  wchar_t w[2048];
  va_list ap;
  va_start(ap, fmt);
  vswprintf(w, 2048, fmt, ap);
  va_end(ap);
  wcscat(w, L"\n");
  char u[6144];
  int n = WideCharToMultiByte(CP_UTF8, 0, w, -1, u, sizeof u, NULL, NULL);
  HANDLE h = GetStdHandle(STD_OUTPUT_HANDLE);
  DWORD written;
  if (n > 1 && h && h != INVALID_HANDLE_VALUE) WriteFile(h, u, (DWORD)(n - 1), &written, NULL);
}

static long long now_ms(void) {
  FILETIME ft;
  GetSystemTimeAsFileTime(&ft);
  ULARGE_INTEGER u;
  u.LowPart = ft.dwLowDateTime;
  u.HighPart = ft.dwHighDateTime;
  return (long long)((u.QuadPart - 116444736000000000ULL) / 10000ULL);
}

static void trim_inplace(wchar_t *s) {
  size_t len = wcslen(s), start = 0;
  while (start < len && iswspace(s[start])) start++;
  while (len > start && iswspace(s[len - 1])) len--;
  memmove(s, s + start, (len - start) * sizeof(wchar_t));
  s[len - start] = 0;
}

static BOOL starts_with(const wchar_t *s, const wchar_t *prefix) {
  return wcsncmp(s, prefix, wcslen(prefix)) == 0;
}

/* Edge uygulama penceresinin başlığı sayfa başlığıdır; bazı sürümler sonuna " - …" ekleyebilir. */
static BOOL focus_title_matches(const wchar_t *title) {
  if (!starts_with(title, FOCUS_WINDOW_TITLE)) return FALSE;
  wchar_t next = title[wcslen(FOCUS_WINDOW_TITLE)];
  return next == 0 || next == L' ';
}

/* Edge, --app penceresini sayfa başlığı gelmeden "<host>_<yol>" başlığıyla gösterir (ölçüldü: ~200 ms önce). */
static BOOL focus_boot_title(const wchar_t *origin, wchar_t *out, size_t cap) {
  if (!starts_with(origin, L"https://") || !origin[8]) return FALSE;
  int n = swprintf(out, cap, L"%ls_%ls", origin + 8, FOCUS_WINDOW_PATH);
  return n > 0 && (size_t)n < cap;
}

static BOOL focus_build_args(const wchar_t *origin, const wchar_t *localAppData, wchar_t *out, size_t cap) {
  if (!origin[0] || !localAppData[0] || wcschr(origin, L'"') || wcschr(localAppData, L'"')) return FALSE;
  /* --window-size yok: Edge onu bu tarayıcı sürecinin açtığı her pencereye uygular (ana Ritim penceresi de küçük açılır;
     hazırda bekletmede süreci Odak penceresi başlatır). Boyut, pencere bulununca focus_apply_size ile verilir. */
  int n = swprintf(out, cap, L"--app=%ls%ls --user-data-dir=\"%ls\\Ritim\\web-profile\" --no-first-run",
                   origin, FOCUS_WINDOW_PATH, localAppData);
  return n > 0 && (size_t)n < cap;
}

static BOOL is_hex64(const wchar_t *s) {
  if (wcslen(s) != 64) return FALSE;
  for (int i = 0; i < 64; i++)
    if (!((s[i] >= L'0' && s[i] <= L'9') || (s[i] >= L'a' && s[i] <= L'f'))) return FALSE;
  return TRUE;
}

static const RitimPalette *find_palette(const wchar_t *id) {
  for (int i = 0; i < RITIM_PALETTE_COUNT; i++)
    if (wcscmp(RITIM_PALETTES[i].id, id) == 0) return &RITIM_PALETTES[i];
  return NULL;
}

static BOOL valid_theme(const wchar_t *t) {
  return wcscmp(t, L"system") == 0 || wcscmp(t, L"light") == 0 || wcscmp(t, L"dark") == 0;
}

/* ---------------------------------------------------------------- Bağlantı kodu (src/lib/desktop-devices.ts ile aynı kurallar) */
/* `ritim1|<origin>|<anahtar>|<palet>|<tema>`; origin yalnızca şema + sunucu (+ port). */
static BOOL valid_origin(const wchar_t *origin) {
  const wchar_t *host;
  BOOL local = FALSE;
  if (wcslen(origin) >= 256) return FALSE;
  if (starts_with(origin, L"https://")) host = origin + 8;
  else if (starts_with(origin, L"http://")) { host = origin + 7; local = TRUE; }
  else return FALSE;
  size_t hostLen = wcscspn(host, L":");
  if (hostLen == 0) return FALSE;
  for (size_t i = 0; i < hostLen; i++) {
    wchar_t c = host[i];
    if (!((c >= L'a' && c <= L'z') || (c >= L'0' && c <= L'9') || c == L'.' || c == L'-')) return FALSE;
  }
  if (local && !((hostLen == 9 && wcsncmp(host, L"localhost", 9) == 0) ||
                 (hostLen == 9 && wcsncmp(host, L"127.0.0.1", 9) == 0)))
    return FALSE;
  const wchar_t *port = host + hostLen;
  if (*port == L':') {
    port++;
    size_t n = wcslen(port);
    if (n == 0 || n > 5) return FALSE;
    for (size_t i = 0; i < n; i++) if (port[i] < L'0' || port[i] > L'9') return FALSE;
  } else if (*port) return FALSE;
  return TRUE;
}

static BOOL parse_pairing(const wchar_t *code, Pairing *p) {
  wchar_t buf[1024];
  if (wcslen(code) >= 1024) return FALSE;
  wcscpy(buf, code);
  trim_inplace(buf);
  wchar_t *parts[5];
  int count = 0;
  wchar_t *cur = buf;
  for (;;) {
    if (count == 5) return FALSE;
    parts[count++] = cur;
    wchar_t *bar = wcschr(cur, L'|');
    if (!bar) break;
    *bar = 0;
    cur = bar + 1;
  }
  if (count != 5 || wcscmp(parts[0], L"ritim1") != 0) return FALSE;
  if (!valid_origin(parts[1]) || !is_hex64(parts[2])) return FALSE;
  if (!find_palette(parts[3]) || !valid_theme(parts[4])) return FALSE;
  memset(p, 0, sizeof *p);
  wcscpy(p->origin, parts[1]);
  for (int i = 0; i < 64; i++) p->token[i] = (char)parts[2][i];
  p->token[64] = 0;
  wcscpy(p->palette, parts[3]);
  wcscpy(p->theme, parts[4]);
  return TRUE;
}

/* ---------------------------------------------------------------- Kısayol ayrıştırma */
static BOOL parse_hotkey(const wchar_t *text, UINT *mods, UINT *vk, wchar_t *norm, size_t cap) {
  wchar_t buf[64], key[16] = L"";
  if (wcslen(text) >= 64) return FALSE;
  wcscpy(buf, text);
  UINT m = 0, v = 0;
  int keys = 0;
  wchar_t *ctx = NULL;
  for (wchar_t *tok = wcstok(buf, L"+", &ctx); tok; tok = wcstok(NULL, L"+", &ctx)) {
    trim_inplace(tok);
    if (_wcsicmp(tok, L"win") == 0) m |= MOD_WIN;
    else if (_wcsicmp(tok, L"alt") == 0) m |= MOD_ALT;
    else if (_wcsicmp(tok, L"ctrl") == 0 || _wcsicmp(tok, L"control") == 0) m |= MOD_CONTROL;
    else if (_wcsicmp(tok, L"shift") == 0) m |= MOD_SHIFT;
    else {
      keys++;
      size_t n = wcslen(tok);
      if (n == 1 && ((tok[0] >= L'a' && tok[0] <= L'z') || (tok[0] >= L'A' && tok[0] <= L'Z') ||
                     (tok[0] >= L'0' && tok[0] <= L'9'))) {
        v = (UINT)towupper(tok[0]);
        key[0] = (wchar_t)v;
        key[1] = 0;
      } else if ((tok[0] == L'F' || tok[0] == L'f') && n >= 2 && n <= 3) {
        int f = _wtoi(tok + 1);
        if (f < 1 || f > 24) return FALSE;
        v = VK_F1 + (UINT)(f - 1);
        swprintf(key, 16, L"F%d", f);
      } else if (_wcsicmp(tok, L"space") == 0) {
        v = VK_SPACE;
        wcscpy(key, L"Space");
      } else return FALSE;
    }
  }
  if (keys != 1 || m == 0 || v == 0) return FALSE;
  *mods = m;
  *vk = v;
  if (norm) {
    norm[0] = 0;
    if (m & MOD_WIN) wcscat(norm, L"Win+");
    if (m & MOD_CONTROL) wcscat(norm, L"Ctrl+");
    if (m & MOD_ALT) wcscat(norm, L"Alt+");
    if (m & MOD_SHIFT) wcscat(norm, L"Shift+");
    if (wcslen(norm) + wcslen(key) < cap) wcscat(norm, key);
  }
  return TRUE;
}

/* Klavyeden yakalanan birleşimi metne çevirir ve parse_hotkey ile doğrular (desteklenmeyen tuşta FALSE). */
static BOOL hotkey_from_vk(UINT mods, UINT vk, UINT *outMods, UINT *outVk, wchar_t *norm, size_t cap) {
  wchar_t text[64] = L"", key[8];
  if ((vk >= 'A' && vk <= 'Z') || (vk >= '0' && vk <= '9')) { key[0] = (wchar_t)vk; key[1] = 0; }
  else if (vk >= VK_F1 && vk <= VK_F24) swprintf(key, 8, L"F%u", vk - VK_F1 + 1);
  else if (vk == VK_SPACE) wcscpy(key, L"Space");
  else return FALSE;
  if (mods & MOD_WIN) wcscat(text, L"Win+");
  if (mods & MOD_CONTROL) wcscat(text, L"Ctrl+");
  if (mods & MOD_ALT) wcscat(text, L"Alt+");
  if (mods & MOD_SHIFT) wcscat(text, L"Shift+");
  wcscat(text, key);
  return parse_hotkey(text, outMods, outVk, norm, cap);
}

/* ---------------------------------------------------------------- JSON gövdesi */
static BOOL make_uuid(wchar_t out37[37]) {
  unsigned char b[16];
  if (BCryptGenRandom(NULL, b, sizeof b, BCRYPT_USE_SYSTEM_PREFERRED_RNG) != 0) return FALSE;
  b[6] = (unsigned char)((b[6] & 0x0f) | 0x40); /* sürüm 4 */
  b[8] = (unsigned char)((b[8] & 0x3f) | 0x80); /* RFC 4122 varyantı */
  swprintf(out37, 37, L"%02x%02x%02x%02x-%02x%02x-%02x%02x-%02x%02x-%02x%02x%02x%02x%02x%02x",
           b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7], b[8], b[9], b[10], b[11], b[12], b[13], b[14], b[15]);
  return TRUE;
}

/* CRLF → LF, ardından UTF-8 + JSON kaçışı. İsteğe bağlı space alanı eklenir. Çağıran free() eder. */
static char *build_note_json(const wchar_t *id, const wchar_t *text, long long capturedAt,
                             const char *spaceType, const char *spaceId, DWORD *outLen) {
  size_t n = wcslen(text);
  wchar_t *norm = malloc((n + 1) * sizeof(wchar_t));
  if (!norm) return NULL;
  size_t j = 0;
  for (size_t i = 0; i < n; i++) {
    if (text[i] == L'\r') {
      if (i + 1 < n && text[i + 1] == L'\n') continue;
      norm[j++] = L'\n';
    } else norm[j++] = text[i];
  }
  norm[j] = 0;
  int u8len = WideCharToMultiByte(CP_UTF8, 0, norm, -1, NULL, 0, NULL, NULL);
  char *u8 = u8len > 0 ? malloc((size_t)u8len) : NULL;
  if (!u8) { free(norm); return NULL; }
  WideCharToMultiByte(CP_UTF8, 0, norm, -1, u8, u8len, NULL, NULL);
  free(norm);
  size_t cap = (size_t)u8len * 6 + 320;
  char *json = malloc(cap);
  if (!json) { free(u8); return NULL; }
  char idA[64];
  WideCharToMultiByte(CP_UTF8, 0, id, -1, idA, sizeof idA, NULL, NULL);
  size_t k = (size_t)snprintf(json, cap, "{\"id\":\"%s\",\"text\":\"", idA);
  for (const unsigned char *p = (const unsigned char *)u8; *p; p++) {
    switch (*p) {
      case '"': json[k++] = '\\'; json[k++] = '"'; break;
      case '\\': json[k++] = '\\'; json[k++] = '\\'; break;
      case '\n': json[k++] = '\\'; json[k++] = 'n'; break;
      case '\t': json[k++] = '\\'; json[k++] = 't'; break;
      default:
        if (*p < 0x20) k += (size_t)snprintf(json + k, cap - k, "\\u%04x", *p);
        else json[k++] = (char)*p;
    }
  }
  free(u8);
  if (spaceType && spaceType[0] && spaceId && spaceId[0]) {
    k += (size_t)snprintf(json + k, cap - k, "\",\"capturedAt\":%lld,\"space\":{\"type\":\"%s\",\"id\":\"%s\"}}",
                          capturedAt, spaceType, spaceId);
  } else {
    k += (size_t)snprintf(json + k, cap - k, "\",\"capturedAt\":%lld}", capturedAt);
  }
  *outLen = (DWORD)k;
  return json;
}

static BOOL parse_hex_color(const char *s, unsigned int *outColor) {
  if (!s || s[0] != '#') return FALSE;
  unsigned int v = 0;
  for (int i = 1; i <= 6; i++) {
    char c = s[i];
    unsigned int d;
    if (c >= '0' && c <= '9') d = (unsigned int)(c - '0');
    else if (c >= 'a' && c <= 'f') d = (unsigned int)(c - 'a' + 10);
    else if (c >= 'A' && c <= 'F') d = (unsigned int)(c - 'A' + 10);
    else return FALSE;
    v = (v << 4) | d;
  }
  if (s[7] != 0) return FALSE;
  *outColor = v;
  return TRUE;
}

static BOOL safe_space_id(const char *s) {
  if (!s || !s[0]) return FALSE;
  size_t len = 0;
  for (; s[len]; len++) {
    char c = s[len];
    if (!((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '-' || c == '_'))
      return FALSE;
  }
  return len <= 60;
}

/* JSON string okuyucu (*pp tırnak işaretini göstermelidir); UTF-8 olarak dst'ye yazar. */
static BOOL json_read_string(const char **pp, char *dst, size_t cap) {
  const char *p = *pp;
  if (*p != '"') return FALSE;
  p++;
  size_t n = 0;
  while (*p && *p != '"') {
    if (*p == '\\') {
      p++;
      if (!*p) return FALSE;
      if (*p == 'u') {
        unsigned int cp = 0;
        for (int i = 0; i < 4; i++) {
          p++;
          char c = *p;
          unsigned int d;
          if (c >= '0' && c <= '9') d = (unsigned int)(c - '0');
          else if (c >= 'a' && c <= 'f') d = (unsigned int)(c - 'a' + 10);
          else if (c >= 'A' && c <= 'F') d = (unsigned int)(c - 'A' + 10);
          else return FALSE;
          cp = (cp << 4) | d;
        }
        if (cp < 0x80 && n + 1 < cap) dst[n++] = (char)cp;
        else if (cp < 0x800 && n + 2 < cap) {
          dst[n++] = (char)(0xc0 | (cp >> 6));
          dst[n++] = (char)(0x80 | (cp & 0x3f));
        } else if (n + 3 < cap) {
          dst[n++] = (char)(0xe0 | (cp >> 12));
          dst[n++] = (char)(0x80 | ((cp >> 6) & 0x3f));
          dst[n++] = (char)(0x80 | (cp & 0x3f));
        }
      } else {
        char ch = *p == 'n' ? '\n' : *p == 'r' ? '\r' : *p == 't' ? '\t' : *p;
        if (n + 1 < cap) dst[n++] = ch;
      }
      p++;
    } else {
      if (n + 1 < cap) dst[n++] = *p;
      p++;
    }
  }
  if (*p != '"') return FALSE;
  dst[n] = 0;
  *pp = p + 1;
  return TRUE;
}

static void json_skip_ws(const char **pp) {
  while (**pp == ' ' || **pp == '\t' || **pp == '\r' || **pp == '\n') (*pp)++;
}

static void copy_cstr(char *dst, size_t cap, const char *src) {
  if (!cap) return;
  size_t n = strlen(src);
  if (n >= cap) n = cap - 1;
  memcpy(dst, src, n);
  dst[n] = 0;
}

/* GET /api/quick-notes/spaces yanıtından ({"spaces":[...]}) alan listesini ayrıştırır. */
/* UTF-8 → UTF-16, hedefe sığmazsa "…" ile kısaltır. MultiByteToWideChar küçük tamponda tümden başarısız
   olduğundan (uzun ders adı boş görünüyordu) önce geniş geçici tampona çevrilir; kesilmiş son UTF-8
   dizisi ve yarım vekil (surrogate) çift atılır. */
static void utf8_to_wide_fit(const char *src, wchar_t *dst, int cap) {
  char buf[512];
  copy_cstr(buf, sizeof buf, src);
  size_t len = strlen(buf);
  size_t lead = len;
  while (lead > 0 && ((unsigned char)buf[lead - 1] & 0xc0) == 0x80) lead--;
  if (lead > 0) {
    unsigned char c = (unsigned char)buf[lead - 1];
    size_t need = c >= 0xf0 ? 4 : c >= 0xe0 ? 3 : c >= 0xc0 ? 2 : 1;
    if (len - (lead - 1) < need) buf[lead - 1] = 0;
  }
  wchar_t tmp[512];
  int n = MultiByteToWideChar(CP_UTF8, 0, buf, -1, tmp, 512);
  if (n <= 0 || cap <= 0) { if (cap > 0) dst[0] = 0; return; }
  if (n <= cap) { memcpy(dst, tmp, (size_t)n * sizeof(wchar_t)); return; }
  int keep = cap - 2;
  if (keep < 0) keep = 0;
  if (keep > 0 && IS_HIGH_SURROGATE(tmp[keep - 1])) keep--;
  memcpy(dst, tmp, (size_t)keep * sizeof(wchar_t));
  dst[keep] = 0x2026;
  dst[keep + 1] = 0;
}

static int parse_spaces_json(const char *json, SpaceItem *out, int cap) {
  if (!json || cap <= 0) return 0;
  const char *p = strstr(json, "\"spaces\"");
  if (!p) return 0;
  p += 8;
  while (*p && *p != '[') p++;
  if (*p != '[') return 0;
  p++;
  int count = 0;
  while (*p && count < cap) {
    json_skip_ws(&p);
    if (*p == ']') break;
    if (*p == ',') { p++; continue; }
    if (*p != '{') break;
    p++;
    SpaceItem item;
    memset(&item, 0, sizeof item);
    item.color = 0x2f855a;
    char nameU8[448] = "", codeU8[136] = "", colorA[16] = "";
    while (*p && *p != '}') {
      json_skip_ws(&p);
      if (*p == ',') { p++; continue; }
      if (*p == '}') break;
      char key[32];
      if (!json_read_string(&p, key, sizeof key)) return count;
      json_skip_ws(&p);
      if (*p != ':') return count;
      p++;
      json_skip_ws(&p);
      if (*p == '"') {
        char val[448];
        if (!json_read_string(&p, val, sizeof val)) return count;
        if (strcmp(key, "type") == 0) copy_cstr(item.type, sizeof item.type, val);
        else if (strcmp(key, "id") == 0) copy_cstr(item.id, sizeof item.id, val);
        else if (strcmp(key, "name") == 0) copy_cstr(nameU8, sizeof nameU8, val);
        else if (strcmp(key, "code") == 0) copy_cstr(codeU8, sizeof codeU8, val);
        else if (strcmp(key, "color") == 0) copy_cstr(colorA, sizeof colorA, val);
      } else {
        while (*p && *p != ',' && *p != '}') p++;
      }
    }
    if (*p == '}') p++;
    if ((strcmp(item.type, "project") == 0 || strcmp(item.type, "course") == 0) &&
        safe_space_id(item.id) && nameU8[0]) {
      utf8_to_wide_fit(nameU8, item.name, (int)(sizeof item.name / sizeof(wchar_t)));
      utf8_to_wide_fit(codeU8, item.code, (int)(sizeof item.code / sizeof(wchar_t)));
      unsigned int col = 0;
      if (parse_hex_color(colorA, &col)) item.color = col;
      out[count++] = item;
    }
  }
  return count;
}

/* ---------------------------------------------------------------- Yollar ve yapılandırma */
static void hash_hex(const wchar_t *s, wchar_t out9[9]) {
  unsigned int h = 2166136261u; /* FNV-1a */
  for (; *s; s++) { h ^= (unsigned int)towlower(*s); h *= 16777619u; }
  swprintf(out9, 9, L"%08x", h);
}

static BOOL init_paths(void) {
  DWORD n = GetEnvironmentVariableW(L"RITIM_QN_HOME", g_home, MAX_PATH);
  if (n == 0 || n >= MAX_PATH) {
    wchar_t base[MAX_PATH];
    n = GetEnvironmentVariableW(L"LOCALAPPDATA", base, MAX_PATH);
    if (n == 0 || n >= MAX_PATH - 8) return FALSE;
    swprintf(g_home, MAX_PATH, L"%ls\\Ritim", base);
  }
  swprintf(g_outbox, MAX_PATH, L"%ls\\outbox", g_home);
  swprintf(g_failed, MAX_PATH, L"%ls\\failed", g_home);
  swprintf(g_ini, MAX_PATH, L"%ls\\config.ini", g_home);
  swprintf(g_spacesFile, MAX_PATH, L"%ls\\spaces.json", g_home);
  CreateDirectoryW(g_home, NULL);
  CreateDirectoryW(g_outbox, NULL);
  CreateDirectoryW(g_failed, NULL);
  return GetFileAttributesW(g_outbox) != INVALID_FILE_ATTRIBUTES;
}

static const char HEXD[] = "0123456789abcdef";

/* Anahtar Windows kullanıcı hesabına bağlı DPAPI ile şifrelenip hex olarak saklanır. */
static BOOL token_protect(const char *token, wchar_t *hex, size_t cap) {
  DATA_BLOB in = { (DWORD)strlen(token), (BYTE *)token }, enc = { 0, NULL };
  if (!CryptProtectData(&in, L"ritim", NULL, NULL, NULL, CRYPTPROTECT_UI_FORBIDDEN, &enc)) return FALSE;
  BOOL ok = (size_t)enc.cbData * 2 + 1 <= cap;
  if (ok) {
    for (DWORD i = 0; i < enc.cbData; i++) {
      hex[i * 2] = (wchar_t)HEXD[enc.pbData[i] >> 4];
      hex[i * 2 + 1] = (wchar_t)HEXD[enc.pbData[i] & 15];
    }
    hex[enc.cbData * 2] = 0;
  }
  LocalFree(enc.pbData);
  return ok;
}

static int hexval(wchar_t c) {
  if (c >= L'0' && c <= L'9') return c - L'0';
  if (c >= L'a' && c <= L'f') return c - L'a' + 10;
  return -1;
}

static BOOL token_unprotect(const wchar_t *hex, char token[65]) {
  size_t n = wcslen(hex);
  if (n == 0 || n % 2 || n > 8000) return FALSE;
  BYTE *bytes = malloc(n / 2);
  if (!bytes) return FALSE;
  for (size_t i = 0; i < n / 2; i++) {
    int hi = hexval(hex[i * 2]), lo = hexval(hex[i * 2 + 1]);
    if (hi < 0 || lo < 0) { free(bytes); return FALSE; }
    bytes[i] = (BYTE)(hi * 16 + lo);
  }
  DATA_BLOB in = { (DWORD)(n / 2), bytes }, dec = { 0, NULL };
  BOOL ok = CryptUnprotectData(&in, NULL, NULL, NULL, NULL, CRYPTPROTECT_UI_FORBIDDEN, &dec);
  free(bytes);
  if (!ok) return FALSE;
  ok = dec.cbData == 64;
  if (ok) {
    memcpy(token, dec.pbData, 64);
    token[64] = 0;
    for (int i = 0; i < 64; i++)
      if (!((token[i] >= '0' && token[i] <= '9') || (token[i] >= 'a' && token[i] <= 'f'))) ok = FALSE;
  }
  SecureZeroMemory(dec.pbData, dec.cbData);
  LocalFree(dec.pbData);
  if (!ok) token[0] = 0;
  return ok;
}

static void config_load(void) {
  wchar_t buf[8192];
  Config c;
  memset(&c, 0, sizeof c);
  GetPrivateProfileStringW(L"ritim", L"origin", L"", c.origin, 256, g_ini);
  if (!valid_origin(c.origin)) c.origin[0] = 0;
  GetPrivateProfileStringW(L"ritim", L"token", L"", buf, 8192, g_ini);
  if (!c.origin[0] || !token_unprotect(buf, c.token)) c.token[0] = 0;
  GetPrivateProfileStringW(L"ritim", L"palette", QN_DEFAULT_PALETTE, c.palette, 16, g_ini);
  if (!find_palette(c.palette)) wcscpy(c.palette, QN_DEFAULT_PALETTE);
  GetPrivateProfileStringW(L"ritim", L"theme", QN_DEFAULT_THEME, c.theme, 8, g_ini);
  if (!valid_theme(c.theme)) wcscpy(c.theme, QN_DEFAULT_THEME);
  GetPrivateProfileStringW(L"ritim", L"hotkey", QN_DEFAULT_HOTKEY, buf, 64, g_ini);
  if (!parse_hotkey(buf, &c.hotMods, &c.hotVk, c.hotkey, 64))
    parse_hotkey(QN_DEFAULT_HOTKEY, &c.hotMods, &c.hotVk, c.hotkey, 64);
  GetPrivateProfileStringW(L"ritim", L"focus_hotkey", QN_DEFAULT_FOCUS_HOTKEY, buf, 64, g_ini);
  if (!parse_hotkey(buf, &c.focusMods, &c.focusVk, c.focusHotkey, 64))
    parse_hotkey(QN_DEFAULT_FOCUS_HOTKEY, &c.focusMods, &c.focusVk, c.focusHotkey, 64);
  c.focusTopmost = GetPrivateProfileIntW(L"ritim", L"focus_topmost", 1, g_ini) != 0;
  c.focusPrewarm = GetPrivateProfileIntW(L"ritim", L"focus_prewarm", 1, g_ini) != 0;
  EnterCriticalSection(&g_cfgLock);
  g_cfg = c;
  LeaveCriticalSection(&g_cfgLock);
  SecureZeroMemory(&c, sizeof c);
}

static BOOL config_save_pairing(const Pairing *p) {
  wchar_t hex[8192];
  if (!token_protect(p->token, hex, 8192)) return FALSE;
  BOOL ok = WritePrivateProfileStringW(L"ritim", L"origin", p->origin, g_ini) &&
            WritePrivateProfileStringW(L"ritim", L"token", hex, g_ini) &&
            WritePrivateProfileStringW(L"ritim", L"palette", p->palette, g_ini) &&
            WritePrivateProfileStringW(L"ritim", L"theme", p->theme, g_ini);
  wchar_t hk[64];
  GetPrivateProfileStringW(L"ritim", L"hotkey", L"", hk, 64, g_ini);
  if (!hk[0]) WritePrivateProfileStringW(L"ritim", L"hotkey", QN_DEFAULT_HOTKEY, g_ini);
  if (!ok) return FALSE;
  config_load();
  return g_cfg.token[0] != 0;
}

static BOOL is_paired(void) {
  EnterCriticalSection(&g_cfgLock);
  BOOL paired = g_cfg.token[0] != 0;
  LeaveCriticalSection(&g_cfgLock);
  return paired;
}

/* ---------------------------------------------------------------- Kuyruk (outbox) */
static BOOL write_file_atomic(const wchar_t *dir, const wchar_t *name, const char *data, DWORD len) {
  wchar_t tmp[MAX_PATH], fin[MAX_PATH];
  swprintf(tmp, MAX_PATH, L"%ls\\%ls.tmp", dir, name);
  swprintf(fin, MAX_PATH, L"%ls\\%ls.json", dir, name);
  HANDLE h = CreateFileW(tmp, GENERIC_WRITE, 0, NULL, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, NULL);
  if (h == INVALID_HANDLE_VALUE) return FALSE;
  DWORD written = 0;
  BOOL ok = WriteFile(h, data, len, &written, NULL) && written == len && FlushFileBuffers(h);
  CloseHandle(h);
  if (ok) ok = MoveFileExW(tmp, fin, MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH);
  if (!ok) DeleteFileW(tmp);
  return ok;
}

static BOOL outbox_enqueue(const wchar_t *text) {
  wchar_t id[37];
  if (!make_uuid(id)) return FALSE;
  char spaceType[12] = "", spaceId[64] = "";
  EnterCriticalSection(&g_cfgLock);
  if (g_selectedSpace >= 0 && g_selectedSpace < g_spaceCount) {
    snprintf(spaceType, sizeof spaceType, "%s", g_spaces[g_selectedSpace].type);
    snprintf(spaceId, sizeof spaceId, "%s", g_spaces[g_selectedSpace].id);
  }
  LeaveCriticalSection(&g_cfgLock);
  DWORD len = 0;
  char *json = build_note_json(id, text, now_ms(), spaceType[0] ? spaceType : NULL, spaceId[0] ? spaceId : NULL, &len);
  if (!json) return FALSE;
  BOOL ok = write_file_atomic(g_outbox, id, json, len);
  free(json);
  return ok;
}

static int outbox_count(void) {
  wchar_t pattern[MAX_PATH];
  swprintf(pattern, MAX_PATH, L"%ls\\*.json", g_outbox);
  WIN32_FIND_DATAW fd;
  HANDLE f = FindFirstFileW(pattern, &fd);
  if (f == INVALID_HANDLE_VALUE) return 0;
  int n = 0;
  do { if (!(fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY)) n++; } while (FindNextFileW(f, &fd));
  FindClose(f);
  return n;
}

/* Yazma sırasında kesilen (yeniden adlandırılamamış) dosyalar kuyruğa geri alınır; bozuksa sunucu 400 verir ve
   not "failed" klasörüne taşınır. Hiçbir koşulda silinmez. */
static void outbox_recover(void) {
  wchar_t pattern[MAX_PATH];
  swprintf(pattern, MAX_PATH, L"%ls\\*.tmp", g_outbox);
  WIN32_FIND_DATAW fd;
  HANDLE f = FindFirstFileW(pattern, &fd);
  if (f == INVALID_HANDLE_VALUE) return;
  do {
    wchar_t from[MAX_PATH], to[MAX_PATH];
    swprintf(from, MAX_PATH, L"%ls\\%ls", g_outbox, fd.cFileName);
    swprintf(to, MAX_PATH, L"%ls\\%.*ls.json", g_outbox, (int)(wcslen(fd.cFileName) - 4), fd.cFileName);
    if (fd.nFileSizeLow > 0) MoveFileExW(from, to, MOVEFILE_WRITE_THROUGH);
  } while (FindNextFileW(f, &fd));
  FindClose(f);
}

/* ---------------------------------------------------------------- HTTP */
/* HTTP durum kodu; ağ hatasında -1. Origin başlığı sunucunun köken (CSRF) kontrolü için gönderilir. */
static int http_post_json(const wchar_t *origin, const char *token, const char *body, DWORD len) {
  wchar_t host[256];
  URL_COMPONENTS uc;
  memset(&uc, 0, sizeof uc);
  uc.dwStructSize = sizeof uc;
  uc.lpszHostName = host;
  uc.dwHostNameLength = 256;
  uc.dwSchemeLength = (DWORD)-1;
  if (!WinHttpCrackUrl(origin, 0, 0, &uc)) return -1;
  int status = -1;
  HINTERNET s = WinHttpOpen(L"RitimQuickNote/1.0", WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
                            WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
  if (!s) return -1;
  WinHttpSetTimeouts(s, HTTP_TIMEOUT_MS, HTTP_TIMEOUT_MS, HTTP_TIMEOUT_MS, HTTP_TIMEOUT_MS);
  HINTERNET c = WinHttpConnect(s, host, uc.nPort, 0);
  HINTERNET r = c ? WinHttpOpenRequest(c, L"POST", L"/api/quick-notes", NULL, WINHTTP_NO_REFERER,
                                       WINHTTP_DEFAULT_ACCEPT_TYPES,
                                       uc.nScheme == INTERNET_SCHEME_HTTPS ? WINHTTP_FLAG_SECURE : 0)
                  : NULL;
  if (r) {
    wchar_t headers[600];
    swprintf(headers, 600, L"Content-Type: application/json\r\nOrigin: %ls\r\nAuthorization: Bearer %hs\r\n",
             origin, token);
    if (WinHttpSendRequest(r, headers, (DWORD)-1L, (LPVOID)body, len, len, 0) &&
        WinHttpReceiveResponse(r, NULL)) {
      DWORD code = 0, size = sizeof code;
      if (WinHttpQueryHeaders(r, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                              WINHTTP_HEADER_NAME_BY_INDEX, &code, &size, WINHTTP_NO_HEADER_INDEX))
        status = (int)code;
    }
    SecureZeroMemory(headers, sizeof headers);
    WinHttpCloseHandle(r);
  }
  if (c) WinHttpCloseHandle(c);
  WinHttpCloseHandle(s);
  return status;
}

static char *read_small_file(const wchar_t *path, DWORD *len) {
  HANDLE h = CreateFileW(path, GENERIC_READ, FILE_SHARE_READ, NULL, OPEN_EXISTING, 0, NULL);
  if (h == INVALID_HANDLE_VALUE) return NULL;
  DWORD size = GetFileSize(h, NULL);
  char *buf = NULL;
  if (size != INVALID_FILE_SIZE && size > 0 && size <= MAX_FILE_BYTES && (buf = malloc(size))) {
    DWORD got = 0;
    if (!ReadFile(h, buf, size, &got, NULL) || got != size) { free(buf); buf = NULL; }
    else *len = size;
  }
  CloseHandle(h);
  return buf;
}

/* Kuyruğu bir kez dener. 200 → sil; 400/413 → failed\ (asla silinmez); 401/403 → dur (yeni kod gerekir);
   ağ hatası, 404 (eski sürüm), 429, 5xx → sonra yeniden dene. */
static FlushResult flush_outbox(int *rejected) {
  wchar_t origin[256];
  char token[65];
  EnterCriticalSection(&g_cfgLock);
  wcscpy(origin, g_cfg.origin);
  memcpy(token, g_cfg.token, sizeof token);
  LeaveCriticalSection(&g_cfgLock);
  FlushResult result = FLUSH_DONE;
  if (!token[0]) result = FLUSH_UNPAIRED;

  wchar_t names[64][MAX_PATH];
  int count = 0;
  if (result == FLUSH_DONE) {
    wchar_t pattern[MAX_PATH];
    swprintf(pattern, MAX_PATH, L"%ls\\*.json", g_outbox);
    WIN32_FIND_DATAW fd;
    HANDLE f = FindFirstFileW(pattern, &fd);
    if (f != INVALID_HANDLE_VALUE) {
      do {
        if (!(fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) && count < 64) wcscpy(names[count++], fd.cFileName);
      } while (FindNextFileW(f, &fd));
      FindClose(f);
    }
  }
  for (int i = 0; i < count && result == FLUSH_DONE; i++) {
    wchar_t path[MAX_PATH];
    swprintf(path, MAX_PATH, L"%ls\\%ls", g_outbox, names[i]);
    DWORD len = 0;
    char *body = read_small_file(path, &len);
    if (!body) continue;
    int status = http_post_json(origin, token, body, len);
    free(body);
    if (status >= 200 && status < 300) DeleteFileW(path);
    else if (status == 400 || status == 413) {
      wchar_t dest[MAX_PATH];
      swprintf(dest, MAX_PATH, L"%ls\\%ls", g_failed, names[i]);
      MoveFileExW(path, dest, MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH | MOVEFILE_COPY_ALLOWED);
      if (rejected) (*rejected)++;
    } else if (status == 401 || status == 403) result = FLUSH_AUTH;
    else result = FLUSH_RETRY;
  }
  SecureZeroMemory(token, sizeof token);
  /* 64'ten fazla dosya varsa bir sonraki turda devam edilir. */
  if (result == FLUSH_DONE && count == 64 && outbox_count() > 0) result = FLUSH_RETRY;
  InterlockedExchange(&g_pending, outbox_count());
  InterlockedExchange(&g_lastResult, result);
  return result;
}

static char *http_get_spaces(const wchar_t *origin, const char *token) {
  wchar_t host[256];
  URL_COMPONENTS uc;
  memset(&uc, 0, sizeof uc);
  uc.dwStructSize = sizeof uc;
  uc.lpszHostName = host;
  uc.dwHostNameLength = 256;
  uc.dwSchemeLength = (DWORD)-1;
  if (!WinHttpCrackUrl(origin, 0, 0, &uc)) return NULL;
  char *body = NULL;
  HINTERNET s = WinHttpOpen(L"RitimQuickNote/1.0", WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
                            WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
  if (!s) return NULL;
  WinHttpSetTimeouts(s, HTTP_TIMEOUT_MS, HTTP_TIMEOUT_MS, HTTP_TIMEOUT_MS, HTTP_TIMEOUT_MS);
  HINTERNET c = WinHttpConnect(s, host, uc.nPort, 0);
  HINTERNET r = c ? WinHttpOpenRequest(c, L"GET", L"/api/quick-notes/spaces", NULL, WINHTTP_NO_REFERER,
                                       WINHTTP_DEFAULT_ACCEPT_TYPES,
                                       uc.nScheme == INTERNET_SCHEME_HTTPS ? WINHTTP_FLAG_SECURE : 0)
                  : NULL;
  if (r) {
    wchar_t headers[320];
    swprintf(headers, 320, L"Authorization: Bearer %hs\r\n", token);
    if (WinHttpSendRequest(r, headers, (DWORD)-1L, WINHTTP_NO_REQUEST_DATA, 0, 0, 0) &&
        WinHttpReceiveResponse(r, NULL)) {
      DWORD code = 0, sz = sizeof code;
      if (WinHttpQueryHeaders(r, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                              WINHTTP_HEADER_NAME_BY_INDEX, &code, &sz, WINHTTP_NO_HEADER_INDEX) &&
          code == 200) {
        size_t cap = 4096, used = 0;
        body = malloc(cap);
        if (body) {
          for (;;) {
            DWORD avail = 0;
            if (!WinHttpQueryDataAvailable(r, &avail) || avail == 0) break;
            if (used + avail + 1 > 65536) { free(body); body = NULL; break; }
            if (used + avail + 1 > cap) {
              while (used + avail + 1 > cap) cap *= 2;
              char *grown = realloc(body, cap);
              if (!grown) { free(body); body = NULL; break; }
              body = grown;
            }
            DWORD got = 0;
            if (!WinHttpReadData(r, body + used, avail, &got) || got == 0) break;
            used += got;
          }
          if (body) body[used] = 0;
        }
      }
    }
    SecureZeroMemory(headers, sizeof headers);
    WinHttpCloseHandle(r);
  }
  if (c) WinHttpCloseHandle(c);
  WinHttpCloseHandle(s);
  return body;
}

static int space_find(const SpaceItem *items, int count, const char *type, const char *id) {
  if (!type[0] || !id[0]) return -1;
  for (int i = 0; i < count; i++) {
    if (strcmp(items[i].type, type) == 0 && strcmp(items[i].id, id) == 0) return i;
  }
  return -1;
}

static void spaces_apply_json(const char *json, BOOL saveCache) {
  SpaceItem parsed[MAX_SPACES];
  int count = parse_spaces_json(json, parsed, MAX_SPACES);
  if (count == 0 && !strstr(json, "\"spaces\"")) return;
  EnterCriticalSection(&g_cfgLock);
  char prevType[12] = "", prevId[64] = "";
  if (g_selectedSpace >= 0 && g_selectedSpace < g_spaceCount) {
    snprintf(prevType, sizeof prevType, "%s", g_spaces[g_selectedSpace].type);
    snprintf(prevId, sizeof prevId, "%s", g_spaces[g_selectedSpace].id);
  }
  memcpy(g_spaces, parsed, (size_t)count * sizeof(SpaceItem));
  g_spaceCount = count;
  g_selectedSpace = -1;
  if (prevType[0] && prevId[0]) {
    for (int i = 0; i < count; i++) {
      if (strcmp(g_spaces[i].type, prevType) == 0 && strcmp(g_spaces[i].id, prevId) == 0) {
        g_selectedSpace = i;
        break;
      }
    }
  }
  LeaveCriticalSection(&g_cfgLock);
  if (saveCache && g_spacesFile[0]) {
    HANDLE h = CreateFileW(g_spacesFile, GENERIC_WRITE, 0, NULL, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, NULL);
    if (h != INVALID_HANDLE_VALUE) {
      DWORD w = 0;
      WriteFile(h, json, (DWORD)strlen(json), &w, NULL);
      CloseHandle(h);
    }
  }
}

static void spaces_load_cache(void) {
  DWORD len = 0;
  char *buf = read_small_file(g_spacesFile, &len);
  if (!buf) return;
  char *nul = malloc((size_t)len + 1);
  if (nul) {
    memcpy(nul, buf, len);
    nul[len] = 0;
    spaces_apply_json(nul, FALSE);
    free(nul);
  }
  free(buf);
}

static void refresh_spaces_if_due(void) {
  ULONGLONG now = GetTickCount64();
  if (g_spacesFetchedAt && now - g_spacesFetchedAt < SPACES_REFRESH_MS) return;
  wchar_t origin[256];
  char token[65];
  EnterCriticalSection(&g_cfgLock);
  wcscpy(origin, g_cfg.origin);
  memcpy(token, g_cfg.token, sizeof token);
  LeaveCriticalSection(&g_cfgLock);
  if (!token[0] || !origin[0]) return;
  char *body = http_get_spaces(origin, token);
  SecureZeroMemory(token, sizeof token);
  if (body) {
    g_spacesFetchedAt = GetTickCount64();
    spaces_apply_json(body, TRUE);
    free(body);
    if (g_wnd) PostMessageW(g_wnd, WM_APP_SPACES, 0, 0);
  }
}

static DWORD WINAPI sender_main(LPVOID unused) {
  (void)unused;
  DWORD backoff = 0;
  OVERLAPPED ov;
  memset(&ov, 0, sizeof ov);
  ov.hEvent = CreateEventW(NULL, FALSE, FALSE, NULL);
  HANDLE notify = NULL;
  NotifyAddrChange(&notify, &ov);
  for (;;) {
    int rejected = 0;
    FlushResult r = flush_outbox(&rejected);
    PostMessageW(g_wnd, WM_APP_SYNC, (WPARAM)g_pending, MAKELPARAM(r, rejected));
    if (r != FLUSH_UNPAIRED && r != FLUSH_AUTH) refresh_spaces_if_due();
    DWORD wait = INFINITE;
    if (r == FLUSH_RETRY) {
      backoff = backoff ? (backoff * 2 > BACKOFF_MAX_MS ? BACKOFF_MAX_MS : backoff * 2) : BACKOFF_MIN_MS;
      wait = backoff;
    } else backoff = 0;
    HANDLE events[2] = { g_wake, ov.hEvent };
    DWORD w = WaitForMultipleObjects(2, events, FALSE, wait);
    if (w == WAIT_OBJECT_0 + 1) {
      /* Ağ adresi değişti (bağlantı geldi): DHCP/DNS otursun diye kısa bekleyip hemen dene. */
      NotifyAddrChange(&notify, &ov);
      backoff = 0;
      Sleep(2000);
    }
  }
  return 0;
}

static PairResult verify_pairing(const Pairing *p) {
  /* Boş gövde: sunucu önce anahtarı doğrular (401), sonra gövdeyi (400). Not yazılmaz. */
  int status = http_post_json(p->origin, p->token, "{}", 2);
  if (status == 400) return PAIR_OK;
  if (status == 401 || status == 403) return PAIR_REJECTED;
  return PAIR_OFFLINE;
}

/* ---------------------------------------------------------------- Windows ile başlat */
static void exe_path(wchar_t *path, DWORD cap) { GetModuleFileNameW(NULL, path, cap); }

/* RITIM_QN_HOME ile çalışan test kopyaları kullanıcının Windows açılış kaydına dokunmaz. */
static BOOL autostart_allowed(void) { return GetEnvironmentVariableW(L"RITIM_QN_HOME", NULL, 0) == 0; }

/* Kayıttaki komutun exe yolunu (tırnak içi) okur; kayıt yoksa FALSE. */
static BOOL autostart_stored(wchar_t *path, DWORD cap) {
  wchar_t cmd[MAX_PATH + 64];
  DWORD size = sizeof cmd;
  if (RegGetValueW(HKEY_CURRENT_USER, RUN_KEY, RUN_VALUE, RRF_RT_REG_SZ, NULL, cmd, &size) != ERROR_SUCCESS) return FALSE;
  const wchar_t *s = cmd;
  if (*s == L'"') s++;
  DWORD n = 0;
  while (s[n] && s[n] != L'"' && n + 1 < cap) { path[n] = s[n]; n++; }
  path[n] = 0;
  return TRUE;
}

/* Menüdeki işaret: kayıt bu exe'yi gösteriyorsa açık. */
static BOOL autostart_is_mine(void) {
  wchar_t stored[MAX_PATH], me[MAX_PATH];
  if (!autostart_stored(stored, MAX_PATH)) return FALSE;
  exe_path(me, MAX_PATH);
  return _wcsicmp(stored, me) == 0;
}

static void autostart_set(BOOL on) {
  if (!autostart_allowed()) return;
  HKEY k;
  if (RegCreateKeyExW(HKEY_CURRENT_USER, RUN_KEY, 0, NULL, 0, KEY_SET_VALUE, NULL, &k, NULL) != ERROR_SUCCESS) return;
  if (on) {
    wchar_t path[MAX_PATH], cmd[MAX_PATH + 32];
    exe_path(path, MAX_PATH);
    swprintf(cmd, MAX_PATH + 32, L"\"%ls\" --background", path);
    RegSetValueExW(k, RUN_VALUE, 0, REG_SZ, (const BYTE *)cmd, (DWORD)((wcslen(cmd) + 1) * sizeof(wchar_t)));
  } else RegDeleteValueW(k, RUN_VALUE);
  RegCloseKey(k);
}

/* ---------------------------------------------------------------- Görünüm */
static BOOL windows_light(const wchar_t *value) {
  DWORD v = 1, size = sizeof v;
  RegGetValueW(HKEY_CURRENT_USER, L"Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize", value,
               RRF_RT_REG_DWORD, NULL, &v, &size);
  return v != 0;
}

static const RitimPalette *current_palette(void) {
  const RitimPalette *p = find_palette(g_cfg.palette);
  return p ? p : find_palette(QN_DEFAULT_PALETTE);
}

/* Odaktaki pencerenin ince kenarı vurgu renginde parlar; sönükken ayırıcı renge döner. */
static void set_border(void) {
  if (!g_wnd) return;
  COLORREF border = RGBHEX(g_inactive ? g_c.line : g_c.green);
  DwmSetWindowAttribute(g_wnd, QN_DWMWA_BORDER, &border, sizeof border);
}

static void apply_colors(void) {
  const RitimPalette *p = current_palette();
  BOOL dark = wcscmp(g_cfg.theme, L"dark") == 0 ||
              (wcscmp(g_cfg.theme, L"system") == 0 && !windows_light(L"AppsUseLightTheme"));
  g_c = dark ? p->dark : p->light;
  if (g_fieldBrush) DeleteObject(g_fieldBrush);
  g_fieldBrush = CreateSolidBrush(RGBHEX(g_c.paper));
  if (g_wnd) {
    BOOL darkFrame = dark;
    DwmSetWindowAttribute(g_wnd, QN_DWMWA_DARK, &darkFrame, sizeof darkFrame);
  }
  if (g_popWnd) {
    BOOL darkFrame = dark;
    COLORREF border = RGBHEX(g_c.line);
    DwmSetWindowAttribute(g_popWnd, QN_DWMWA_DARK, &darkFrame, sizeof darkFrame);
    DwmSetWindowAttribute(g_popWnd, QN_DWMWA_BORDER, &border, sizeof border);
    if (IsWindowVisible(g_popWnd)) InvalidateRect(g_popWnd, NULL, FALSE);
  }
  set_border();
}

static int CALLBACK font_probe(const LOGFONTW *lf, const TEXTMETRICW *tm, DWORD type, LPARAM found) {
  (void)lf; (void)tm; (void)type;
  *(BOOL *)found = TRUE;
  return 0;
}

/* Uygulamadaki yazı tipi zinciri: Inter, "Segoe UI". */
static void pick_font_face(void) {
  LOGFONTW lf;
  memset(&lf, 0, sizeof lf);
  lf.lfCharSet = DEFAULT_CHARSET;
  wcscpy(lf.lfFaceName, L"Inter");
  BOOL found = FALSE;
  HDC dc = GetDC(NULL);
  EnumFontFamiliesExW(dc, &lf, font_probe, (LPARAM)&found, 0);
  ReleaseDC(NULL, dc);
  g_fontFace = found ? L"Inter" : L"Segoe UI";
}

static HFONT make_font(int px, int weight) {
  return CreateFontW(-S(px), 0, 0, 0, weight, FALSE, FALSE, FALSE, DEFAULT_CHARSET, OUT_DEFAULT_PRECIS,
                     CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY, DEFAULT_PITCH, g_fontFace);
}

static void create_fonts(void) {
  if (g_font) DeleteObject(g_font);
  if (g_fontSmall) DeleteObject(g_fontSmall);
  if (g_fontEyebrow) DeleteObject(g_fontEyebrow);
  if (g_fontPill) DeleteObject(g_fontPill);
  g_font = make_font(19, FW_NORMAL);
  g_fontSmall = make_font(12, FW_NORMAL);
  g_fontEyebrow = make_font(10, FW_SEMIBOLD);
  g_fontPill = make_font(13, FW_SEMIBOLD);
  if (g_edit) SendMessageW(g_edit, WM_SETFONT, (WPARAM)g_font, TRUE);
}

/* Tepsi simgesi çalışma anında çizilir (ikili varlık yok): paletin vurgu renginde yuvarlak kare ve "r". */
static HICON make_tray_icon(void) {
  int size = GetSystemMetrics(SM_CXSMICON);
  const RitimPalette *p = current_palette();
  RitimColors c = windows_light(L"SystemUsesLightTheme") ? p->light : p->dark;
  HDC screen = GetDC(NULL);
  HDC dc = CreateCompatibleDC(screen);
  HBITMAP color = CreateCompatibleBitmap(screen, size, size);
  HBITMAP mask = CreateBitmap(size, size, 1, 1, NULL);
  ReleaseDC(NULL, screen);

  HGDIOBJ old = SelectObject(dc, mask);
  /* DC'de seçili kalan nesne DeleteObject ile silinemez: tema/palet her değiştiğinde fırça, kalem ve
     yazı tipi sızıyordu. Asıllar saklanıp silmeden önce geri seçilir. */
  HGDIOBJ oldBrush = SelectObject(dc, GetStockObject(BLACK_BRUSH));
  HGDIOBJ oldPen = SelectObject(dc, GetStockObject(BLACK_PEN));
  RECT all = { 0, 0, size, size };
  FillRect(dc, &all, (HBRUSH)GetStockObject(WHITE_BRUSH));
  RoundRect(dc, 0, 0, size, size, size / 2, size / 2);

  SelectObject(dc, color);
  FillRect(dc, &all, (HBRUSH)GetStockObject(BLACK_BRUSH));
  HBRUSH accent = CreateSolidBrush(RGBHEX(c.green));
  HPEN pen = CreatePen(PS_SOLID, 1, RGBHEX(c.green));
  SelectObject(dc, accent);
  SelectObject(dc, pen);
  RoundRect(dc, 0, 0, size, size, size / 2, size / 2);
  HFONT f = CreateFontW(-(size * 13 / 16), 0, 0, 0, FW_NORMAL, TRUE, FALSE, FALSE, DEFAULT_CHARSET,
                        OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, ANTIALIASED_QUALITY, DEFAULT_PITCH, L"Georgia");
  HGDIOBJ oldFont = SelectObject(dc, f);
  SetBkMode(dc, TRANSPARENT);
  SetTextColor(dc, RGBHEX(c.accent_ink));
  RECT tr = { 0, -size / 16, size, size };
  DrawTextW(dc, L"r", 1, &tr, DT_CENTER | DT_VCENTER | DT_SINGLELINE);
  SelectObject(dc, oldFont);
  SelectObject(dc, oldPen);
  SelectObject(dc, oldBrush);
  SelectObject(dc, old);

  ICONINFO ii;
  memset(&ii, 0, sizeof ii);
  ii.fIcon = TRUE;
  ii.hbmMask = mask;
  ii.hbmColor = color;
  HICON icon = CreateIconIndirect(&ii);
  DeleteObject(f);
  DeleteObject(accent);
  DeleteObject(pen);
  DeleteObject(color);
  DeleteObject(mask);
  DeleteDC(dc);
  return icon;
}

/* ---------------------------------------------------------------- Tepsi */
static void tray_tip(void) {
  if (!g_nid.cbSize) return;
  int pending = (int)g_pending;
  if (!is_paired()) swprintf(g_nid.szTip, 128, L"%ls", T_TIP_UNPAIRED);
  else if (g_lastResult == FLUSH_AUTH) swprintf(g_nid.szTip, 128, L"%ls", T_TIP_AUTH);
  else if (pending > 0) swprintf(g_nid.szTip, 128, T_TIP_PENDING, pending);
  else swprintf(g_nid.szTip, 128, T_TIP_READY, g_cfg.hotkey);
  g_nid.uFlags = NIF_TIP | NIF_SHOWTIP;
  Shell_NotifyIconW(NIM_MODIFY, &g_nid);
}

static void tray_balloon(const wchar_t *text) {
  if (!g_nid.cbSize) return;
  g_nid.uFlags = NIF_INFO;
  g_nid.dwInfoFlags = NIIF_INFO | NIIF_NOSOUND;
  wcsncpy(g_nid.szInfoTitle, APP_NAME, 63);
  wcsncpy(g_nid.szInfo, text, 255);
  g_nid.szInfo[255] = 0;
  Shell_NotifyIconW(NIM_MODIFY, &g_nid);
}

static void tray_add(void) {
  if (g_icon) DestroyIcon(g_icon);
  g_icon = make_tray_icon();
  memset(&g_nid, 0, sizeof g_nid);
  g_nid.cbSize = sizeof g_nid;
  g_nid.hWnd = g_wnd;
  g_nid.uID = TRAY_ID;
  g_nid.uFlags = NIF_ICON | NIF_MESSAGE | NIF_TIP | NIF_SHOWTIP;
  g_nid.uCallbackMessage = WM_APP_TRAY;
  g_nid.hIcon = g_icon;
  wcscpy(g_nid.szTip, APP_NAME);
  Shell_NotifyIconW(NIM_ADD, &g_nid);
  g_nid.uVersion = NOTIFYICON_VERSION_4;
  Shell_NotifyIconW(NIM_SETVERSION, &g_nid);
  tray_tip();
}

static void tray_refresh_icon(void) {
  if (!g_nid.cbSize) return;
  HICON next = make_tray_icon();
  g_nid.hIcon = next;
  g_nid.uFlags = NIF_ICON;
  Shell_NotifyIconW(NIM_MODIFY, &g_nid);
  if (g_icon) DestroyIcon(g_icon);
  g_icon = next;
}

/* ---------------------------------------------------------------- Not penceresi */
static void set_status(const wchar_t *text, BOOL error) {
  wcsncpy(g_status, text ? text : L"", 255);
  g_status[255] = 0;
  g_statusError = error;
  if (g_wnd) InvalidateRect(g_wnd, NULL, FALSE);
}

static void layout(void) {
  RECT rc;
  GetClientRect(g_wnd, &rc);
  int pad = S(22);
  /* Borderless edit field: from below the header to above the tag row, leaving room on the right for the thin scrollbar indicator. */
  MoveWindow(g_edit, pad + S(2), S(60), rc.right - 2 * pad - S(12), rc.bottom - S(100) - S(60), TRUE);
}

/* Açılış: pencere 9 karede saydamdan belirir ve birkaç piksel yukarı süzülür (katmanlı pencere yalnızca
   animasyon boyunca açık kalır). Windows'ta "animasyonları göster" kapalıysa doğrudan görünür. */
static void anim_finish(void) {
  KillTimer(g_wnd, ANIM_TIMER_ID);
  if (!(GetWindowLongPtrW(g_wnd, GWL_EXSTYLE) & WS_EX_LAYERED)) return;
  RECT wr;
  GetWindowRect(g_wnd, &wr);
  SetWindowPos(g_wnd, NULL, wr.left, g_animY, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
  SetWindowLongPtrW(g_wnd, GWL_EXSTYLE, GetWindowLongPtrW(g_wnd, GWL_EXSTYLE) & ~WS_EX_LAYERED);
  RedrawWindow(g_wnd, NULL, NULL, RDW_INVALIDATE | RDW_ERASE | RDW_FRAME | RDW_ALLCHILDREN);
}

static void anim_tick(void) {
  if (++g_animStep >= ANIM_STEPS) { anim_finish(); return; }
  double t = (double)g_animStep / ANIM_STEPS, e = 1 - (1 - t) * (1 - t) * (1 - t);
  SetLayeredWindowAttributes(g_wnd, 0, (BYTE)(255 * e), LWA_ALPHA);
  RECT wr;
  GetWindowRect(g_wnd, &wr);
  SetWindowPos(g_wnd, NULL, wr.left, g_animY + (int)(S(ANIM_RISE) * (1 - e)), 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
}

static void anim_start(void) {
  BOOL enabled = TRUE;
  SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION, 0, &enabled, 0);
  if (!enabled) return;
  RECT wr;
  GetWindowRect(g_wnd, &wr);
  g_animY = wr.top;
  g_animStep = 0;
  SetWindowLongPtrW(g_wnd, GWL_EXSTYLE, GetWindowLongPtrW(g_wnd, GWL_EXSTYLE) | WS_EX_LAYERED);
  SetLayeredWindowAttributes(g_wnd, 0, 0, LWA_ALPHA);
  SetWindowPos(g_wnd, NULL, wr.left, g_animY + S(ANIM_RISE), 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
  SetTimer(g_wnd, ANIM_TIMER_ID, 15, NULL);
}

static void space_popover_hide(void);

static void popup_hide(BOOL discard) {
  space_popover_hide();
  anim_finish();
  if (discard) SetWindowTextW(g_edit, L"");
  g_inactive = FALSE;
  g_escArmedAt = 0;
  set_status(NULL, FALSE);
  ShowWindow(g_wnd, SW_HIDE);
  /* Arka planda bekleme sırasında çalışma kümesini küçült (bir sonraki açılışta sayfalar geri gelir). */
  SetProcessWorkingSetSize(GetCurrentProcess(), (SIZE_T)-1, (SIZE_T)-1);
}

static void popup_place(void) {
  POINT pt;
  GetCursorPos(&pt);
  HMONITOR mon = MonitorFromPoint(pt, MONITOR_DEFAULTTONEAREST);
  MONITORINFO mi;
  mi.cbSize = sizeof mi;
  GetMonitorInfoW(mon, &mi);
  UINT dx = 96, dy = 96;
  if (GetDpiForMonitor(mon, MDT_EFFECTIVE_DPI, &dx, &dy) != S_OK) dx = 96;
  if (dx != g_dpi) { g_dpi = dx; create_fonts(); }
  int w = S(620), h = S(256);
  RECT work = mi.rcWork;
  int x = work.left + (work.right - work.left - w) / 2;
  int y = work.top + (work.bottom - work.top) * 22 / 100;
  SetWindowPos(g_wnd, HWND_TOPMOST, x, y, w, h, SWP_NOACTIVATE);
  layout();
}

static void force_foreground(HWND hwnd) {
  SetForegroundWindow(hwnd);
  if (GetForegroundWindow() == hwnd) return;
  /* Odak kilidi: ön plandaki iş parçacığına geçici olarak bağlanıp yeniden dene. */
  HWND fg = GetForegroundWindow();
  DWORD fgThread = fg ? GetWindowThreadProcessId(fg, NULL) : 0, me = GetCurrentThreadId();
  if (fgThread && fgThread != me && AttachThreadInput(me, fgThread, TRUE)) {
    BringWindowToTop(hwnd);
    SetForegroundWindow(hwnd);
    AttachThreadInput(me, fgThread, FALSE);
  }
}

static wchar_t *edit_text(void);

static void popup_show(PopupMode mode) {
  if (g_mode != mode) {
    /* Not kipinden çıkarken (bağlantı kodu, kısayol) yarım taslak saklanır, geri dönünce yerine konur. */
    if (g_mode == MODE_NOTE) {
      free(g_noteDraft);
      g_noteDraft = GetWindowTextLengthW(g_edit) > 0 ? edit_text() : NULL;
    }
    g_mode = mode;
    SetWindowTextW(g_edit, mode == MODE_NOTE && g_noteDraft ? g_noteDraft : L"");
    if (mode == MODE_NOTE) { free(g_noteDraft); g_noteDraft = NULL; }
    if (mode == MODE_HOTKEY) { g_capMods = 0; g_capVk = 0; }
    set_status(NULL, FALSE);
  }
  if (mode == MODE_NOTE) SendMessageW(g_edit, EM_SETLIMITTEXT, MAX_TEXT, 0);
  else SendMessageW(g_edit, EM_SETLIMITTEXT, 1000, 0);
  if (mode == MODE_NOTE && is_paired() &&
      (!g_spacesFetchedAt || GetTickCount64() - g_spacesFetchedAt >= SPACES_REFRESH_MS)) {
    SetEvent(g_wake);
  }
  BOOL wasVisible = IsWindowVisible(g_wnd);
  g_inactive = FALSE;
  apply_colors();
  popup_place();
  if (!wasVisible) anim_start();
  ShowWindow(g_wnd, SW_SHOW);
  force_foreground(g_wnd);
  SetFocus(g_edit);
  SendMessageW(g_edit, EM_SETSEL, (WPARAM)-1, -1);
  InvalidateRect(g_wnd, NULL, TRUE);
  InvalidateRect(g_edit, NULL, TRUE);
}

static wchar_t *edit_text(void) {
  int len = GetWindowTextLengthW(g_edit);
  wchar_t *buf = malloc(((size_t)len + 1) * sizeof(wchar_t));
  if (buf) GetWindowTextW(g_edit, buf, len + 1);
  return buf;
}

static void submit_note(void) {
  wchar_t *text = edit_text();
  if (!text) return;
  trim_inplace(text);
  if (!text[0]) set_status(T_EMPTY, TRUE);
  else if (!outbox_enqueue(text)) set_status(T_SAVE_FAILED, TRUE);
  else {
    InterlockedExchange(&g_pending, outbox_count());
    tray_tip();
    popup_hide(TRUE);
    SetEvent(g_wake);
  }
  free(text);
}

static DWORD WINAPI verify_thread(LPVOID arg) {
  Pairing *p = arg;
  PairResult r = verify_pairing(p);
  PostMessageW(g_wnd, WM_APP_PAIRED, (WPARAM)r, (LPARAM)p);
  return 0;
}

static void submit_pair(void) {
  if (g_verifying) return;
  wchar_t *text = edit_text();
  if (!text) return;
  Pairing *p = calloc(1, sizeof *p);
  if (p && parse_pairing(text, p)) {
    g_verifying = TRUE;
    set_status(T_PAIR_CHECKING, FALSE);
    HANDLE t = CreateThread(NULL, 0, verify_thread, p, 0, NULL);
    if (t) CloseHandle(t);
    else { g_verifying = FALSE; free(p); }
  } else {
    free(p);
    set_status(T_PAIR_INVALID, TRUE);
  }
  SecureZeroMemory(text, wcslen(text) * sizeof(wchar_t));
  free(text);
}

static void on_paired(PairResult r, Pairing *p) {
  g_verifying = FALSE;
  if (r == PAIR_REJECTED) set_status(T_PAIR_REJECTED, TRUE);
  else if (!config_save_pairing(p)) set_status(T_PAIR_SAVE_FAILED, TRUE);
  else {
    wchar_t once[4];
    GetPrivateProfileStringW(L"ritim", L"autostart_offered", L"", once, 4, g_ini);
    if (!once[0]) {
      /* İlk bağlantıda Windows ile başlatmayı aç; kullanıcı tepsiden kapatırsa yeniden açılmaz. */
      autostart_set(TRUE);
      WritePrivateProfileStringW(L"ritim", L"autostart_offered", L"1", g_ini);
    }
    InterlockedExchange(&g_lastResult, FLUSH_DONE);
    g_authNotified = FALSE;
    g_spacesFetchedAt = 0;
    tray_refresh_icon();
    tray_tip();
    SetEvent(g_wake);
    popup_show(MODE_NOTE); /* Kod alanı temizlenir; varsa saklı taslak geri gelir. */
    set_status(r == PAIR_OK ? T_PAIR_OK : T_PAIR_OFFLINE, FALSE);
  }
  SecureZeroMemory(p, sizeof *p);
  free(p);
}

static void edit_delete_word(HWND e) {
  DWORD s = 0, en = 0;
  SendMessageW(e, EM_GETSEL, (WPARAM)&s, (LPARAM)&en);
  if (s == en) {
    wchar_t *b = edit_text();
    if (!b) return;
    DWORD i = s;
    while (i > 0 && iswspace(b[i - 1])) i--;
    while (i > 0 && !iswspace(b[i - 1])) i--;
    free(b);
    SendMessageW(e, EM_SETSEL, i, s);
  }
  SendMessageW(e, EM_REPLACESEL, TRUE, (LPARAM)L"");
}

static UINT held_mods(void) {
  UINT m = 0;
  if (GetKeyState(VK_LWIN) < 0 || GetKeyState(VK_RWIN) < 0) m |= MOD_WIN;
  if (GetKeyState(VK_CONTROL) < 0) m |= MOD_CONTROL;
  if (GetKeyState(VK_MENU) < 0) m |= MOD_ALT;
  if (GetKeyState(VK_SHIFT) < 0) m |= MOD_SHIFT;
  return m;
}

/* Yeni kısayolu dener: kaydedilemezse eskisi geri yüklenir, hiçbir zaman kısayolsuz kalınmaz. */
static void hotkey_save(void) {
  if (!g_capVk) { set_status(T_HOTKEY_EMPTY, TRUE); return; }
  BOOL focus = g_hotTarget == FOCUS_HOTKEY_ID;
  BOOL *registered = focus ? &g_focusHotkeyOk : &g_hotkeyOk;
  UINT oldMods = focus ? g_cfg.focusMods : g_cfg.hotMods, oldVk = focus ? g_cfg.focusVk : g_cfg.hotVk;
  UINT otherMods = focus ? g_cfg.hotMods : g_cfg.focusMods, otherVk = focus ? g_cfg.hotVk : g_cfg.focusVk;
  if (g_capMods == otherMods && g_capVk == otherVk) { set_status(T_HOTKEY_SAME, TRUE); return; }
  if (*registered) UnregisterHotKey(g_wnd, g_hotTarget);
  if (!RegisterHotKey(g_wnd, g_hotTarget, g_capMods | MOD_NOREPEAT, g_capVk)) {
    if (*registered) *registered = RegisterHotKey(g_wnd, g_hotTarget, oldMods | MOD_NOREPEAT, oldVk);
    set_status(T_HOTKEY_BUSY, TRUE);
    return;
  }
  *registered = TRUE;
  wchar_t norm[64], msgText[128];
  GetWindowTextW(g_edit, norm, 64);
  EnterCriticalSection(&g_cfgLock);
  if (focus) {
    wcscpy(g_cfg.focusHotkey, norm);
    g_cfg.focusMods = g_capMods;
    g_cfg.focusVk = g_capVk;
  } else {
    wcscpy(g_cfg.hotkey, norm);
    g_cfg.hotMods = g_capMods;
    g_cfg.hotVk = g_capVk;
  }
  LeaveCriticalSection(&g_cfgLock);
  WritePrivateProfileStringW(L"ritim", focus ? L"focus_hotkey" : L"hotkey", norm, g_ini);
  tray_tip();
  popup_hide(TRUE);
  swprintf(msgText, 128, focus ? T_FOCUS_HOTKEY_SAVED : T_HOTKEY_SAVED, norm);
  tray_balloon(msgText);
}

/* Aynı yakalama penceresi iki kısayol için kullanılır; hedef değişirse yarım kalan aday temizlenir. */
static void hotkey_popup(int target) {
  if (g_mode == MODE_HOTKEY && g_hotTarget != target) {
    g_capMods = 0;
    g_capVk = 0;
    SetWindowTextW(g_edit, L"");
    set_status(NULL, FALSE);
  }
  g_hotTarget = target;
  popup_show(MODE_HOTKEY);
}

/* ---------------------------------------------------------------- Odak penceresi (Edge uygulama penceresi) */
static BOOL focus_is_window(HWND h, BOOL acceptBootTitle) {
  wchar_t cls[64], title[300];
  if (!GetClassNameW(h, cls, 64) || wcscmp(cls, L"Chrome_WidgetWin_1") != 0) return FALSE;
  if (GetWindowTextW(h, title, 300) <= 0) return FALSE;
  return focus_title_matches(title) || (acceptBootTitle && g_focusBootTitle[0] && wcscmp(title, g_focusBootTitle) == 0);
}

/* Gizli pencereler de aranır: hazırda bekleyen pencere görünmezdir. */
static BOOL CALLBACK focus_enum(HWND h, LPARAM lp) {
  if (!focus_is_window(h, FALSE)) return TRUE;
  *(HWND *)lp = h;
  return FALSE;
}

static HWND focus_current(void) {
  if (g_focusWnd && IsWindow(g_focusWnd)) return g_focusWnd;
  HWND h = NULL;
  EnumWindows(focus_enum, (LPARAM)&h);
  g_focusWnd = h;
  return h;
}

static void focus_apply_size(HWND h) {
  UINT dpi = GetDpiForWindow(h);
  if (!dpi) dpi = 96;
  SetWindowPos(h, NULL, 0, 0, MulDiv(FOCUS_WINDOW_W, (int)dpi, 96), MulDiv(FOCUS_WINDOW_H, (int)dpi, 96),
               SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE);
}

static void focus_apply_topmost(HWND h) {
  SetWindowPos(h, g_cfg.focusTopmost ? HWND_TOPMOST : HWND_NOTOPMOST, 0, 0, 0, 0,
               SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
}

static void focus_show(HWND h) {
  /* Edge, gizliyken hiç çizilmemiş bir pencereyi dışarıdan SW_SHOW ile gösterilince boş bırakıyor (ölçüldü: 5 sn+).
     Görünmeden küçültüp geri yüklemek Edge'in kendi "geri yükleme" akışını çalıştırır: içerik ~50 ms'de gelir. */
  if (!IsWindowVisible(h)) ShowWindow(h, SW_SHOWMINNOACTIVE);
  ShowWindow(h, IsIconic(h) ? SW_RESTORE : SW_SHOW);
  focus_apply_topmost(h);
  force_foreground(h);
}

static void focus_stop_waiting(void) {
  if (g_focusShowHook) { UnhookWinEvent(g_focusShowHook); g_focusShowHook = NULL; }
  if (g_focusNameHook) { UnhookWinEvent(g_focusNameHook); g_focusNameHook = NULL; }
  KillTimer(g_wnd, FOCUS_TIMER_ID);
  g_focusPending = FOCUS_IDLE;
}

static void CALLBACK focus_win_event(HWINEVENTHOOK, DWORD, HWND, LONG, LONG, DWORD, DWORD);

/* Pencere kapatılınca (X) hazırda bekleyen yenisi kurulur: Edge sürecinin kapanması için kısa süre beklenir. */
static void focus_watch_close(HWND h) {
  if (g_focusDestroyHook) { UnhookWinEvent(g_focusDestroyHook); g_focusDestroyHook = NULL; }
  DWORD pid = 0;
  GetWindowThreadProcessId(h, &pid);
  if (pid) g_focusDestroyHook = SetWinEventHook(EVENT_OBJECT_DESTROY, EVENT_OBJECT_DESTROY, NULL, focus_win_event, pid, 0,
                                                WINEVENT_OUTOFCONTEXT);
}

static void focus_found(HWND h) {
  FocusPending mode = g_focusPending;
  focus_stop_waiting();
  g_focusWnd = h;
  focus_watch_close(h);
  focus_apply_size(h);
  if (mode == FOCUS_PENDING_HIDE) ShowWindow(h, SW_HIDE);
  else focus_show(h);
}

static void CALLBACK focus_win_event(HWINEVENTHOOK hook, DWORD ev, HWND h, LONG obj, LONG child, DWORD thread,
                                     DWORD time) {
  (void)hook; (void)thread; (void)time;
  if (obj != OBJID_WINDOW || child != CHILDID_SELF || !h) return;
  if (ev == EVENT_OBJECT_DESTROY) {
    if (h != g_focusWnd) return;
    g_focusWnd = NULL;
    if (g_focusDestroyHook) { UnhookWinEvent(g_focusDestroyHook); g_focusDestroyHook = NULL; }
    if (g_cfg.focusPrewarm) SetTimer(g_wnd, FOCUS_PREWARM_TIMER_ID, FOCUS_PREWARM_DELAY_MS, NULL);
    return;
  }
  if (g_focusPending == FOCUS_IDLE || GetAncestor(h, GA_ROOT) != h) return;
  if (focus_is_window(h, TRUE)) focus_found(h);
}

/* mode: FOCUS_PENDING_SHOW (kısayol, pencere yok) ya da FOCUS_PENDING_HIDE (arkada hazırla). */
static void focus_launch(FocusPending mode) {
  if (g_focusPending != FOCUS_IDLE) {
    if (mode == FOCUS_PENDING_SHOW) g_focusPending = FOCUS_PENDING_SHOW; /* hazırlanırken kısayola basıldı */
    return;
  }
  wchar_t origin[256], local[MAX_PATH], args[1024];
  EnterCriticalSection(&g_cfgLock);
  wcscpy(origin, g_cfg.origin[0] ? g_cfg.origin : QN_DEFAULT_APP_ORIGIN);
  LeaveCriticalSection(&g_cfgLock);
  DWORD n = GetEnvironmentVariableW(L"LOCALAPPDATA", local, MAX_PATH);
  if (n == 0 || n >= MAX_PATH || !focus_build_args(origin, local, args, 1024)) return;
  if (!focus_boot_title(origin, g_focusBootTitle, 300)) g_focusBootTitle[0] = 0;
  /* Olay kancaları Edge'den önce kurulur: pencere ilk göründüğü anda yakalanır (gizlenecekse ekranda kalmaz). */
  g_focusPending = mode;
  g_focusShowHook = SetWinEventHook(EVENT_OBJECT_SHOW, EVENT_OBJECT_SHOW, NULL, focus_win_event, 0, 0,
                                    WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS);
  g_focusNameHook = SetWinEventHook(EVENT_OBJECT_NAMECHANGE, EVENT_OBJECT_NAMECHANGE, NULL, focus_win_event, 0, 0,
                                    WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS);
  /* msedge.exe, Windows'un "App Paths" kaydından bulunur (kurulum klasörü sabit değil). */
  HINSTANCE r = ShellExecuteW(NULL, L"open", L"msedge.exe", args, NULL, SW_SHOWNORMAL);
  if ((INT_PTR)r <= 32) {
    focus_stop_waiting();
    if (mode == FOCUS_PENDING_SHOW) tray_balloon(T_BALLOON_NO_EDGE);
    return;
  }
  /* Yedek: kancalar bir olayı kaçırırsa başlıkla yoklanır; süre dolunca vazgeçilir. */
  g_focusWait = FOCUS_WAIT_TICKS;
  SetTimer(g_wnd, FOCUS_TIMER_ID, FOCUS_WAIT_MS, NULL);
}

static void focus_wait_tick(void) {
  HWND h = NULL;
  EnumWindows(focus_enum, (LPARAM)&h);
  if (h) focus_found(h);
  else if (--g_focusWait <= 0) focus_stop_waiting();
}

static void focus_prewarm(void) {
  KillTimer(g_wnd, FOCUS_PREWARM_TIMER_ID);
  if (!g_cfg.focusPrewarm || g_focusPending != FOCUS_IDLE) return;
  HWND h = focus_current();
  if (h) { focus_watch_close(h); return; }
  focus_launch(FOCUS_PENDING_HIDE);
}

/* Kısayol: pencere yoksa açar; öndeyse gizler; arkadaysa, gizliyse ya da küçükse öne getirir. */
static void focus_toggle(void) {
  HWND h = focus_current();
  if (!h) { focus_launch(FOCUS_PENDING_SHOW); return; }
  if (IsWindowVisible(h) && !IsIconic(h) && GetForegroundWindow() == h) { ShowWindow(h, SW_HIDE); return; }
  focus_show(h);
}

static void focus_set_topmost(BOOL on) {
  EnterCriticalSection(&g_cfgLock);
  g_cfg.focusTopmost = on;
  LeaveCriticalSection(&g_cfgLock);
  WritePrivateProfileStringW(L"ritim", L"focus_topmost", on ? L"1" : L"0", g_ini);
  HWND h = focus_current();
  if (h) focus_apply_topmost(h);
}

/* "Hazır tut" kapatılınca gizli bekleyen pencere kapatılır (Edge belleği boşalır); açılınca hemen hazırlanır. */
static void focus_set_prewarm(BOOL on) {
  EnterCriticalSection(&g_cfgLock);
  g_cfg.focusPrewarm = on;
  LeaveCriticalSection(&g_cfgLock);
  WritePrivateProfileStringW(L"ritim", L"focus_prewarm", on ? L"1" : L"0", g_ini);
  if (on) { focus_prewarm(); return; }
  KillTimer(g_wnd, FOCUS_PREWARM_TIMER_ID);
  HWND h = focus_current();
  if (h && !IsWindowVisible(h)) PostMessageW(h, WM_CLOSE, 0, 0);
}

static void hotkey_key(UINT vk) {
  if (vk == VK_SHIFT || vk == VK_CONTROL || vk == VK_MENU || vk == VK_LWIN || vk == VK_RWIN) return;
  UINT mods = held_mods(), m = 0, v = 0;
  if (!mods && vk == VK_ESCAPE) { popup_hide(TRUE); return; }
  if (!mods && vk == VK_RETURN) { hotkey_save(); return; }
  wchar_t norm[64];
  if (hotkey_from_vk(mods, vk, &m, &v, norm, 64)) {
    g_capMods = m;
    g_capVk = v;
    SetWindowTextW(g_edit, norm);
    set_status(NULL, FALSE);
  } else {
    g_capMods = 0;
    g_capVk = 0;
    SetWindowTextW(g_edit, L"");
    set_status(T_HOTKEY_INVALID, TRUE);
  }
}

static void cycle_space(int dir) {
  EnterCriticalSection(&g_cfgLock);
  int candidates[MAX_SPACES + 1];
  int n = 0;
  candidates[n++] = -1; /* Gelen Kutusu */
  BOOL includeCourses = g_popShowCourses ||
      (g_selectedSpace >= 0 && g_selectedSpace < g_spaceCount &&
       strcmp(g_spaces[g_selectedSpace].type, "course") == 0);
  for (int i = 0; i < g_spaceCount; i++) {
    if (strcmp(g_spaces[i].type, "project") == 0 || includeCourses) {
      candidates[n++] = i;
    }
  }
  if (n > 1) {
    int cur = 0;
    for (int i = 0; i < n; i++) {
      if (candidates[i] == g_selectedSpace) { cur = i; break; }
    }
    g_selectedSpace = candidates[(cur + dir + n) % n];
  }
  LeaveCriticalSection(&g_cfgLock);
  InvalidateRect(g_wnd, NULL, FALSE);
}

/* Normalize clipboard line endings (LF / lone CR -> CRLF) for the Win32 multiline EDIT control. */
static wchar_t *normalize_paste_crlf(const wchar_t *src) {
  if (!src) return NULL;
  size_t outLen = 0;
  for (size_t i = 0; src[i]; i++) {
    if (src[i] == L'\r') {
      outLen += 2;
      if (src[i + 1] == L'\n') i++;
    } else if (src[i] == L'\n') {
      outLen += 2;
    } else {
      outLen++;
    }
  }
  wchar_t *out = malloc((outLen + 1) * sizeof(wchar_t));
  if (!out) return NULL;
  size_t j = 0;
  for (size_t i = 0; src[i]; i++) {
    if (src[i] == L'\r') {
      out[j++] = L'\r';
      out[j++] = L'\n';
      if (src[i + 1] == L'\n') i++;
    } else if (src[i] == L'\n') {
      out[j++] = L'\r';
      out[j++] = L'\n';
    } else {
      out[j++] = src[i];
    }
  }
  out[j] = 0;
  return out;
}

static void sync_edit_scroll_indicator(HWND h) {
  int first = (int)SendMessageW(h, EM_GETFIRSTVISIBLELINE, 0, 0);
  if (first != g_editFirstLine) {
    g_editFirstLine = first;
    if (g_wnd) InvalidateRect(g_wnd, NULL, FALSE);
  }
}

static void edit_wheel_scroll(HWND h, short delta) {
  static int accum = 0;
  if ((accum > 0 && delta < 0) || (accum < 0 && delta > 0)) accum = 0;
  accum += delta;
  int steps = accum / WHEEL_DELTA;
  if (steps == 0) return;
  accum -= steps * WHEEL_DELTA;
  UINT lines = 3;
  SystemParametersInfoW(SPI_GETWHEELSCROLLLINES, 0, &lines, 0);
  if (lines == 0) lines = 3;
  if (lines == WHEEL_PAGESCROLL) lines = 8;
  SendMessageW(h, EM_LINESCROLL, 0, (LPARAM)(-(int)lines * steps));
  sync_edit_scroll_indicator(h);
}

static BOOL edit_paste_normalized(HWND h) {
  if (!OpenClipboard(h)) return FALSE;
  HANDLE hData = GetClipboardData(CF_UNICODETEXT);
  wchar_t *norm = NULL;
  if (hData) {
    const wchar_t *clip = (const wchar_t *)GlobalLock(hData);
    if (clip) {
      norm = normalize_paste_crlf(clip);
      GlobalUnlock(hData);
    }
  }
  CloseClipboard();
  if (!norm) return FALSE;
  DWORD selStart = 0, selEnd = 0;
  SendMessageW(h, EM_GETSEL, (WPARAM)&selStart, (LPARAM)&selEnd);
  int curLen = GetWindowTextLengthW(h);
  int selLen = selEnd > selStart ? (int)(selEnd - selStart) : 0;
  int limit = g_mode == MODE_NOTE ? MAX_TEXT : 1000;
  int avail = limit - (curLen - selLen);
  if (avail < 0) avail = 0;
  size_t normLen = wcslen(norm);
  BOOL truncated = FALSE;
  if (normLen > (size_t)avail) {
    size_t cut = (size_t)avail;
    if (cut > 0 && norm[cut - 1] == L'\r') cut--;
    norm[cut] = 0;
    truncated = TRUE;
  }
  SendMessageW(h, EM_REPLACESEL, TRUE, (LPARAM)norm);
  free(norm);
  SendMessageW(h, EM_SCROLLCARET, 0, 0);
  if (truncated && g_mode == MODE_NOTE) set_status(T_PASTE_TRUNCATED, TRUE);
  g_editFirstLine = (int)SendMessageW(h, EM_GETFIRSTVISIBLELINE, 0, 0);
  if (g_wnd) InvalidateRect(g_wnd, NULL, FALSE);
  return TRUE;
}

static LRESULT CALLBACK edit_proc(HWND h, UINT msg, WPARAM wp, LPARAM lp) {
  BOOL shift = GetKeyState(VK_SHIFT) < 0, ctrl = GetKeyState(VK_CONTROL) < 0;
  switch (msg) {
    case WM_SYSKEYDOWN:
    case WM_SYSCHAR:
    case WM_CONTEXTMENU:
      /* Kısayol kipinde Alt'lı birleşimler yakalanır; sağ tık menüsü metni bozmasın. */
      if (g_mode == MODE_HOTKEY) {
        if (msg == WM_SYSKEYDOWN) hotkey_key((UINT)wp);
        return 0;
      }
      break;
    case WM_PASTE:
      if (g_mode == MODE_HOTKEY) return 0;
      if (g_escArmedAt) { g_escArmedAt = 0; set_status(NULL, FALSE); }
      if (edit_paste_normalized(h)) return 0;
      break;
    case WM_MOUSEWHEEL:
      if (g_mode != MODE_HOTKEY) {
        edit_wheel_scroll(h, GET_WHEEL_DELTA_WPARAM(wp));
        return 0;
      }
      break;
    case WM_KEYDOWN:
      if (g_mode == MODE_HOTKEY) { hotkey_key((UINT)wp); return 0; }
      if (g_mode == MODE_NOTE && ctrl && wp == VK_TAB) {
        cycle_space(shift ? -1 : 1);
        return 0;
      }
      if (wp == VK_RETURN && (g_mode == MODE_PAIR || !shift)) {
        if (g_mode == MODE_NOTE) submit_note(); else submit_pair();
        return 0;
      }
      if (wp == VK_ESCAPE) {
        if (g_mode == MODE_NOTE && GetWindowTextLengthW(h) > 0 &&
            !(g_escArmedAt && GetTickCount() - g_escArmedAt < ESC_CONFIRM_MS)) {
          g_escArmedAt = GetTickCount();
          set_status(T_ESC_CONFIRM, TRUE);
          return 0;
        }
        g_escArmedAt = 0;
        popup_hide(TRUE);
        return 0;
      }
      if (g_escArmedAt) { g_escArmedAt = 0; set_status(NULL, FALSE); } /* Başka bir tuş uyarıyı iptal eder. */
      if (ctrl && wp == 'A') { SendMessageW(h, EM_SETSEL, 0, -1); return 0; }
      if (ctrl && wp == VK_BACK) { edit_delete_word(h); return 0; }
      {
        LRESULT r = CallWindowProcW(g_editProc, h, msg, wp, lp);
        sync_edit_scroll_indicator(h);
        return r;
      }
    case WM_CHAR:
      if (g_mode == MODE_HOTKEY) return 0;
      /* Enter/Esc/Ctrl+A/Ctrl+Backspace karakterleri metne girmesin (bip sesi de olmaz). */
      if ((wp == L'\r' && (g_mode == MODE_PAIR || !shift)) || wp == 27 || wp == 1 || wp == 0x7f) return 0;
      break;
    case WM_VSCROLL:
    case WM_LBUTTONUP: {
      LRESULT r = CallWindowProcW(g_editProc, h, msg, wp, lp);
      sync_edit_scroll_indicator(h);
      return r;
    }
    case WM_PAINT: {
      LRESULT r = CallWindowProcW(g_editProc, h, msg, wp, lp);
      if (GetWindowTextLengthW(h) == 0) {
        HDC dc = GetDC(h);
        RECT rc;
        SendMessageW(h, EM_GETRECT, 0, (LPARAM)&rc);
        HGDIOBJ old = SelectObject(dc, g_font);
        SetBkMode(dc, TRANSPARENT);
        SetTextColor(dc, RGBHEX(g_c.muted));
        DrawTextW(dc, g_mode == MODE_NOTE ? T_PLACEHOLDER_NOTE : g_mode == MODE_PAIR ? T_PLACEHOLDER_PAIR : T_PLACEHOLDER_HOTKEY, -1, &rc,
                  DT_LEFT | DT_TOP | DT_WORDBREAK | DT_NOPREFIX);
        SelectObject(dc, old);
        ReleaseDC(h, dc);
      }
      return r;
    }
  }
  return CallWindowProcW(g_editProc, h, msg, wp, lp);
}

static void draw_text(HDC dc, const wchar_t *text, RECT *rc, COLORREF color, HFONT font, UINT flags) {
  SelectObject(dc, font);
  SetTextColor(dc, color);
  DrawTextW(dc, text, -1, rc, flags | DT_NOPREFIX);
}

/* GDI şekilleri kenar yumuşatmaz; hap ve işaretler AA_SCALE kat büyük çizilip HALFTONE ile küçültülür
   (verilen bgColor zemini üzerinde yumuşak kenar). Yazılar ClearType ile ayrıca, tam çözünürlükte çizilir. */
#define AA_SCALE 4
static void aa_shape_bg(HDC dc, int l, int t, int r, int b, int radius, COLORREF fill, const COLORREF *edge,
                        BOOL wave, COLORREF bgColor) {
  int w = r - l, h = b - t, k = AA_SCALE;
  if (w <= 0 || h <= 0) return;
  HDC mem = CreateCompatibleDC(dc);
  HBITMAP bmp = CreateCompatibleBitmap(dc, w * k, h * k);
  HGDIOBJ oldBmp = SelectObject(mem, bmp);
  RECT all = { 0, 0, w * k, h * k };
  HBRUSH bg = CreateSolidBrush(bgColor);
  FillRect(mem, &all, bg);
  DeleteObject(bg);
  HBRUSH br = CreateSolidBrush(fill);
  int pw = edge ? (S(1) > 1 ? S(1) : 1) * k : 0;
  HPEN pen = edge ? CreatePen(PS_SOLID, pw, *edge) : NULL;
  HGDIOBJ ob = SelectObject(mem, br), op = SelectObject(mem, pen ? (HGDIOBJ)pen : GetStockObject(NULL_PEN));
  int in = pw / 2;
  RoundRect(mem, in, in, w * k - in + (edge ? 0 : 1), h * k - in + (edge ? 0 : 1), radius * 2 * k, radius * 2 * k);
  SelectObject(mem, ob);
  SelectObject(mem, op);
  DeleteObject(br);
  if (pen) DeleteObject(pen);
  if (wave) {
    /* Ritim işareti: nabız çizgisi, vurgu üstü yazı renginde. */
    HPEN wp = CreatePen(PS_SOLID, (S(2) > 2 ? S(2) : 2) * k, RGBHEX(g_c.accent_ink));
    op = SelectObject(mem, wp);
    int u = w * k / 7, ox = u / 2, oy = h * k / 2;
    POINT pts[] = { { ox, oy }, { ox + u, oy }, { ox + 2 * u, oy - 2 * u }, { ox + 3 * u + u / 2, oy + 2 * u },
                    { ox + 4 * u + u / 2, oy }, { ox + 6 * u, oy } };
    Polyline(mem, pts, 6);
    SelectObject(mem, op);
    DeleteObject(wp);
  }
  int oldMode = SetStretchBltMode(dc, HALFTONE);
  POINT org;
  SetBrushOrgEx(dc, 0, 0, &org);
  StretchBlt(dc, l, t, w, h, mem, 0, 0, w * k, h * k, SRCCOPY);
  SetBrushOrgEx(dc, org.x, org.y, NULL);
  SetStretchBltMode(dc, oldMode);
  SelectObject(mem, oldBmp);
  DeleteObject(bmp);
  DeleteDC(mem);
}

static void aa_shape(HDC dc, int l, int t, int r, int b, int radius, COLORREF fill, const COLORREF *edge, BOOL wave) {
  aa_shape_bg(dc, l, t, r, b, radius, fill, edge, wave, RGBHEX(g_c.paper));
}

/* Yuvarlak uçlu dolgu (hap), isteğe bağlı ince kenarla. */
static void pill(HDC dc, int l, int t, int r, int b, COLORREF fill, const COLORREF *edge) {
  aa_shape(dc, l, t, r, b, (b - t) / 2, fill, edge, FALSE);
}

static int text_width(HDC dc, HFONT font, const wchar_t *text) {
  SIZE sz = { 0, 0 };
  HGDIOBJ old = SelectObject(dc, font);
  GetTextExtentPoint32W(dc, text, (int)wcslen(text), &sz);
  SelectObject(dc, old);
  return sz.cx;
}

/* Klavye tuşu görünümü: field-bg zeminli küçük hap + yanında açıklama. Bitiş x'ini döndürür. */
static int draw_kbd(HDC dc, int x, int cy, const wchar_t *key, const wchar_t *label) {
  int kw = text_width(dc, g_fontSmall, key) + S(14), kh = S(22);
  COLORREF edge = RGBHEX(g_c.line);
  pill(dc, x, cy - kh / 2, x + kw, cy + kh / 2, RGBHEX(g_c.field_bg), &edge);
  RECT kr = { x, cy - kh / 2, x + kw, cy + kh / 2 };
  draw_text(dc, key, &kr, RGBHEX(g_c.ink), g_fontSmall, DT_CENTER | DT_SINGLELINE | DT_VCENTER);
  x += kw + S(6);
  int lw = text_width(dc, g_fontSmall, label);
  RECT lr = { x, cy - kh / 2, x + lw + S(2), cy + kh / 2 };
  draw_text(dc, label, &lr, RGBHEX(g_c.muted), g_fontSmall, DT_LEFT | DT_SINGLELINE | DT_VCENTER);
  return x + lw + S(12);
}

static BOOL tag_char(wchar_t c) { return iswalnum(c) || c == L'_' || c == L'-'; }

/* Yazılan #etiketler yazı alanının altında hap olarak görünür (uygulamadaki etiket ayrıştırmasıyla aynı ruhta). */
static void draw_tags(HDC dc, int left, int right, int cy) {
  int len = GetWindowTextLengthW(g_edit);
  if (len <= 0) return;
  wchar_t *text = malloc(((size_t)len + 1) * sizeof *text);
  if (!text) return;
  GetWindowTextW(g_edit, text, len + 1);
  wchar_t seen[8][40];
  int count = 0, x = left, h = S(24);
  COLORREF edge = RGBHEX(g_c.accent_line);
  for (int i = 0; text[i] && count < 8; i++) {
    if (text[i] != L'#' || (i > 0 && tag_char(text[i - 1])) || !tag_char(text[i + 1])) continue;
    wchar_t tag[40];
    int n = 0;
    tag[n++] = L'#';
    for (int j = i + 1; text[j] && tag_char(text[j]) && n < 39; j++) tag[n++] = text[j];
    tag[n] = 0;
    BOOL dup = FALSE;
    for (int k = 0; k < count; k++) if (_wcsicmp(seen[k], tag) == 0) dup = TRUE;
    if (dup) continue;
    int w = text_width(dc, g_fontPill, tag) + S(20);
    if (x + w > right) break;
    wcscpy(seen[count++], tag);
    pill(dc, x, cy - h / 2, x + w, cy + h / 2, RGBHEX(g_c.field_bg), &edge);
    RECT tr = { x, cy - h / 2, x + w, cy + h / 2 };
    draw_text(dc, tag, &tr, RGBHEX(g_c.green), g_fontPill, DT_CENTER | DT_SINGLELINE | DT_VCENTER);
    x += w + S(6);
  }
  free(text);
}

/* Thin theme-matched scrollbar thumb drawn only when the edit text overflows vertically. */
static void draw_edit_scrollbar(HDC dc, const RECT *client, int pad) {
  if (!g_edit || g_mode == MODE_HOTKEY) return;
  int total = (int)SendMessageW(g_edit, EM_GETLINECOUNT, 0, 0);
  RECT er;
  SendMessageW(g_edit, EM_GETRECT, 0, (LPARAM)&er);
  TEXTMETRICW tm;
  HGDIOBJ old = SelectObject(dc, g_font);
  GetTextMetricsW(dc, &tm);
  SelectObject(dc, old);
  int lineH = tm.tmHeight > 0 ? tm.tmHeight : S(18);
  int vis = (er.bottom - er.top) / lineH;
  if (vis < 1) vis = 1;
  if (total <= vis) return;
  int first = (int)SendMessageW(g_edit, EM_GETFIRSTVISIBLELINE, 0, 0);
  int maxFirst = total - vis;
  if (first < 0) first = 0;
  if (first > maxFirst) first = maxFirst;
  int top = S(62), bot = client->bottom - S(102);
  int trackH = bot - top;
  if (trackH <= S(16)) return;
  int w = S(4);
  if (w < 3) w = 3;
  int right = client->right - pad;
  int left = right - w;
  int thumbH = (trackH * vis) / total;
  if (thumbH < S(22)) thumbH = S(22);
  if (thumbH > trackH) thumbH = trackH;
  int thumbY = top + (maxFirst > 0 ? ((trackH - thumbH) * first) / maxFirst : 0);
  aa_shape_bg(dc, left, thumbY, right, thumbY + thumbH, w / 2, RGBHEX(g_c.muted), NULL, FALSE, RGBHEX(g_c.paper));
}

static void paint(HWND hwnd) {
  PAINTSTRUCT ps;
  HDC screen = BeginPaint(hwnd, &ps);
  RECT rc;
  GetClientRect(hwnd, &rc);
  HDC dc = CreateCompatibleDC(screen);
  HBITMAP bmp = CreateCompatibleBitmap(screen, rc.right, rc.bottom);
  HGDIOBJ oldBmp = SelectObject(dc, bmp);
  HBRUSH paper = CreateSolidBrush(RGBHEX(g_c.paper));
  FillRect(dc, &rc, paper);
  DeleteObject(paper);
  SetBkMode(dc, TRANSPARENT);
  int pad = S(22);

  /* Başlık: vurgu renginde ritim işareti, tıklanabilir hedef alan hapı + hızlı proje yuvarlakları; sağda eşitleme durumu. */
  int headTop = S(16), headH = S(28), mark = S(28);
  COLORREF accent = RGBHEX(g_c.green);
  aa_shape(dc, pad, headTop, pad + mark, headTop + mark, S(9), accent, NULL, TRUE);
  wchar_t pillBuf[96];
  COLORREF dotColor = accent;
  BOOL hasSelectedSpace = FALSE;
  SpaceItem spaceCopy[MAX_SPACES];
  int spaceCount = 0;
  int selSpace = -1;
  if (g_mode == MODE_NOTE) {
    EnterCriticalSection(&g_cfgLock);
    spaceCount = g_spaceCount;
    selSpace = g_selectedSpace;
    if (spaceCount > 0) memcpy(spaceCopy, g_spaces, (size_t)spaceCount * sizeof(SpaceItem));
    LeaveCriticalSection(&g_cfgLock);
    if (selSpace >= 0 && selSpace < spaceCount) {
      swprintf(pillBuf, 96, L"%ls  ▾", spaceCopy[selSpace].name);
      dotColor = RGBHEX(spaceCopy[selSpace].color);
      hasSelectedSpace = TRUE;
    } else {
      swprintf(pillBuf, 96, L"%ls  ▾", T_PILL_NOTE);
    }
  } else {
    wcscpy(pillBuf, g_mode == MODE_PAIR ? T_PILL_PAIR
                    : g_hotTarget == FOCUS_HOTKEY_ID ? T_PILL_FOCUS_HOTKEY : T_PILL_HOTKEY);
  }
  int px = pad + mark + S(10);
  int maxPw = rc.right - pad - px - S(10);
  int dotSpace = g_mode == MODE_NOTE ? S(18) : 0;
  int pw = text_width(dc, g_fontPill, pillBuf) + S(24) + dotSpace;
  if (pw > S(210)) pw = S(210);
  if (pw > maxPw) pw = maxPw;
  SetRect(&g_pillRect, px, headTop, px + pw, headTop + headH);
  COLORREF pillBg = RGBHEX(g_c.field_bg);
  COLORREF pillBorder = hasSelectedSpace ? RGBHEX(g_c.accent_line) : RGBHEX(g_c.line);
  pill(dc, px, headTop, px + pw, headTop + headH, pillBg, g_mode == MODE_NOTE ? &pillBorder : NULL);
  if (g_mode == MODE_NOTE) {
    int dotD = S(9);
    int dotX = px + S(10), dotY = headTop + (headH - dotD) / 2;
    aa_shape_bg(dc, dotX, dotY, dotX + dotD, dotY + dotD, dotD / 2, dotColor, NULL, FALSE, pillBg);
  }
  RECT pr = { px + (g_mode == MODE_NOTE ? S(24) : S(10)), headTop, px + pw - S(10), headTop + headH };
  draw_text(dc, pillBuf, &pr, RGBHEX(g_c.ink), g_fontPill,
            (g_mode == MODE_NOTE ? DT_LEFT : DT_CENTER) | DT_SINGLELINE | DT_VCENTER | DT_END_ELLIPSIS);

  wchar_t sync[64] = L"";
  BOOL syncAlert = FALSE;
  if (g_mode == MODE_NOTE && is_paired()) {
    if (g_lastResult == FLUSH_AUTH) { wcscpy(sync, T_STATUS_AUTH); syncAlert = TRUE; }
    else if (g_pending > 0) swprintf(sync, 64, T_STATUS_PENDING, (int)g_pending);
  }
  int syncW = sync[0] ? text_width(dc, g_fontSmall, sync) + S(14) : 0;

  /* Hızlı geçiş için proje alanı renkli yuvarlakları (Zen tarzı tek tık) */
  g_orbCount = 0;
  if (g_mode == MODE_NOTE && spaceCount > 0) {
    int ox = px + pw + S(8);
    int orbLimit = rc.right - pad - syncW;
    int chip = S(26), gap = S(4);
    for (int i = 0; i < spaceCount && g_orbCount < MAX_HEADER_ORBS; i++) {
      if (strcmp(spaceCopy[i].type, "project") != 0) continue;
      if (ox + chip > orbLimit) break;
      RECT orc = { ox, headTop + (headH - chip) / 2, ox + chip, headTop + (headH + chip) / 2 };
      g_orbs[g_orbCount].rc = orc;
      g_orbs[g_orbCount].spaceIdx = i;
      memcpy(g_orbs[g_orbCount].spaceType, spaceCopy[i].type, sizeof g_orbs[g_orbCount].spaceType);
      memcpy(g_orbs[g_orbCount].spaceId, spaceCopy[i].id, sizeof g_orbs[g_orbCount].spaceId);
      BOOL isSel = (selSpace == i);
      BOOL isHov = (g_hoverOrb == g_orbCount);
      COLORREF chipBg = (isSel || isHov) ? RGBHEX(g_c.field_bg) : RGBHEX(g_c.paper);
      if (isSel || isHov) {
        COLORREF edge = isSel ? RGBHEX(g_c.accent_line) : RGBHEX(g_c.line);
        aa_shape(dc, orc.left, orc.top, orc.right, orc.bottom, S(8), chipBg, &edge, FALSE);
      }
      int d = isSel ? S(12) : isHov ? S(11) : S(10);
      int cx = (orc.left + orc.right - d) / 2;
      int cy = (orc.top + orc.bottom - d) / 2;
      aa_shape_bg(dc, cx, cy, cx + d, cy + d, d / 2, RGBHEX(spaceCopy[i].color), NULL, FALSE, chipBg);
      g_orbCount++;
      ox += chip + gap;
    }
  }
  if (sync[0]) {
    int sx = g_orbCount > 0 ? g_orbs[g_orbCount - 1].rc.right + S(8) : px + pw + S(12);
    RECT sr = { sx, headTop, rc.right - pad, headTop + headH };
    draw_text(dc, sync, &sr, RGBHEX(syncAlert ? g_c.ink : g_c.muted), g_fontSmall,
              DT_RIGHT | DT_SINGLELINE | DT_VCENTER | DT_END_ELLIPSIS);
  }

  /* Thin scrollbar indicator on the right edge when text overflows the visible edit area. */
  draw_edit_scrollbar(dc, &rc, pad);

  /* Etiket hapları yazı alanının hemen altında. */
  if (g_mode == MODE_NOTE) draw_tags(dc, pad, rc.right - pad, rc.bottom - S(78));

  /* İnce ayırıcı ve alt satır: solda durum ya da klavye ipuçları, sağda Kaydet hapı. */
  int divY = rc.bottom - S(58);
  HBRUSH lineBr = CreateSolidBrush(RGBHEX(g_c.line));
  RECT div = { pad, divY, rc.right - pad, divY + 1 };
  FillRect(dc, &div, lineBr);
  DeleteObject(lineBr);

  const wchar_t *btnText = g_mode == MODE_PAIR ? T_BUTTON_PAIR : T_BUTTON_SAVE;
  int bh = S(36), bw = text_width(dc, g_fontPill, btnText) + S(32), cy = divY + S(29);
  SetRect(&g_btnRect, rc.right - pad - bw, cy - bh / 2, rc.right - pad, cy + bh / 2);
  pill(dc, g_btnRect.left, g_btnRect.top, g_btnRect.right, g_btnRect.bottom,
       g_verifying ? RGBHEX(g_c.accent_line) : accent, NULL);
  draw_text(dc, btnText, &g_btnRect, RGBHEX(g_c.accent_ink), g_fontPill, DT_CENTER | DT_SINGLELINE | DT_VCENTER);

  RECT foot = { pad, divY + S(8), g_btnRect.left - S(14), rc.bottom - S(6) };
  if (g_status[0]) {
    if (g_statusError) {
      RECT bar = { pad, cy - S(8), pad + S(3), cy + S(8) };
      HBRUSH b = CreateSolidBrush(accent);
      FillRect(dc, &bar, b);
      DeleteObject(b);
      foot.left += S(10);
    }
    draw_text(dc, g_status, &foot, RGBHEX(g_statusError ? g_c.ink : g_c.muted), g_fontSmall,
              DT_LEFT | DT_WORDBREAK | DT_END_ELLIPSIS);
  } else if (g_inactive) {
    wchar_t kept[200];
    swprintf(kept, 200, T_HINT_KEPT, g_cfg.hotkey);
    draw_text(dc, kept, &foot, RGBHEX(g_c.muted), g_fontSmall, DT_LEFT | DT_WORDBREAK | DT_END_ELLIPSIS);
  } else if (g_mode == MODE_NOTE) {
    int x = draw_kbd(dc, pad, cy, T_KBD_NEWLINE, T_KBD_NEWLINE_LABEL);
    x = draw_kbd(dc, x, cy, T_KBD_SPACE, T_KBD_SPACE_LABEL);
    draw_kbd(dc, x, cy, T_KBD_ESC, T_KBD_ESC_LABEL);
  } else {
    draw_text(dc, g_mode == MODE_PAIR ? T_HINT_PAIR : T_HINT_HOTKEY, &foot, RGBHEX(g_c.muted), g_fontSmall,
              DT_LEFT | DT_WORDBREAK | DT_END_ELLIPSIS);
  }

  BitBlt(screen, 0, 0, rc.right, rc.bottom, dc, 0, 0, SRCCOPY);
  SelectObject(dc, oldBmp);
  DeleteObject(bmp);
  DeleteDC(dc);
  EndPaint(hwnd, &ps);
}

static BOOL pop_row_clickable(int kind) {
  return kind == PROW_INBOX || kind == PROW_SPACE || kind == PROW_COURSES_TOGGLE;
}

static void space_popover_hide(void) {
  g_menuOpen = FALSE;
  g_popHover = -1;
  g_popTrackLeave = FALSE;
  if (g_popWnd && IsWindowVisible(g_popWnd)) ShowWindow(g_popWnd, SW_HIDE);
}

static int space_popover_rebuild(int width) {
  EnterCriticalSection(&g_cfgLock);
  int count = g_spaceCount;
  SpaceItem copy[MAX_SPACES];
  if (count > 0) memcpy(copy, g_spaces, (size_t)count * sizeof(SpaceItem));
  LeaveCriticalSection(&g_cfgLock);

  int pad = S(6), y = pad, rowH = S(34), hdrH = S(22), sepH = S(9);
  g_popRowCount = 0;

  /* Gelen Kutusu */
  PopRow *r = &g_popRows[g_popRowCount++];
  memset(r, 0, sizeof *r);
  r->kind = PROW_INBOX;
  r->spaceIdx = -1;
  r->color = g_c.green;
  wcscpy(r->label, T_PILL_NOTE);
  SetRect(&r->rc, pad, y, width - pad, y + rowH);
  y += rowH;

  int projCount = 0, courseCount = 0;
  for (int i = 0; i < count; i++) {
    if (strcmp(copy[i].type, "project") == 0) projCount++;
    else courseCount++;
  }

  if (projCount > 0) {
    r = &g_popRows[g_popRowCount++];
    memset(r, 0, sizeof *r);
    r->kind = PROW_SEP;
    SetRect(&r->rc, pad + S(6), y, width - pad - S(6), y + sepH);
    y += sepH;

    r = &g_popRows[g_popRowCount++];
    memset(r, 0, sizeof *r);
    r->kind = PROW_HEADER;
    wcscpy(r->label, T_SPACE_PROJECTS);
    SetRect(&r->rc, pad + S(10), y, width - pad - S(10), y + hdrH);
    y += hdrH;

    for (int i = 0; i < count && g_popRowCount < MAX_SPACES + 6; i++) {
      if (strcmp(copy[i].type, "project") != 0) continue;
      r = &g_popRows[g_popRowCount++];
      memset(r, 0, sizeof *r);
      r->kind = PROW_SPACE;
      r->spaceIdx = i;
      memcpy(r->spaceType, copy[i].type, sizeof r->spaceType);
      memcpy(r->spaceId, copy[i].id, sizeof r->spaceId);
      r->color = copy[i].color;
      wcscpy(r->label, copy[i].name);
      wcscpy(r->badge, copy[i].code);
      SetRect(&r->rc, pad, y, width - pad, y + rowH);
      y += rowH;
    }
  }

  if (courseCount > 0) {
    r = &g_popRows[g_popRowCount++];
    memset(r, 0, sizeof *r);
    r->kind = PROW_SEP;
    SetRect(&r->rc, pad + S(6), y, width - pad - S(6), y + sepH);
    y += sepH;

    r = &g_popRows[g_popRowCount++];
    memset(r, 0, sizeof *r);
    r->kind = PROW_COURSES_TOGGLE;
    r->spaceIdx = -2;
    swprintf(r->label, 96, L"%ls  %ls (%d)", g_popShowCourses ? L"▾" : L"▸", T_SPACE_COURSES, courseCount);
    SetRect(&r->rc, pad, y, width - pad, y + S(30));
    y += S(30);

    if (g_popShowCourses) {
      for (int i = 0; i < count && g_popRowCount < MAX_SPACES + 7; i++) {
        if (strcmp(copy[i].type, "course") != 0) continue;
        r = &g_popRows[g_popRowCount++];
        memset(r, 0, sizeof *r);
        r->kind = PROW_SPACE;
        r->spaceIdx = i;
        memcpy(r->spaceType, copy[i].type, sizeof r->spaceType);
        memcpy(r->spaceId, copy[i].id, sizeof r->spaceId);
        r->color = copy[i].color;
        wcscpy(r->label, copy[i].name);
        wcscpy(r->badge, copy[i].code);
        SetRect(&r->rc, pad, y, width - pad, y + rowH);
        y += rowH;
      }
    }
  }
  return y + pad;
}

static void popover_clamp_scroll(void) {
  int maxScroll = g_popContentH - g_popViewH;
  if (maxScroll < 0) maxScroll = 0;
  if (g_popScroll > maxScroll) g_popScroll = maxScroll;
  if (g_popScroll < 0) g_popScroll = 0;
}

/* Klavyeyle seçilen satır görünür alanın dışındaysa kaydırır. */
static void popover_ensure_visible(int idx) {
  if (idx < 0 || idx >= g_popRowCount) return;
  RECT *rc = &g_popRows[idx].rc;
  int pad = S(6);
  if (rc->top - pad < g_popScroll) g_popScroll = rc->top - pad;
  else if (rc->bottom + pad > g_popScroll + g_popViewH) g_popScroll = rc->bottom + pad - g_popViewH;
  popover_clamp_scroll();
}

static void space_popover_place(HWND owner, BOOL showNow) {
  if (!g_popWnd) return;
  int w = S(276);
  int h = space_popover_rebuild(w);
  POINT pt = { g_pillRect.left, g_pillRect.bottom + S(6) };
  ClientToScreen(owner, &pt);
  HMONITOR mon = MonitorFromPoint(pt, MONITOR_DEFAULTTONEAREST);
  MONITORINFO mi;
  mi.cbSize = sizeof mi;
  GetMonitorInfoW(mon, &mi);
  int maxH = (mi.rcWork.bottom - mi.rcWork.top) * 70 / 100;
  g_popContentH = h;
  if (h > maxH) h = maxH;
  g_popViewH = h;
  if (showNow) g_popScroll = 0;
  popover_clamp_scroll();
  if (pt.x + w > mi.rcWork.right - S(8)) pt.x = mi.rcWork.right - w - S(8);
  if (pt.x < mi.rcWork.left + S(8)) pt.x = mi.rcWork.left + S(8);
  if (pt.y + h > mi.rcWork.bottom - S(8)) {
    POINT topPt = { g_pillRect.left, g_pillRect.top - S(6) };
    ClientToScreen(owner, &topPt);
    pt.y = topPt.y - h;
    if (pt.y < mi.rcWork.top + S(8)) pt.y = mi.rcWork.top + S(8);
  }
  SetWindowPos(g_popWnd, HWND_TOPMOST, pt.x, pt.y, w, h, showNow ? SWP_SHOWWINDOW : SWP_NOACTIVATE);
  if (showNow) {
    SetForegroundWindow(g_popWnd);
    SetFocus(g_popWnd);
  }
  InvalidateRect(g_popWnd, NULL, FALSE);
}

static void space_popover_paint(HWND hwnd) {
  PAINTSTRUCT ps;
  HDC screen = BeginPaint(hwnd, &ps);
  RECT rc;
  GetClientRect(hwnd, &rc);
  HDC dc = CreateCompatibleDC(screen);
  HBITMAP bmp = CreateCompatibleBitmap(screen, rc.right, rc.bottom);
  HGDIOBJ oldBmp = SelectObject(dc, bmp);
  COLORREF bgCol = RGBHEX(g_c.paper);
  HBRUSH bg = CreateSolidBrush(bgCol);
  FillRect(dc, &rc, bg);
  DeleteObject(bg);
  SetBkMode(dc, TRANSPARENT);
  /* Satır koordinatları içerik uzayında: görünüm kaydırma miktarı kadar yukarı kaydırılır. */
  SetViewportOrgEx(dc, 0, -g_popScroll, NULL);

  EnterCriticalSection(&g_cfgLock);
  int sel = g_selectedSpace;
  LeaveCriticalSection(&g_cfgLock);

  for (int i = 0; i < g_popRowCount; i++) {
    PopRow *r = &g_popRows[i];
    if (r->kind == PROW_SEP) {
      int my = (r->rc.top + r->rc.bottom) / 2;
      RECT lr = { r->rc.left, my, r->rc.right, my + 1 };
      HBRUSH lb = CreateSolidBrush(RGBHEX(g_c.line));
      FillRect(dc, &lr, lb);
      DeleteObject(lb);
      continue;
    }
    if (r->kind == PROW_HEADER) {
      draw_text(dc, r->label, &r->rc, RGBHEX(g_c.muted), g_fontEyebrow, DT_LEFT | DT_SINGLELINE | DT_VCENTER);
      continue;
    }
    BOOL isSelected = (r->kind == PROW_INBOX && sel < 0) || (r->kind == PROW_SPACE && r->spaceIdx == sel);
    BOOL isHover = (g_popHover == i);
    COLORREF rowBg = (isHover || isSelected) ? RGBHEX(g_c.field_bg) : bgCol;
    if (isHover || isSelected) {
      COLORREF edge = isSelected ? RGBHEX(g_c.accent_line) : RGBHEX(g_c.line);
      aa_shape_bg(dc, r->rc.left, r->rc.top, r->rc.right, r->rc.bottom, S(8), rowBg, &edge, FALSE, bgCol);
    }
    if (r->kind == PROW_COURSES_TOGGLE) {
      RECT tr = { r->rc.left + S(10), r->rc.top, r->rc.right - S(10), r->rc.bottom };
      draw_text(dc, r->label, &tr, RGBHEX(isHover ? g_c.ink : g_c.muted), g_fontSmall,
                DT_LEFT | DT_SINGLELINE | DT_VCENTER);
      continue;
    }
    /* Renkli yuvarlak nokta */
    int dotD = S(10);
    int dx = r->rc.left + S(11);
    int dy = (r->rc.top + r->rc.bottom - dotD) / 2;
    aa_shape_bg(dc, dx, dy, dx + dotD, dy + dotD, dotD / 2, RGBHEX(r->color), NULL, FALSE, rowBg);

    /* Sağ tarafta kısa kod ve seçili işareti */
    int rightEdge = r->rc.right - S(10);
    if (isSelected) {
      int cw = text_width(dc, g_fontPill, L"✓");
      RECT cr = { rightEdge - cw, r->rc.top, rightEdge, r->rc.bottom };
      draw_text(dc, L"✓", &cr, RGBHEX(g_c.green), g_fontPill, DT_RIGHT | DT_SINGLELINE | DT_VCENTER);
      rightEdge -= cw + S(8);
    }
    if (r->badge[0]) {
      int bw = text_width(dc, g_fontSmall, r->badge);
      RECT br = { rightEdge - bw, r->rc.top, rightEdge, r->rc.bottom };
      draw_text(dc, r->badge, &br, RGBHEX(g_c.muted), g_fontSmall, DT_RIGHT | DT_SINGLELINE | DT_VCENTER);
      rightEdge -= bw + S(8);
    }
    RECT lr = { dx + dotD + S(10), r->rc.top, rightEdge, r->rc.bottom };
    draw_text(dc, r->label, &lr, RGBHEX(g_c.ink), isSelected ? g_fontPill : g_fontSmall,
              DT_LEFT | DT_SINGLELINE | DT_VCENTER | DT_END_ELLIPSIS);
  }

  SetViewportOrgEx(dc, 0, 0, NULL);
  if (g_popContentH > g_popViewH && g_popViewH > 0) {
    int trackH = rc.bottom - S(8);
    int thumbH = trackH * g_popViewH / g_popContentH;
    if (thumbH < S(18)) thumbH = S(18);
    int thumbY = S(4) + (trackH - thumbH) * g_popScroll / (g_popContentH - g_popViewH);
    RECT tr = { rc.right - S(5), thumbY, rc.right - S(2), thumbY + thumbH };
    HBRUSH tb = CreateSolidBrush(RGBHEX(g_c.line));
    FillRect(dc, &tr, tb);
    DeleteObject(tb);
  }

  BitBlt(screen, 0, 0, rc.right, rc.bottom, dc, 0, 0, SRCCOPY);
  SelectObject(dc, oldBmp);
  DeleteObject(bmp);
  DeleteDC(dc);
  EndPaint(hwnd, &ps);
}

static void space_popover_activate(int idx) {
  if (idx < 0 || idx >= g_popRowCount) return;
  PopRow *r = &g_popRows[idx];
  if (r->kind == PROW_COURSES_TOGGLE) {
    g_popShowCourses = !g_popShowCourses;
    g_popHover = -1;
    space_popover_place(g_wnd, FALSE);
    return;
  }
  if (r->kind == PROW_INBOX || r->kind == PROW_SPACE) {
    EnterCriticalSection(&g_cfgLock);
    if (r->kind == PROW_INBOX) g_selectedSpace = -1;
    else {
      int cur = space_find(g_spaces, g_spaceCount, r->spaceType, r->spaceId);
      if (cur >= 0) g_selectedSpace = cur; /* alan bu arada silindiyse seçim değişmez */
    }
    LeaveCriticalSection(&g_cfgLock);
    space_popover_hide();
    InvalidateRect(g_wnd, NULL, FALSE);
    if (IsWindowVisible(g_wnd)) {
      SetForegroundWindow(g_wnd);
      SetFocus(g_edit);
    }
  }
}

/* Ana pencerenin odak kaybı: boşsa gizlenir, yazı varsa sönük bekler. */
static void main_lose_focus(void) {
  if (!IsWindowVisible(g_wnd) || g_verifying) return;
  if (GetWindowTextLengthW(g_edit) == 0) popup_hide(FALSE);
  else { g_inactive = TRUE; set_border(); InvalidateRect(g_wnd, NULL, FALSE); }
}

static LRESULT CALLBACK popover_proc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
  switch (msg) {
    case WM_ERASEBKGND:
      return 1;
    case WM_PAINT:
      space_popover_paint(hwnd);
      return 0;
    case WM_MOUSEMOVE: {
      if (!g_popTrackLeave) {
        TRACKMOUSEEVENT tme = { sizeof tme, TME_LEAVE, hwnd, 0 };
        TrackMouseEvent(&tme);
        g_popTrackLeave = TRUE;
      }
      POINT pt = { (short)LOWORD(lp), (short)HIWORD(lp) + g_popScroll };
      int next = -1;
      for (int i = 0; i < g_popRowCount; i++) {
        if (pop_row_clickable(g_popRows[i].kind) && PtInRect(&g_popRows[i].rc, pt)) { next = i; break; }
      }
      if (next != g_popHover) { g_popHover = next; InvalidateRect(hwnd, NULL, FALSE); }
      return 0;
    }
    case WM_MOUSELEAVE:
      g_popTrackLeave = FALSE;
      if (g_popHover != -1) { g_popHover = -1; InvalidateRect(hwnd, NULL, FALSE); }
      return 0;
    case WM_SETCURSOR:
      if (LOWORD(lp) == HTCLIENT && g_popHover >= 0) {
        SetCursor(LoadCursorW(NULL, IDC_HAND));
        return TRUE;
      }
      break;
    case WM_MOUSEWHEEL: {
      int delta = GET_WHEEL_DELTA_WPARAM(wp);
      g_popScroll -= delta * S(34) * 3 / WHEEL_DELTA;
      popover_clamp_scroll();
      g_popHover = -1;
      InvalidateRect(hwnd, NULL, FALSE);
      return 0;
    }
    case WM_LBUTTONUP: {
      POINT pt = { (short)LOWORD(lp), (short)HIWORD(lp) + g_popScroll };
      for (int i = 0; i < g_popRowCount; i++) {
        if (pop_row_clickable(g_popRows[i].kind) && PtInRect(&g_popRows[i].rc, pt)) {
          space_popover_activate(i);
          return 0;
        }
      }
      return 0;
    }
    case WM_KEYDOWN:
      if (wp == VK_ESCAPE) {
        space_popover_hide();
        if (IsWindowVisible(g_wnd)) { SetForegroundWindow(g_wnd); SetFocus(g_edit); }
        return 0;
      }
      if (wp == VK_RETURN && g_popHover >= 0) {
        space_popover_activate(g_popHover);
        return 0;
      }
      if (wp == VK_DOWN || wp == VK_UP) {
        int step = wp == VK_DOWN ? 1 : -1;
        int start = g_popHover < 0 ? (step > 0 ? -1 : g_popRowCount) : g_popHover;
        for (int k = 1; k <= g_popRowCount; k++) {
          int cand = (start + step * k + g_popRowCount * 2) % g_popRowCount;
          if (pop_row_clickable(g_popRows[cand].kind)) {
            g_popHover = cand;
            popover_ensure_visible(cand);
            InvalidateRect(hwnd, NULL, FALSE);
            break;
          }
        }
        return 0;
      }
      break;
    case WM_ACTIVATE:
      if (LOWORD(wp) == WA_INACTIVE) {
        space_popover_hide();
        if ((HWND)lp == g_wnd) return 0;
        /* Popover açıkken başka uygulamaya geçildi: ana pencere zaten etkin olmadığından kendi
           WA_INACTIVE'ini almaz; aynı kuralı burada uygula (boş üstte-kalan pencere ekranda kalmasın). */
        main_lose_focus();
      }
      return 0;
  }
  return DefWindowProcW(hwnd, msg, wp, lp);
}

static void show_space_menu(HWND hwnd) {
  if (g_popWnd && IsWindowVisible(g_popWnd)) {
    space_popover_hide();
    SetFocus(g_edit);
    return;
  }
  g_menuOpen = TRUE;
  g_popHover = -1;
  space_popover_place(hwnd, TRUE);
}

static void show_menu(HWND hwnd, int x, int y) {
  HMENU m = CreatePopupMenu(), theme = CreatePopupMenu();
  wchar_t label[128];
  BOOL paired = is_paired();
  if (paired) {
    swprintf(label, 128, T_MENU_WRITE, g_cfg.hotkey);
    AppendMenuW(m, MF_STRING, IDM_WRITE, label);
  } else AppendMenuW(m, MF_STRING, IDM_PAIR, T_MENU_CONNECT);
  SetMenuDefaultItem(m, paired ? IDM_WRITE : IDM_PAIR, FALSE);
  swprintf(label, 128, T_MENU_FOCUS, g_cfg.focusHotkey);
  AppendMenuW(m, MF_STRING, IDM_FOCUS, label);
  AppendMenuW(m, MF_STRING | (g_cfg.focusTopmost ? MF_CHECKED : 0), IDM_FOCUS_TOPMOST, T_MENU_FOCUS_TOP);
  AppendMenuW(m, MF_STRING | (g_cfg.focusPrewarm ? MF_CHECKED : 0), IDM_FOCUS_WARM, T_MENU_FOCUS_WARM);
  if (g_pending > 0) {
    swprintf(label, 128, T_MENU_PENDING, (int)g_pending);
    AppendMenuW(m, MF_STRING | MF_GRAYED, 0, label);
    AppendMenuW(m, MF_STRING, IDM_SEND, T_MENU_SEND);
  }
  AppendMenuW(m, MF_SEPARATOR, 0, NULL);
  AppendMenuW(theme, MF_STRING, IDM_THEME_SYSTEM, T_THEME_SYSTEM);
  AppendMenuW(theme, MF_STRING, IDM_THEME_LIGHT, T_THEME_LIGHT);
  AppendMenuW(theme, MF_STRING, IDM_THEME_DARK, T_THEME_DARK);
  UINT checked = wcscmp(g_cfg.theme, L"light") == 0 ? IDM_THEME_LIGHT
               : wcscmp(g_cfg.theme, L"dark") == 0 ? IDM_THEME_DARK : IDM_THEME_SYSTEM;
  CheckMenuRadioItem(theme, IDM_THEME_SYSTEM, IDM_THEME_DARK, checked, MF_BYCOMMAND);
  AppendMenuW(m, MF_POPUP, (UINT_PTR)theme, T_MENU_THEME);
  AppendMenuW(m, MF_STRING | (autostart_is_mine() ? MF_CHECKED : 0), IDM_AUTOSTART, T_MENU_AUTOSTART);
  swprintf(label, 128, T_MENU_HOTKEY, g_cfg.hotkey);
  AppendMenuW(m, MF_STRING, IDM_HOTKEY, label);
  swprintf(label, 128, T_MENU_FOCUS_HOTKEY, g_cfg.focusHotkey);
  AppendMenuW(m, MF_STRING, IDM_FOCUS_HOTKEY, label);
  if (paired) AppendMenuW(m, MF_STRING, IDM_PAIR, T_MENU_PAIR);
  AppendMenuW(m, MF_STRING, IDM_FOLDER, T_MENU_FOLDER);
  swprintf(label, 128, T_MENU_VERSION, QN_VERSION_W);
  AppendMenuW(m, MF_STRING | MF_GRAYED, 0, label);
  AppendMenuW(m, MF_SEPARATOR, 0, NULL);
  AppendMenuW(m, MF_STRING, IDM_EXIT, T_MENU_EXIT);
  SetForegroundWindow(hwnd);
  TrackPopupMenuEx(m, TPM_RIGHTBUTTON | TPM_BOTTOMALIGN, x, y, hwnd, NULL);
  PostMessageW(hwnd, WM_NULL, 0, 0);
  DestroyMenu(m);
}

static void set_theme(const wchar_t *theme) {
  EnterCriticalSection(&g_cfgLock);
  wcscpy(g_cfg.theme, theme);
  LeaveCriticalSection(&g_cfgLock);
  WritePrivateProfileStringW(L"ritim", L"theme", theme, g_ini);
  apply_colors();
  InvalidateRect(g_wnd, NULL, TRUE);
  InvalidateRect(g_edit, NULL, TRUE);
}

static void toggle_popup(void) {
  if (IsWindowVisible(g_wnd) && GetForegroundWindow() == g_wnd) popup_hide(FALSE);
  else popup_show(is_paired() ? MODE_NOTE : MODE_PAIR);
}

static void draft_save(void);

static LRESULT CALLBACK wnd_proc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
  if (msg == g_taskbarCreated && g_taskbarCreated) { tray_add(); return 0; }
  switch (msg) {
    case WM_CREATE:
      g_edit = CreateWindowExW(0, L"EDIT", L"", WS_CHILD | WS_VISIBLE | ES_MULTILINE | ES_AUTOVSCROLL, 0, 0, 10, 10,
                               hwnd, NULL, g_inst, NULL);
      g_editProc = (WNDPROC)SetWindowLongPtrW(g_edit, GWLP_WNDPROC, (LONG_PTR)edit_proc);
      SendMessageW(g_edit, EM_SETMARGINS, EC_LEFTMARGIN | EC_RIGHTMARGIN, 0);
      return 0;
    case WM_ERASEBKGND:
      return 1;
    case WM_TIMER:
      if (wp == ANIM_TIMER_ID) anim_tick();
      else if (wp == FOCUS_TIMER_ID) focus_wait_tick();
      else if (wp == FOCUS_PREWARM_TIMER_ID) focus_prewarm();
      return 0;
    case WM_LBUTTONDOWN: {
      POINT pt = { (short)LOWORD(lp), (short)HIWORD(lp) };
      if (g_mode == MODE_NOTE && PtInRect(&g_pillRect, pt)) {
        show_space_menu(hwnd);
        return 0;
      }
      if (g_mode == MODE_NOTE) {
        for (int i = 0; i < g_orbCount; i++) {
          if (PtInRect(&g_orbs[i].rc, pt)) {
            space_popover_hide();
            EnterCriticalSection(&g_cfgLock);
            int cur = space_find(g_spaces, g_spaceCount, g_orbs[i].spaceType, g_orbs[i].spaceId);
            if (cur >= 0) g_selectedSpace = (g_selectedSpace == cur) ? -1 : cur;
            LeaveCriticalSection(&g_cfgLock);
            InvalidateRect(hwnd, NULL, FALSE);
            SetFocus(g_edit);
            return 0;
          }
        }
      }
      if (PtInRect(&g_btnRect, pt)) {
        if (g_mode == MODE_NOTE) submit_note();
        else if (g_mode == MODE_PAIR) submit_pair();
        else hotkey_save();
      }
      if (IsWindowVisible(hwnd)) SetFocus(g_edit);
      return 0;
    }
    case WM_MOUSEMOVE: {
      if (g_mode == MODE_NOTE) {
        if (!g_mainTrackLeave) {
          TRACKMOUSEEVENT tme = { sizeof tme, TME_LEAVE, hwnd, 0 };
          TrackMouseEvent(&tme);
          g_mainTrackLeave = TRUE;
        }
        POINT pt = { (short)LOWORD(lp), (short)HIWORD(lp) };
        int next = -1;
        for (int i = 0; i < g_orbCount; i++) {
          if (PtInRect(&g_orbs[i].rc, pt)) { next = i; break; }
        }
        if (next != g_hoverOrb) { g_hoverOrb = next; InvalidateRect(hwnd, NULL, FALSE); }
      }
      return 0;
    }
    case WM_MOUSELEAVE:
      g_mainTrackLeave = FALSE;
      if (g_hoverOrb != -1) { g_hoverOrb = -1; InvalidateRect(hwnd, NULL, FALSE); }
      return 0;
    case WM_SETCURSOR:
      if (LOWORD(lp) == HTCLIENT) {
        POINT pt;
        GetCursorPos(&pt);
        ScreenToClient(hwnd, &pt);
        BOOL onOrb = FALSE;
        if (g_mode == MODE_NOTE) {
          for (int i = 0; i < g_orbCount; i++) {
            if (PtInRect(&g_orbs[i].rc, pt)) { onOrb = TRUE; break; }
          }
        }
        if (PtInRect(&g_btnRect, pt) || (g_mode == MODE_NOTE && (PtInRect(&g_pillRect, pt) || onOrb))) {
          SetCursor(LoadCursorW(NULL, IDC_HAND));
          return TRUE;
        }
      }
      break;
    case WM_MOUSEWHEEL:
      if (g_edit && g_mode != MODE_HOTKEY) {
        edit_wheel_scroll(g_edit, GET_WHEEL_DELTA_WPARAM(wp));
        return 0;
      }
      break;
    case WM_PAINT:
      paint(hwnd);
      return 0;
    case WM_CTLCOLOREDIT:
      SetTextColor((HDC)wp, RGBHEX(g_c.ink));
      SetBkColor((HDC)wp, RGBHEX(g_c.paper));
      return (LRESULT)g_fieldBrush;
    case WM_COMMAND:
      if ((HWND)lp == g_edit) {
        if (HIWORD(wp) == EN_CHANGE) {
          InvalidateRect(g_edit, NULL, TRUE);
          InvalidateRect(g_wnd, NULL, FALSE); /* Etiket hapları yazıyla birlikte güncellenir. */
          if (g_status[0] && g_statusError) set_status(NULL, FALSE);
        }
        return 0;
      }
      if (LOWORD(wp) == IDM_SPACE_INBOX) {
        EnterCriticalSection(&g_cfgLock);
        g_selectedSpace = -1;
        LeaveCriticalSection(&g_cfgLock);
        InvalidateRect(hwnd, NULL, FALSE);
        return 0;
      }
      if (LOWORD(wp) >= IDM_SPACE_BASE && LOWORD(wp) < IDM_SPACE_BASE + MAX_SPACES) {
        int idx = (int)(LOWORD(wp) - IDM_SPACE_BASE);
        EnterCriticalSection(&g_cfgLock);
        if (idx >= 0 && idx < g_spaceCount) g_selectedSpace = idx;
        LeaveCriticalSection(&g_cfgLock);
        InvalidateRect(hwnd, NULL, FALSE);
        return 0;
      }
      switch (LOWORD(wp)) {
        case IDM_WRITE: popup_show(MODE_NOTE); break;
        case IDM_PAIR: popup_show(MODE_PAIR); break;
        case IDM_HOTKEY: hotkey_popup(HOTKEY_ID); break;
        case IDM_FOCUS_HOTKEY: hotkey_popup(FOCUS_HOTKEY_ID); break;
        case IDM_FOCUS: focus_toggle(); break;
        case IDM_FOCUS_TOPMOST: focus_set_topmost(!g_cfg.focusTopmost); break;
        case IDM_FOCUS_WARM: focus_set_prewarm(!g_cfg.focusPrewarm); break;
        case IDM_SEND: InterlockedExchange(&g_lastResult, FLUSH_DONE); SetEvent(g_wake); break;
        case IDM_AUTOSTART: autostart_set(!autostart_is_mine()); break;
        case IDM_FOLDER: ShellExecuteW(NULL, L"open", g_home, NULL, NULL, SW_SHOWNORMAL); break;
        case IDM_THEME_SYSTEM: set_theme(L"system"); break;
        case IDM_THEME_LIGHT: set_theme(L"light"); break;
        case IDM_THEME_DARK: set_theme(L"dark"); break;
        case IDM_EXIT: DestroyWindow(hwnd); break;
      }
      return 0;
    case WM_ACTIVATE:
      if (LOWORD(wp) == WA_INACTIVE) {
        if (g_menuOpen || (HWND)lp == g_popWnd) return 0;
        /* Boş pencere başka yere tıklanınca gizlenir. Yazı varsa (odağı çalan bildirim, yanlış tıklama,
           Alt+Tab) pencere açık kalır ve sönükleşir; tıklayınca ya da kısayolla kaldığı yerden sürer. */
        main_lose_focus();
      } else if (IsWindowVisible(hwnd)) {
        g_inactive = FALSE;
        set_border();
        SetFocus(g_edit);
        InvalidateRect(hwnd, NULL, FALSE);
      }
      return 0;
    case WM_HOTKEY:
      if (wp != HOTKEY_ID && wp != FOCUS_HOTKEY_ID) return 0;
      if (g_mode == MODE_HOTKEY && IsWindowVisible(hwnd)) {
        /* Yakalama sırasında kayıtlı bir kısayola basıldı (tuşlar pencereye ulaşmaz): onu aday olarak göster.
           Diğer kısayolun birleşimiyse kaydetme T_HOTKEY_SAME ile reddedilir. */
        BOOL focusKey = wp == FOCUS_HOTKEY_ID;
        g_capMods = focusKey ? g_cfg.focusMods : g_cfg.hotMods;
        g_capVk = focusKey ? g_cfg.focusVk : g_cfg.hotVk;
        SetWindowTextW(g_edit, focusKey ? g_cfg.focusHotkey : g_cfg.hotkey);
        set_status(NULL, FALSE);
      } else if (wp == FOCUS_HOTKEY_ID) focus_toggle();
      else toggle_popup();
      return 0;
    case WM_APP_SHOW:
      popup_show(is_paired() ? MODE_NOTE : MODE_PAIR);
      return 0;
    case WM_APP_PAIRED:
      on_paired((PairResult)wp, (Pairing *)lp);
      return 0;
    case WM_APP_SPACES:
      InvalidateRect(hwnd, NULL, FALSE);
      return 0;
    case WM_APP_TRAY:
      switch (LOWORD(lp)) {
        case NIN_SELECT:
        case NIN_KEYSELECT:
          popup_show(is_paired() ? MODE_NOTE : MODE_PAIR);
          break;
        case WM_CONTEXTMENU:
          show_menu(hwnd, (short)LOWORD(wp), (short)HIWORD(wp));
          break;
      }
      return 0;
    case WM_APP_SYNC: {
      FlushResult r = (FlushResult)LOWORD(lp);
      if (r == FLUSH_AUTH && !g_authNotified) { g_authNotified = TRUE; tray_balloon(T_BALLOON_AUTH); }
      if (HIWORD(lp) > 0) tray_balloon(T_BALLOON_FAILED);
      tray_tip();
      if (IsWindowVisible(hwnd)) InvalidateRect(hwnd, NULL, FALSE);
      return 0;
    }
    case WM_POWERBROADCAST:
      if (wp == PBT_APMRESUMEAUTOMATIC) SetEvent(g_wake);
      return TRUE;
    case WM_DPICHANGED:
      g_dpi = HIWORD(wp);
      create_fonts();
      layout();
      return 0;
    case WM_SETTINGCHANGE:
      if (lp && wcscmp((const wchar_t *)lp, L"ImmersiveColorSet") == 0) {
        apply_colors();
        tray_refresh_icon();
        InvalidateRect(hwnd, NULL, TRUE);
      }
      return 0;
    case WM_ENDSESSION:
      if (wp) draft_save(); /* Windows kapanıyor: süreç birazdan sonlandırılır. */
      return 0;
    case WM_DESTROY:
      draft_save();
      if (g_nid.cbSize) Shell_NotifyIconW(NIM_DELETE, &g_nid);
      if (g_hotkeyOk) UnregisterHotKey(hwnd, HOTKEY_ID);
      if (g_focusHotkeyOk) UnregisterHotKey(hwnd, FOCUS_HOTKEY_ID);
      focus_stop_waiting();
      KillTimer(hwnd, FOCUS_PREWARM_TIMER_ID);
      if (g_focusDestroyHook) UnhookWinEvent(g_focusDestroyHook);
      {
        /* Kıvılcım kapanıyor (güncelleme, Çıkış): gizli bekleyen pencere görünmez bir Edge olarak kalmasın. */
        HWND fw = focus_current();
        if (fw && !IsWindowVisible(fw)) PostMessageW(fw, WM_CLOSE, 0, 0);
      }
      PostQuitMessage(0);
      return 0;
  }
  return DefWindowProcW(hwnd, msg, wp, lp);
}

/* Kapanışta (güncelleme, Windows kapanışı) yarım taslak diske yazılır; açılışta geri yüklenir. */
static void draft_path(wchar_t *path) { swprintf(path, MAX_PATH, L"%ls\\draft.txt", g_home); }

static void draft_save(void) {
  wchar_t path[MAX_PATH], *text = NULL;
  draft_path(path);
  if (g_mode == MODE_NOTE) text = GetWindowTextLengthW(g_edit) > 0 ? edit_text() : NULL;
  else if (g_noteDraft) text = _wcsdup(g_noteDraft);
  if (!text) { DeleteFileW(path); return; }
  HANDLE h = CreateFileW(path, GENERIC_WRITE, 0, NULL, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, NULL);
  if (h != INVALID_HANDLE_VALUE) {
    DWORD written = 0;
    WriteFile(h, text, (DWORD)(wcslen(text) * sizeof(wchar_t)), &written, NULL);
    FlushFileBuffers(h);
    CloseHandle(h);
  }
  free(text);
}

static void draft_load(void) {
  wchar_t path[MAX_PATH];
  draft_path(path);
  HANDLE h = CreateFileW(path, GENERIC_READ, 0, NULL, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, NULL);
  if (h == INVALID_HANDLE_VALUE) return;
  DWORD size = GetFileSize(h, NULL), got = 0;
  if (size != INVALID_FILE_SIZE && size > 0 && size <= MAX_TEXT * sizeof(wchar_t)) {
    wchar_t *buf = calloc(size / sizeof(wchar_t) + 1, sizeof(wchar_t));
    if (buf && ReadFile(h, buf, size, &got, NULL) && got == size) SetWindowTextW(g_edit, buf);
    free(buf);
  }
  CloseHandle(h);
  DeleteFileW(path);
}

/* ---------------------------------------------------------------- Komut satırı modları */
/* Aynı veri klasörünün çalışan kopyasını nazikçe kapatır (taslak diske yazılır). 0: kapandı/çalışmıyor. */
static int cli_quit(void) {
  wchar_t hash[9], title[96];
  hash_hex(g_home, hash);
  swprintf(title, 96, L"%ls %ls", INSTANCE_TITLE, hash);
  HWND other = FindWindowW(WINDOW_CLASS, title);
  if (!other) { out(L"not-running"); return 0; }
  DWORD pid = 0;
  GetWindowThreadProcessId(other, &pid);
  HANDLE proc = OpenProcess(SYNCHRONIZE, FALSE, pid);
  PostMessageW(other, WM_CLOSE, 0, 0);
  DWORD r = proc ? WaitForSingleObject(proc, 5000) : WAIT_FAILED;
  if (proc) CloseHandle(proc);
  if (r == WAIT_OBJECT_0) { out(L"stopped"); return 0; }
  out(L"timeout");
  return 1;
}

static int cli_pair(const wchar_t *code) {
  Pairing p;
  if (!parse_pairing(code, &p)) { out(L"invalid"); return 1; }
  PairResult r = verify_pairing(&p);
  if (r == PAIR_REJECTED) { out(L"rejected"); return 3; }
  if (!config_save_pairing(&p)) { out(L"save-failed"); return 1; }
  out(r == PAIR_OK ? L"paired" : L"saved-offline");
  return r == PAIR_OK ? 0 : 2;
}

static int cli_flush(void) {
  int rejected = 0;
  FlushResult r = flush_outbox(&rejected);
  static const wchar_t *names[] = { L"done", L"retry", L"auth", L"unpaired" };
  out(L"%ls pending=%d rejected=%d", names[r], (int)g_pending, rejected);
  return r == FLUSH_DONE && g_pending == 0 ? 0 : 2;
}

static int cli_send(const wchar_t *text) {
  wchar_t *copy = _wcsdup(text);
  if (!copy) return 1;
  trim_inplace(copy);
  BOOL ok = copy[0] && wcslen(copy) <= MAX_TEXT && outbox_enqueue(copy);
  free(copy);
  if (!ok) { out(L"enqueue-failed"); return 1; }
  return cli_flush();
}

/* ---------------------------------------------------------------- Öz-test (saf mantık) */
static int g_fails;
#define CHECK(cond) do { if (!(cond)) { g_fails++; out(L"FAIL line %d: %hs", __LINE__, #cond); } } while (0)

static int selftest(void) {
  {
    /* O9: arka plan yenilemesi listeyi kaydırınca eski dizin değil tür+kimlik çözülür. */
    SpaceItem before[3], after[2];
    memset(before, 0, sizeof before);
    memset(after, 0, sizeof after);
    strcpy(before[0].type, "project"); strcpy(before[0].id, "p1");
    strcpy(before[1].type, "project"); strcpy(before[1].id, "p2");
    strcpy(before[2].type, "course"); strcpy(before[2].id, "ee204");
    after[0] = before[1];
    after[1] = before[2];
    CHECK(space_find(before, 3, "project", "p2") == 1);
    CHECK(space_find(after, 2, before[1].type, before[1].id) == 0);
    CHECK(space_find(after, 2, "project", "p1") == -1);
    CHECK(space_find(after, 2, "project", "ee204") == -1);
    CHECK(space_find(after, 2, "", "") == -1);
  }
  {
    /* Ö11: 64 karakteri aşan Türkçe ders adı boş değil, "…" ile kısaltılmış görünür; kod da öyle. */
    char longName[400] = "";
    for (int i = 0; i < 100; i++) strcat(longName, "\xc5\x9f"); /* ş × 100 */
    wchar_t nm[64], cd[16];
    utf8_to_wide_fit(longName, nm, 64);
    CHECK(wcslen(nm) == 63 && nm[0] == 0x015f && nm[62] == 0x2026);
    utf8_to_wide_fit("EE 204", cd, 16);
    CHECK(wcscmp(cd, L"EE 204") == 0);
    utf8_to_wide_fit("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123", cd, 16);
    CHECK(wcslen(cd) == 15 && cd[14] == 0x2026);
    /* Kesilmiş UTF-8 dizisi (ş'nin yalnızca ilk baytı) atlanır. */
    utf8_to_wide_fit("ab\xc5", cd, 16);
    CHECK(wcscmp(cd, L"ab") == 0);
  }
  const wchar_t *tok = L"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  wchar_t code[512];
  Pairing p;
  swprintf(code, 512, L"  ritim1|https://ritim.example.workers.dev|%ls|ocean|system\r\n", tok);
  CHECK(parse_pairing(code, &p));
  CHECK(wcscmp(p.origin, L"https://ritim.example.workers.dev") == 0);
  CHECK(strlen(p.token) == 64 && p.token[0] == 'a');
  CHECK(wcscmp(p.palette, L"ocean") == 0 && wcscmp(p.theme, L"system") == 0);
  swprintf(code, 512, L"ritim1|http://127.0.0.1:5174|%ls|forest|dark", tok);
  CHECK(parse_pairing(code, &p));
  const wchar_t *bad[] = {
    L"", L"ritim2|https://a.test|%ls|ocean|dark", L"ritim1|http://a.test|%ls|ocean|dark",
    L"ritim1|https://a.test/yol|%ls|ocean|dark", L"ritim1|https://A.test|%ls|ocean|dark",
    L"ritim1|https://a.test|%ls|neon|dark", L"ritim1|https://a.test|%ls|ocean|dim",
    L"ritim1|https://a.test|%ls|ocean", L"ritim1|https://a.test|%ls|ocean|dark|x",
    L"ritim1|https://a.test:|%ls|ocean|dark", L"ritim1|https://a.test:123456|%ls|ocean|dark",
  };
  for (size_t i = 0; i < sizeof bad / sizeof *bad; i++) {
    swprintf(code, 512, bad[i], tok);
    if (parse_pairing(code, &p)) { g_fails++; out(L"FAIL bad pairing accepted: %ls", code); }
  }
  swprintf(code, 512, L"ritim1|https://a.test|%ls|ocean|dark", L"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");
  CHECK(!parse_pairing(code, &p));

  DWORD len = 0;
  char *json = build_note_json(L"id-1", L"a\"b\\c\r\nd\t\x01" L"ü", 1234, NULL, NULL, &len);
  CHECK(json && strcmp(json, "{\"id\":\"id-1\",\"text\":\"a\\\"b\\\\c\\nd\\t\\u0001\xc3\xbc\",\"capturedAt\":1234}") == 0);
  CHECK(json && len == strlen(json));
  free(json);
  json = build_note_json(L"x", L"tek\rsatır", 1, "project", "sp-1", &len);
  CHECK(json && strstr(json, "tek\\nsat") != NULL);
  CHECK(json && strstr(json, "\"space\":{\"type\":\"project\",\"id\":\"sp-1\"}") != NULL);
  free(json);

  SpaceItem sp[4];
  int spCount = parse_spaces_json(
      "{\"spaces\":[{\"type\":\"project\",\"id\":\"sp1\",\"name\":\"Deneme \\u015e\",\"code\":\"D1\",\"color\":\"#2f855a\"},"
      "{\"type\":\"course\",\"id\":\"de\",\"name\":\"Diff Eq\",\"code\":\"EE 204\",\"color\":\"#3b82f6\"},"
      "{\"type\":\"bad\",\"id\":\"x\",\"name\":\"Skip\",\"code\":\"X\",\"color\":\"#000000\"}]}",
      sp, 4);
  CHECK(spCount == 2);
  CHECK(strcmp(sp[0].type, "project") == 0 && strcmp(sp[0].id, "sp1") == 0 && sp[0].color == 0x2f855a);
  CHECK(wcscmp(sp[0].code, L"D1") == 0 && sp[0].name[0] == L'D');
  CHECK(strcmp(sp[1].type, "course") == 0 && strcmp(sp[1].id, "de") == 0 && sp[1].color == 0x3b82f6);

  wchar_t t[32] = L" \t\r\n merhaba \r\n";
  trim_inplace(t);
  CHECK(wcscmp(t, L"merhaba") == 0);
  wchar_t e[8] = L" \r\n\t ";
  trim_inplace(e);
  CHECK(e[0] == 0);

  wchar_t id[37];
  CHECK(make_uuid(id));
  CHECK(wcslen(id) == 36 && id[8] == L'-' && id[13] == L'-' && id[14] == L'4' && id[18] == L'-' && id[23] == L'-');
  CHECK(wcschr(L"89ab", id[19]) != NULL);
  wchar_t id2[37];
  make_uuid(id2);
  CHECK(wcscmp(id, id2) != 0);

  UINT mods = 0, vk = 0;
  wchar_t norm[64];
  CHECK(parse_hotkey(L"Win+Alt+N", &mods, &vk, norm, 64) && mods == (MOD_WIN | MOD_ALT) && vk == 'N');
  CHECK(wcscmp(norm, L"Win+Alt+N") == 0);
  CHECK(parse_hotkey(L"shift + ctrl + f9", &mods, &vk, norm, 64) && mods == (MOD_SHIFT | MOD_CONTROL) && vk == VK_F9);
  CHECK(wcscmp(norm, L"Ctrl+Shift+F9") == 0);
  CHECK(!parse_hotkey(L"Alt", &mods, &vk, norm, 64));
  CHECK(!parse_hotkey(L"N", &mods, &vk, norm, 64));
  CHECK(!parse_hotkey(L"Win+Alt+Ö", &mods, &vk, norm, 64));
  CHECK(!parse_hotkey(L"Win+A+B", &mods, &vk, norm, 64));
  CHECK(!parse_hotkey(L"Win+F25", &mods, &vk, norm, 64));
  CHECK(hotkey_from_vk(MOD_CONTROL | MOD_ALT, VK_SPACE, &mods, &vk, norm, 64) && vk == VK_SPACE);
  CHECK(wcscmp(norm, L"Ctrl+Alt+Space") == 0);
  CHECK(hotkey_from_vk(MOD_WIN | MOD_SHIFT, VK_F12, &mods, &vk, norm, 64) && wcscmp(norm, L"Win+Shift+F12") == 0);
  CHECK(!hotkey_from_vk(0, 'K', &mods, &vk, norm, 64));          /* değiştirici yok */
  CHECK(!hotkey_from_vk(MOD_ALT, VK_TAB, &mods, &vk, norm, 64)); /* desteklenmeyen tuş */
  CHECK(parse_hotkey(QN_DEFAULT_FOCUS_HOTKEY, &mods, &vk, norm, 64) && mods == (MOD_WIN | MOD_ALT) && vk == 'O');

  /* Odak penceresi: başlık eşleşmesi ve Edge argümanları */
  CHECK(focus_title_matches(L"Ritim Odak"));
  CHECK(focus_title_matches(L"Ritim Odak - Microsoft Edge"));
  CHECK(!focus_title_matches(L"Ritim Odaklan"));
  CHECK(!focus_title_matches(L"Ritim · Kişisel takip"));
  CHECK(!focus_title_matches(L""));
  wchar_t fargs[1024];
  CHECK(focus_build_args(L"https://a.test", L"C:\\Users\\x\\AppData\\Local", fargs, 1024));
  CHECK(wcscmp(fargs, L"--app=https://a.test/odak --user-data-dir=\"C:\\Users\\x\\AppData\\Local"
                      L"\\Ritim\\web-profile\" --no-first-run") == 0);
  CHECK(!focus_build_args(L"https://a.test", L"C:\\a\"b", fargs, 1024));
  CHECK(!focus_build_args(L"", L"C:\\a", fargs, 1024));
  CHECK(!focus_build_args(L"https://a.test", L"C:\\a", fargs, 40));
  wchar_t boot[300];
  CHECK(focus_boot_title(L"https://ritim.example.workers.dev", boot, 300) && wcscmp(boot, L"ritim.example.workers.dev_/odak") == 0);
  CHECK(!focus_boot_title(L"http://a.test", boot, 300));
  CHECK(!focus_boot_title(L"https://", boot, 300));

  CHECK(find_palette(L"youtube") && find_palette(L"forest") && find_palette(L"night") && !find_palette(L"neon"));
  CHECK(RITIM_PALETTE_COUNT == 7);

  char back[65];
  wchar_t hex[8192];
  CHECK(token_protect("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef", hex, 8192));
  CHECK(token_unprotect(hex, back) && strcmp(back, "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef") == 0);
  CHECK(wcsstr(hex, L"0123456789abcdef") == NULL);
  CHECK(!token_unprotect(L"zz", back));

  wchar_t *p1 = normalize_paste_crlf(L"a\nb\nc");
  CHECK(p1 && wcscmp(p1, L"a\r\nb\r\nc") == 0);
  free(p1);
  wchar_t *p2 = normalize_paste_crlf(L"a\r\nb\nc\rd");
  CHECK(p2 && wcscmp(p2, L"a\r\nb\r\nc\r\nd") == 0);
  free(p2);
  wchar_t *p3 = normalize_paste_crlf(L"plain");
  CHECK(p3 && wcscmp(p3, L"plain") == 0);
  free(p3);
  wchar_t *p4 = normalize_paste_crlf(L"");
  CHECK(p4 && p4[0] == 0);
  free(p4);

  out(g_fails ? L"selftest: %d hata" : L"selftest: tamam", g_fails);
  return g_fails ? 1 : 0;
}

/* ---------------------------------------------------------------- Giriş noktası */
int WINAPI wWinMain(HINSTANCE inst, HINSTANCE prev, PWSTR cmdLine, int show) {
  (void)prev; (void)cmdLine; (void)show;
  g_inst = inst;
  InitializeCriticalSection(&g_cfgLock);
  int argc = 0;
  wchar_t **argv = CommandLineToArgvW(GetCommandLineW(), &argc);
  BOOL background = FALSE;
  for (int i = 1; argv && i < argc; i++) {
    if (wcscmp(argv[i], L"--selftest") == 0) return selftest();
    if (wcscmp(argv[i], L"--version") == 0) { out(L"%ls", QN_VERSION_W); return 0; }
    if (wcscmp(argv[i], L"--background") == 0) background = TRUE;
  }
  if (!init_paths()) { out(L"veri klasörü oluşturulamadı"); return 1; }
  config_load();
  spaces_load_cache();
  for (int i = 1; argv && i < argc; i++) {
    if (wcscmp(argv[i], L"--pair") == 0 && i + 1 < argc) return cli_pair(argv[i + 1]);
    if (wcscmp(argv[i], L"--send") == 0 && i + 1 < argc) { outbox_recover(); return cli_send(argv[i + 1]); }
    if (wcscmp(argv[i], L"--flush") == 0) { outbox_recover(); return cli_flush(); }
    if (wcscmp(argv[i], L"--quit") == 0) return cli_quit();
  }

  /* Tek kopya: aynı veri klasörü için ikinci başlatma var olan pencereyi açar. */
  wchar_t hash[9], mutexName[64], title[96];
  hash_hex(g_home, hash);
  swprintf(mutexName, 64, L"Local\\RitimQuickNote-%ls", hash);
  swprintf(title, 96, L"%ls %ls", INSTANCE_TITLE, hash);
  HANDLE mutex = CreateMutexW(NULL, TRUE, mutexName);
  if (GetLastError() == ERROR_ALREADY_EXISTS) {
    HWND other = FindWindowW(WINDOW_CLASS, title);
    if (other && !background) {
      DWORD pid = 0;
      GetWindowThreadProcessId(other, &pid);
      AllowSetForegroundWindow(pid);
      PostMessageW(other, WM_APP_SHOW, 0, 0);
    }
    return 0;
  }

  HMODULE user32 = GetModuleHandleW(L"user32.dll");
  typedef BOOL(WINAPI * SetCtx)(DPI_AWARENESS_CONTEXT);
  SetCtx setCtx = (SetCtx)(void *)GetProcAddress(user32, "SetProcessDpiAwarenessContext");
  if (setCtx) setCtx(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);

  pick_font_face();
  g_taskbarCreated = RegisterWindowMessageW(L"TaskbarCreated");
  WNDCLASSEXW wc;
  memset(&wc, 0, sizeof wc);
  wc.cbSize = sizeof wc;
  wc.style = CS_DROPSHADOW;
  wc.lpfnWndProc = wnd_proc;
  wc.hInstance = inst;
  wc.hCursor = LoadCursorW(NULL, IDC_ARROW);
  wc.lpszClassName = WINDOW_CLASS;
  RegisterClassExW(&wc);
  g_wnd = CreateWindowExW(WS_EX_TOOLWINDOW | WS_EX_TOPMOST, WINDOW_CLASS, title, WS_POPUP | WS_CLIPCHILDREN, 0, 0,
                          560, 220, NULL, NULL, inst, NULL);
  if (!g_wnd) return 1;
  WNDCLASSEXW pwc;
  memset(&pwc, 0, sizeof pwc);
  pwc.cbSize = sizeof pwc;
  pwc.style = CS_DROPSHADOW;
  pwc.lpfnWndProc = popover_proc;
  pwc.hInstance = inst;
  pwc.hCursor = LoadCursorW(NULL, IDC_ARROW);
  pwc.lpszClassName = POPOVER_CLASS;
  RegisterClassExW(&pwc);
  g_popWnd = CreateWindowExW(WS_EX_TOOLWINDOW | WS_EX_TOPMOST, POPOVER_CLASS, L"", WS_POPUP | WS_CLIPCHILDREN, 0, 0,
                             276, 120, g_wnd, NULL, inst, NULL);
  int corner = QN_DWMWCP_ROUND;
  DwmSetWindowAttribute(g_wnd, QN_DWMWA_CORNER, &corner, sizeof corner);
  if (g_popWnd) DwmSetWindowAttribute(g_popWnd, QN_DWMWA_CORNER, &corner, sizeof corner);
  g_dpi = GetDpiForWindow(g_wnd);
  create_fonts();
  apply_colors();

  draft_load();
  g_wake = CreateEventW(NULL, FALSE, FALSE, NULL);
  outbox_recover();
  g_pending = outbox_count();
  tray_add();
  g_hotkeyOk = RegisterHotKey(g_wnd, HOTKEY_ID, g_cfg.hotMods | MOD_NOREPEAT, g_cfg.hotVk);
  wchar_t msgText[400];
  if (!g_hotkeyOk) {
    swprintf(msgText, 400, T_BALLOON_HOTKEY, g_cfg.hotkey);
    tray_balloon(msgText);
  }
  g_focusHotkeyOk = RegisterHotKey(g_wnd, FOCUS_HOTKEY_ID, g_cfg.focusMods | MOD_NOREPEAT, g_cfg.focusVk);
  if (!g_focusHotkeyOk && g_hotkeyOk) {
    swprintf(msgText, 400, T_BALLOON_FOCUS_HOTKEY, g_cfg.focusHotkey);
    tray_balloon(msgText);
  }
  /* Program taşındıysa (kayıttaki exe artık yoksa) Windows açılış kaydı bu yola güncellenir.
     Kayıttaki exe duruyorsa dokunulmaz: depodaki bir derlemeyi denemek kurulu kopyanın kaydını ele geçirmez. */
  wchar_t stored[MAX_PATH];
  if (autostart_stored(stored, MAX_PATH) && GetFileAttributesW(stored) == INVALID_FILE_ATTRIBUTES) autostart_set(TRUE);
  HANDLE sender = CreateThread(NULL, 0, sender_main, NULL, 0, NULL);
  if (sender) CloseHandle(sender);

  if (!is_paired()) popup_show(MODE_PAIR);
  else if (!background && g_hotkeyOk && g_focusHotkeyOk) {
    swprintf(msgText, 400, T_BALLOON_READY, g_cfg.hotkey, g_cfg.focusHotkey);
    tray_balloon(msgText);
  }
  if (background) SetProcessWorkingSetSize(GetCurrentProcess(), (SIZE_T)-1, (SIZE_T)-1);
  if (g_cfg.focusPrewarm)
    SetTimer(g_wnd, FOCUS_PREWARM_TIMER_ID, background ? FOCUS_PREWARM_LOGIN_MS : FOCUS_PREWARM_DELAY_MS, NULL);

  MSG msg;
  while (GetMessageW(&msg, NULL, 0, 0) > 0) {
    TranslateMessage(&msg);
    DispatchMessageW(&msg);
  }
  if (mutex) CloseHandle(mutex);
  LocalFree(argv);
  return 0;
}
