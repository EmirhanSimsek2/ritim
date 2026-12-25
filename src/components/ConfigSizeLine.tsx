import { useMemo } from 'react';
import { CONFIG_MAX_BYTES, CONFIG_WARN_RATIO, jsonBytes } from '../lib/limits';
import type { TrackerState } from '../lib/model';
import { useT } from '../i18n/index.ts';

/** Settings, courses, projects and syllabi are saved as one record with a size limit: show it before it is reached. */
export default function ConfigSizeLine({ state }: { state: TrackerState }) {
  const t = useT();
  const bytes = useMemo(() => {
    const { entries: _entries, days: _days, habitDays: _habitDays, ...config } = state;
    return jsonBytes(config);
  }, [state]);
  const warn = bytes >= CONFIG_MAX_BYTES * CONFIG_WARN_RATIO;
  const params = { used: Math.ceil(bytes / 1000), max: CONFIG_MAX_BYTES / 1000 };
  return (
    <p className="helper config-size" data-warn={warn ? '1' : undefined} role={warn ? 'status' : undefined}>
      {t(warn ? 'settings.sizeWarn' : 'settings.sizeOk', params)}
    </p>
  );
}
