import { useEffect, useRef } from 'react';
import { useT } from '../i18n/index.ts';
import '../discard-question.css';

/** Question inside a dialog before unsaved input is lost. "Back to editing" has the focus, so Enter is safe. */
export default function DiscardQuestion({
  text,
  onKeep,
  onDiscard,
}: {
  text: string;
  onKeep: () => void;
  onDiscard: () => void;
}) {
  const t = useT();
  const keepRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    keepRef.current?.focus();
    return () => {
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  return (
    <div className="discard-question" role="alertdialog" aria-labelledby="discard-question-text">
      <p id="discard-question-text">{text}</p>
      <div>
        <button ref={keepRef} type="button" className="button primary" onClick={onKeep}>
          {t('trk.discardKeep')}
        </button>
        <button type="button" className="button secondary" onClick={onDiscard}>
          {t('trk.discardClose')}
        </button>
      </div>
    </div>
  );
}
