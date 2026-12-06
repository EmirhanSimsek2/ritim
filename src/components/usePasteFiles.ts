import { useEffect, useRef, type RefObject } from 'react';
import { registerPasteTarget, type FileAccept } from '../lib/clipboard-files';

/** Ctrl+V ile panodaki dosyaları `scopeRef` kökündeki bileşene verir; `enabled` false iken dinlemez. */
export function usePasteFiles({
  enabled,
  accept,
  scopeRef,
  onFiles,
}: {
  enabled: boolean;
  accept: FileAccept;
  scopeRef: RefObject<Element | null>;
  onFiles: (files: File[]) => void;
}) {
  const handlerRef = useRef(onFiles);
  handlerRef.current = onFiles;
  useEffect(() => {
    if (!enabled) return;
    return registerPasteTarget({
      accept,
      scope: () => scopeRef.current,
      onFiles: (files) => handlerRef.current(files),
    });
  }, [enabled, accept, scopeRef]);
}
