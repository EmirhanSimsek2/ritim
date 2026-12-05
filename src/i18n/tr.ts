// Türkçe kaynak sözlük. Yeni anahtarlar önce buraya eklenir; en.ts aynı anahtar kümesini
// zorunlu kılar (eksik anahtar derleme hatasıdır). Parametreler {ad} biçimindedir.
const tr = {
  'language.title': 'Dil',
  'language.help': 'Arayüz dilini seç. Tercih bu cihazda saklanır.',
  'language.label': 'Arayüz dili',
  'language.current': 'Seçili dil: {name}',
} as const;

export default tr;
