import type { ComponentType } from 'react';
import { MAIN_TAB_CHOICES, MAX_MAIN_TABS, normalizeMainTabs } from '../lib/nav-prefs';
import { useT } from '../i18n/index.ts';

type Choice = { id: string; label: string; icon: ComponentType<{ size?: number }> };

/** Which tabs stay in the main menu; "Today" is fixed and the rest open from "More". */
export default function MainTabsControl({
  tabs,
  choices,
  onChange,
}: {
  tabs: readonly string[];
  choices: readonly Choice[];
  onChange: (tabs: string[]) => void;
}) {
  const t = useT();
  const full = tabs.length >= MAX_MAIN_TABS;
  return (
    <fieldset className="main-tabs-control" data-testid="main-tabs-control">
      <legend>{t('settings.mainTabs')}</legend>
      <p className="helper">{t('settings.mainTabsHelp')}</p>
      <div className="main-tabs-options">
        {choices
          .filter((item) => MAIN_TAB_CHOICES.includes(item.id))
          .map((item) => {
            const checked = tabs.includes(item.id);
            return (
              <label key={item.id} className="main-tabs-option">
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={!checked && full}
                  onChange={() =>
                    onChange(normalizeMainTabs(checked ? tabs.filter((id) => id !== item.id) : [...tabs, item.id]))
                  }
                />
                <item.icon size={16} />
                <span>{item.label}</span>
              </label>
            );
          })}
      </div>
    </fieldset>
  );
}
