import { Languages } from 'lucide-react';
import { LOCALES, LOCALE_NAMES, isLocale, useLocale, useT } from '../i18n/index.ts';

export default function LanguageControl() {
  const { locale, setLocale } = useLocale();
  const t = useT();
  return (
    <label className="theme-control language-control">
      <span className="sr-only">{t('language.label')}</span>
      <Languages size={15} />
      <select
        aria-label={t('language.label')}
        value={locale}
        onChange={(event) => isLocale(event.target.value) && setLocale(event.target.value)}
      >
        {LOCALES.map((id) => (
          <option value={id} key={id}>{LOCALE_NAMES[id]}</option>
        ))}
      </select>
    </label>
  );
}
