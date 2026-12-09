import { fetchJson } from './api.ts';

// 'pending' = geri al (v3.1 Paket 4).
export type MailResolveStatus = 'accepted' | 'dismissed' | 'pending';
export type MailResolveResult = { ok: true } | { ok: false; error: string };

/**
 * POST /api/mail-suggestions/:id/resolve — hiçbir zaman hata fırlatmaz.
 * `fetchJson` ağ/zaman aşımı hatasında fırlattığı için çağıran tıklama işleyicisinde yakalanmamış
 * promise hatası ve sessiz başarısızlık oluşmasın diye sonuç her zaman nesne olarak döner.
 */
export async function resolveMailSuggestionRemote(
  id: string,
  status: MailResolveStatus,
  fallback: string,
): Promise<MailResolveResult> {
  try {
    const { response, data } = await fetchJson<{ ok?: boolean }>(
      `/api/mail-suggestions/${encodeURIComponent(id)}/resolve`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      },
      fallback,
    );
    if (!response.ok) return { ok: false, error: data.error || fallback };
    return { ok: true };
  } catch (cause) {
    return { ok: false, error: cause instanceof Error && cause.message ? cause.message : fallback };
  }
}
