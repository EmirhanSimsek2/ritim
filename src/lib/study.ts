import type { MessageKey } from '../i18n/index.ts';

export const METHODS = [
  'Soru çözümü',
  'Aktif hatırlama',
  'Konu çalışması',
  'Kodlama / uygulama',
  'Video / ders izleme',
  'Tekrar',
  'Yazı / sunum hazırlama',
];

// Kayıtlı değer Türkçe METHODS dizgisi kalır; görünen etiket bu anahtarlarla çevrilir.
export const METHOD_KEYS: Record<string, MessageKey> = {
  'Soru çözümü': 'method.problems',
  'Aktif hatırlama': 'method.recall',
  'Konu çalışması': 'method.topic',
  'Kodlama / uygulama': 'method.coding',
  'Video / ders izleme': 'method.video',
  Tekrar: 'method.review',
  'Yazı / sunum hazırlama': 'method.writing',
};

export const LEARNING_KEYS: Record<string, MessageKey> = {
  independent: 'learning.independent',
  partial: 'learning.partial',
  stuck: 'learning.stuck',
};

export const LEARNING: Record<string, string> = {
  independent: 'Yardımsız uygulayabildim',
  partial: 'Kısmen öğrendim',
  stuck: 'Hâlâ takılıyorum',
};
