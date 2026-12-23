import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { TRACKER_MODAL_ID } from '../lib/dialog-focus';
import { formSnapshot } from '../lib/form-snapshot';

export type DiscardGuard = {
  /** The dialog shows the "unsaved changes" question. */
  asking: boolean;
  /** Closes an unchanged dialog; asks first when a field was changed. Returns true when it closed. */
  requestClose: () => boolean;
  /** Escape: closes the question first, then the dialog. */
  escape: () => void;
  keep: () => void;
  discard: () => void;
  /** Takes the current values as the new starting point (e.g. after a delete that keeps the dialog open). */
  rebase: () => void;
};

/** Stops a changed form from being closed by mistake. Works for every form in TrackerModal. */
export function useDiscardGuard(open: object | null, close: () => void, busy: RefObject<boolean>): DiscardGuard {
  const [asking, setAsking] = useState(false);
  const [version, setVersion] = useState(0);
  const start = useRef('');
  const askingRef = useRef(asking);
  askingRef.current = asking;
  useEffect(() => {
    setAsking(false);
    start.current = open ? formSnapshot(document.getElementById(TRACKER_MODAL_ID)) : '';
  }, [open, version]);
  const requestClose = useCallback(() => {
    if (busy.current) return false;
    if (formSnapshot(document.getElementById(TRACKER_MODAL_ID)) !== start.current) {
      setAsking(true);
      return false;
    }
    close();
    return true;
  }, [close, busy]);
  const keep = useCallback(() => setAsking(false), []);
  const escape = useCallback(() => {
    if (askingRef.current) keep();
    else requestClose();
  }, [keep, requestClose]);
  const rebase = useCallback(() => setVersion((n) => n + 1), []);
  return { asking, requestClose, escape, keep, discard: close, rebase };
}
