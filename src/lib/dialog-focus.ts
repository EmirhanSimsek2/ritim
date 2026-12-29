/** The one dialog of Tracker (forms and the names list); tab dialogs have no id. */
export const TRACKER_MODAL_ID = 'tracker-modal';

const FIELDS =
  'input:not([disabled]):not([type="hidden"]):not([type="file"]),select:not([disabled]),textarea:not([disabled])';
const FOCUSABLE =
  'button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),summary';

function visible(root: HTMLElement, selector: string): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(selector)).filter((el) => el.getClientRects().length > 0);
}

function finePointer(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(pointer: fine)').matches;
}

/**
 * Initial focus of a dialog. With a mouse the first form field gets it, so typing can start at once. On touch
 * screens the first control (Close) keeps it: focusing a field would open the keyboard over the form. A field marked
 * `data-focus-first` is the one the user asked for, so it always wins.
 */
export function focusDialogStart(dialog: HTMLElement | null) {
  if (!dialog) return;
  const field = finePointer() ? visible(dialog, FIELDS)[0] : undefined;
  const wanted = visible(dialog, '[data-focus-first]')[0];
  (wanted ?? field ?? visible(dialog, FOCUSABLE)[0])?.focus();
}
