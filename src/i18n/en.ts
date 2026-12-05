import type tr from './tr.ts';

// `satisfies`: tr.ts'te olup burada olmayan (veya fazladan) anahtar derleme hatası verir.
const en = {
  'language.title': 'Language',
  'language.help': 'Choose the interface language. The choice is stored on this device.',
  'language.label': 'Interface language',
  'language.current': 'Selected language: {name}',
} as const satisfies Record<keyof typeof tr, string>;

export default en;
