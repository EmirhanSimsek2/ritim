// highlight.js dil modülleri için tür yok; `exports` eşlemesi import koşulunda ESM'e (es/languages) çözer (§4.4).
declare module 'highlight.js/lib/languages/matlab' {
  import type { LanguageFn } from 'highlight.js';
  const matlab: LanguageFn;
  export default matlab;
}
