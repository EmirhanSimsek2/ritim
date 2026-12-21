import { useEffect, useRef, useState } from 'react';
import { Trash2, X } from 'lucide-react';
import type { Day } from '../lib/model';
import { useT } from '../i18n/index.ts';
import { Field } from './FormFields';

const RECENT_CHIP_LIMIT = 6;

export default function ReadingForm({
  day,
  books = [],
  lastBook = '',
  saving,
  submit,
  clearReading,
}: {
  day: Day;
  books?: readonly string[];
  lastBook?: string;
  saving: boolean;
  submit: (form: HTMLFormElement) => void;
  clearReading: (form: HTMLFormElement) => void;
}) {
  const t = useT();
  const [book, setBook] = useState(() => day.book || (day.pages === null ? lastBook : ''));
  const wasRecorded = useRef(day.pages !== null || !!day.book);

  useEffect(() => {
    const isRecorded = day.pages !== null || !!day.book;
    if (wasRecorded.current && !isRecorded) {
      setBook('');
    }
    wasRecorded.current = isRecorded;
  }, [day.pages, day.book]);

  const chipBooks = books.slice(0, RECENT_CHIP_LIMIT);
  const hasMoreBooks = books.length > RECENT_CHIP_LIMIT;
  const normalizedCurrent = book.trim().toLocaleLowerCase('tr');

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit(e.currentTarget);
      }}
    >
      <div className="form-grid">
        <Field label={t('readingForm.book')}>
          <div className="reading-book-input-wrap">
            <input
              name="book"
              list={books.length ? 'reading-books-list' : undefined}
              value={book}
              maxLength={300}
              placeholder={t('readingForm.bookPlaceholder')}
              onChange={(e) => setBook(e.target.value)}
            />
            {book && (
              <button
                type="button"
                className="icon-button reading-book-clear"
                aria-label={t('readingForm.clearBook')}
                title={t('readingForm.clearBook')}
                disabled={saving}
                onClick={() => setBook('')}
              >
                <X size={15} />
              </button>
            )}
          </div>
          {books.length > 0 && (
            <datalist id="reading-books-list">
              {books.map((title) => (
                <option key={title} value={title} />
              ))}
            </datalist>
          )}
        </Field>
        <Field label={t('readingForm.pages')}>
          <input
            name="pages"
            type="number"
            min="0"
            max="10000"
            step="1"
            defaultValue={day.pages ?? ''}
            placeholder={t('readingForm.pagesPlaceholder')}
          />
        </Field>
      </div>
      {books.length > 0 && (
        <div className="reading-book-suggestions">
          <span className="reading-book-suggestions-label">
            {t('readingForm.recentBooks')}
          </span>
          <div className="reading-book-chips" role="group" aria-label={t('readingForm.recentBooks')}>
            {chipBooks.map((title) => {
              const selected = normalizedCurrent === title.toLocaleLowerCase('tr');
              return (
                <button
                  key={title}
                  type="button"
                  className="reading-book-chip"
                  aria-pressed={selected}
                  disabled={saving}
                  onClick={() => setBook(title)}
                >
                  {title}
                </button>
              );
            })}
          </div>
          {hasMoreBooks && (
            <select
              className="reading-book-select"
              aria-label={t('readingForm.allBooks')}
              value=""
              disabled={saving}
              onChange={(e) => {
                if (e.target.value) setBook(e.target.value);
              }}
            >
              <option value="">{t('readingForm.allBooks')}</option>
              {books.slice(RECENT_CHIP_LIMIT).map((title) => (
                <option key={title} value={title}>
                  {title}
                </option>
              ))}
            </select>
          )}
        </div>
      )}
      <button
        type="button"
        className="text-button danger reading-delete"
        disabled={saving || !(day.pages !== null || day.book)}
        onClick={(e) => clearReading(e.currentTarget.form!)}
      >
        <Trash2 size={15} />
        {t('readingForm.delete')}
      </button>
      <p className="helper">{t('readingForm.deleteHelp')}</p>
      <button className="button primary full" disabled={saving}>
        {t('readingForm.save')}
      </button>
    </form>
  );
}
