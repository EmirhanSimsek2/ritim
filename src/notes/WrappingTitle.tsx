import type { KeyboardEvent, Ref } from 'react';
import '../wrapping-title.css';

export type TitleField = HTMLInputElement | HTMLTextAreaElement;

type Props = {
  /** Phones keep the one-line input. */
  wrap: boolean;
  value: string;
  label: string;
  className: string;
  maxLength: number;
  disabled?: boolean;
  placeholder?: string;
  testId?: string;
  fieldRef?: Ref<TitleField>;
  onChange: (value: string) => void;
  onBlur?: () => void;
  onEnter: (field: TitleField) => void;
};

/** Editable one-paragraph title. With `wrap` a long title grows over several lines instead of being cut. */
export default function WrappingTitle({
  wrap,
  value,
  label,
  className,
  maxLength,
  disabled,
  placeholder,
  testId,
  fieldRef,
  onChange,
  onBlur,
  onEnter,
}: Props) {
  const shared = {
    className,
    'data-testid': testId,
    'aria-label': label,
    placeholder,
    maxLength,
    value,
    disabled,
    onBlur,
    onKeyDown: (event: KeyboardEvent<TitleField>) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      onEnter(event.currentTarget);
    },
  };
  if (!wrap) {
    return (
      <input
        {...shared}
        ref={fieldRef as Ref<HTMLInputElement>}
        type="text"
        onChange={(event) => onChange(event.target.value)}
      />
    );
  }
  return (
    // The hidden copy in ::after sets the height; the textarea fills the same grid cell.
    <span className="title-grow" data-value={value || placeholder}>
      <textarea
        {...shared}
        ref={fieldRef as Ref<HTMLTextAreaElement>}
        rows={1}
        // Pasted line breaks would look like a second paragraph.
        onChange={(event) => onChange(event.target.value.replace(/[\r\n]+/g, ' '))}
      />
    </span>
  );
}
