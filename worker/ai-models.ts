// Workers AI metin modeli tek yerde: Cloudflare eski modelleri kaldırdığında (ör. llama-3.1-8b,
// 2026-05-30) mail önerileri ve sesli not özeti birlikte güncellenir. Nöron payları: `usage-budget.ts`.
export const TEXT_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';

/**
 * Workers AI metin yanıtını düz metne çevirir. Yeni modeller JSON gibi görünen çıktıyı
 * `response` alanında hazır nesne olarak, bazıları OpenAI biçiminde `choices[0].message.content`
 * olarak döndürür; hepsi tek bir dizeye indirgenir.
 */
export function aiResponseText(out: unknown): string {
  if (!out || typeof out !== 'object') return typeof out === 'string' ? out : '';
  const record = out as {
    response?: unknown;
    choices?: Array<{ message?: { content?: unknown } }>;
  };
  const response = record.response;
  if (typeof response === 'string') return response;
  if (response && typeof response === 'object') return JSON.stringify(response);
  const content = record.choices?.[0]?.message?.content;
  return typeof content === 'string' ? content : '';
}
