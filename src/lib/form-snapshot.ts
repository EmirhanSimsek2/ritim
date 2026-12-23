/**
 * Values of every field under `root`; two equal snapshots mean nothing was changed. Reads the fields instead of
 * `FormData`, which skips unnamed fields and drops all of them while a fieldset is disabled during a save.
 */
export function formSnapshot(root: HTMLElement | null): string {
  if (!root) return '';
  const fields = root.querySelectorAll('input,select,textarea') as NodeListOf<HTMLInputElement>;
  return JSON.stringify(
    Array.from(fields, (field) => [
      field.name,
      field.type === 'checkbox' || field.type === 'radio' ? field.checked : field.value,
    ]),
  );
}
