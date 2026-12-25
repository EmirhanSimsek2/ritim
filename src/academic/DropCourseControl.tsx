import { useState } from 'react';
import { useT } from '../i18n/index.ts';

type Props = {
  code: string;
  dropped: boolean;
  disabled: boolean;
  onDrop: () => Promise<boolean>;
  onUndo: () => Promise<boolean>;
};

/** "I dropped this course" for a course in progress; asks once because it records an F. */
export default function DropCourseControl({ code, dropped, disabled, onDrop, onUndo }: Props) {
  const t = useT();
  const [asking, setAsking] = useState(false);
  if (dropped)
    return (
      <span className="academic-drop">
        <button type="button" className="text-button" disabled={disabled} aria-label={t('acad.dropUndoAria', { code })} onClick={() => void onUndo()}>
          {t('acad.dropUndo')}
        </button>
      </span>
    );
  if (!asking)
    return (
      <span className="academic-drop">
        <button type="button" className="text-button" disabled={disabled} aria-label={t('acad.dropAria', { code })} onClick={() => setAsking(true)}>
          {t('acad.drop')}
        </button>
      </span>
    );
  return (
    <span className="academic-drop" role="group" aria-label={t('acad.dropAria', { code })}>
      <small>{t('acad.dropConfirm')}</small>
      <button
        type="button"
        className="button primary"
        autoFocus
        disabled={disabled}
        onClick={async () => {
          if (await onDrop()) setAsking(false);
        }}
      >
        {t('acad.dropYes')}
      </button>
      <button type="button" className="button secondary" disabled={disabled} onClick={() => setAsking(false)}>
        {t('acad.dropCancel')}
      </button>
    </span>
  );
}
