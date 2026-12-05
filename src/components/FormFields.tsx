import type { ReactNode } from 'react';
import { useT } from '../i18n/index.ts';

export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

export function Score({
  name,
  label,
  value,
}: {
  name: string;
  label: string;
  value: number | null;
}) {
  const t = useT();
  return (
    <Field label={label}>
      <select name={name} defaultValue={value ?? ''}>
        <option value="">{t('score.unset')}</option>
        {([1, 2, 3, 4, 5] as const).map((n) => (
          <option key={n} value={n}>
            {n} · {t(`score.${n}`)}
          </option>
        ))}
      </select>
    </Field>
  );
}
