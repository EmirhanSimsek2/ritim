import { useT, type MessageKey } from '../i18n/index.ts';
import {
  MAX_OFFSETS_PER_GROUP,
  REMINDER_GROUPS,
  REMINDER_OFFSETS,
  type EventReminderPrefs,
  type ReminderGroup,
  type ReminderOffset,
} from '../lib/event-reminders.ts';
import { Field } from './FormFields';
import '../event-reminders.css';

type Props = {
  prefs: EventReminderPrefs;
  onChange: (next: EventReminderPrefs) => void;
  disabled: boolean;
};

const GROUP_LABEL: Record<ReminderGroup, MessageKey> = {
  exam: 'push.remindGroupExam',
  assignment: 'push.remindGroupAssignment',
  lecture: 'push.remindGroupLecture',
};

const OFFSET_LABEL: Record<ReminderOffset, MessageKey> = {
  '15m': 'push.remindOffset15m',
  '30m': 'push.remindOffset30m',
  '1h': 'push.remindOffset1h',
  '2h': 'push.remindOffset2h',
  '3h': 'push.remindOffset3h',
  '1d': 'push.remindOffset1d',
  eve: 'push.remindOffsetEve',
};

/** Timed per-event reminders: master switch, evening hour and per-group offsets (part of the push settings card). */
export default function EventRemindersSection({ prefs, onChange, disabled }: Props) {
  const t = useT();
  const setGroup = (group: ReminderGroup, patch: Partial<EventReminderPrefs[ReminderGroup]>) =>
    onChange({ ...prefs, [group]: { ...prefs[group], ...patch } });
  const toggleOffset = (group: ReminderGroup, offset: ReminderOffset) => {
    const current = prefs[group].offsets;
    const offsets = current.includes(offset)
      ? current.filter((o) => o !== offset)
      : REMINDER_OFFSETS.filter((o) => o === offset || current.includes(o));
    setGroup(group, { offsets });
  };

  return (
    <div className="reminder-settings" data-testid="reminder-settings">
      <h3>{t('push.remindTitle')}</h3>
      <p className="helper">{t('push.remindHint')}</p>
      <label className="settings-toggle">
        <input
          type="checkbox"
          checked={prefs.enabled}
          disabled={disabled}
          data-testid="push-remind-toggle"
          onChange={(e) => onChange({ ...prefs, enabled: e.target.checked })}
        />
        <span>{t('push.remindToggle')}</span>
      </label>
      <div className="form-grid" style={{ marginTop: '10px' }}>
        <Field label={t('push.remindEveningLabel')}>
          <input
            type="number"
            min={12}
            max={23}
            value={prefs.eveningHour}
            disabled={disabled || !prefs.enabled}
            onChange={(e) =>
              onChange({ ...prefs, eveningHour: Math.max(12, Math.min(23, Number(e.target.value) || 20)) })
            }
          />
        </Field>
      </div>
      {REMINDER_GROUPS.map((group) => {
        const groupPrefs = prefs[group];
        const groupDisabled = disabled || !prefs.enabled || !groupPrefs.enabled;
        const full = groupPrefs.offsets.length >= MAX_OFFSETS_PER_GROUP;
        return (
          <div className="reminder-group" key={group} data-testid={`reminder-group-${group}`}>
            <label className="settings-toggle">
              <input
                type="checkbox"
                checked={groupPrefs.enabled}
                disabled={disabled || !prefs.enabled}
                onChange={(e) => setGroup(group, { enabled: e.target.checked })}
              />
              <span>{t(GROUP_LABEL[group])}</span>
            </label>
            <div className="reminder-chips" role="group" aria-label={t('push.remindOffsetsLabel', { group: t(GROUP_LABEL[group]) })}>
              {REMINDER_OFFSETS.map((offset) => {
                const on = groupPrefs.offsets.includes(offset);
                return (
                  <button
                    key={offset}
                    type="button"
                    className="reminder-chip"
                    aria-pressed={on}
                    disabled={groupDisabled || (!on && full)}
                    onClick={() => toggleOffset(group, offset)}
                  >
                    {t(OFFSET_LABEL[offset])}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
      <p className="helper">{t('push.remindNoTimeHint', { max: MAX_OFFSETS_PER_GROUP })}</p>
    </div>
  );
}
