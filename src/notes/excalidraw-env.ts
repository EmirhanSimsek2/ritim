import { EXCALIDRAW_ASSET_PATH } from './drawing.ts';

declare global {
  interface Window {
    EXCALIDRAW_ASSET_PATH?: string | string[];
  }
}

// §5.1: Font/asset'ler CDN'den değil kendi alan adımızdan sunulur. Bu modül
// `@excalidraw/excalidraw`'dan ÖNCE içe aktarılmalıdır (ES import sırası).
if (typeof window !== 'undefined') window.EXCALIDRAW_ASSET_PATH = EXCALIDRAW_ASSET_PATH;
