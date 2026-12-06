import { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, ClipboardPaste, FileText, ImagePlus, Link2, ListPlus, Sparkles, X } from 'lucide-react';
import { useDialogTrap } from '../components/useDialogTrap';
import { usePasteFiles } from '../components/usePasteFiles';
import { acceptImages, acceptImagesAndPdf, readClipboardFiles } from '../lib/clipboard-files';
import { MAX_QUANTITY, type InventoryItem } from '../lib/inventory';
import { loadTranscribeConfig, type TranscribeConfig } from '../lib/transcribe';
import { useT, LocalText } from '../i18n/index.ts';
import { categoryLabel } from './logic';
import { parseShoppingList, planBulkAdd, type BulkRow } from './bulk';
// Yalnızca tür: inventory-ai tembel yüklenir, ilk paket şişmez.
import type { AiInput } from '../lib/inventory-ai';

type Props = {
  items: readonly InventoryItem[];
  categories: readonly string[];
  busy: boolean;
  error: string;
  // Test/önizleme için: verilmezse bu cihazdaki AI anahtarı okunur.
  aiConfig?: TranscribeConfig | null;
  initialText?: string;
  initialTab?: Tab;
  onSubmit: (rows: BulkRow[]) => void;
  onClose: () => void;
};

type Tab = 'list' | 'photo' | 'link';
// uid satırın React anahtarıdır: addan türeyen anahtar her harfte değişip satırı yeniden kurar ve odak kaybolurdu.
type EditableRow = BulkRow & { include: boolean; uid: number };
let rowSeq = 0;
const toEditable = (rows: BulkRow[]): EditableRow[] => rows.map((row) => ({ ...row, include: true, uid: ++rowSeq }));
type Staged = { id: string; file: File; url: string | null };

// inventory-ai tembel yüklendiği için sınırlar burada da tutulur (MAX_FILES_GEMINI / MAX_FILES_GROQ ile aynı).
const MAX_STAGED_GEMINI = 10;
const MAX_STAGED_GROQ = 5;
let stagedSeq = 0;

export default function InventoryBulkAdd({
  items,
  categories,
  busy,
  error,
  aiConfig,
  initialText = '',
  initialTab = 'list',
  onSubmit,
  onClose,
}: Props) {
  const t = useT();
  const [tab, setTab] = useState<Tab>(initialTab);
  const [text, setText] = useState(initialText);
  const [rows, setRows] = useState<EditableRow[]>(() =>
    toEditable(parseShoppingList(initialText)),
  );
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState('');
  const [staged, setStaged] = useState<Staged[]>([]);
  const [link, setLink] = useState('');
  const config = useMemo(() => (aiConfig === undefined ? loadTranscribeConfig() : aiConfig), [aiConfig]);
  const gemini = config?.provider === 'gemini';
  const accept = gemini ? acceptImagesAndPdf : acceptImages;
  const maxStaged = gemini ? MAX_STAGED_GEMINI : MAX_STAGED_GROQ;
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const textRef = useRef<HTMLTextAreaElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const stagedRef = useRef<Staged[]>([]);
  stagedRef.current = staged;
  useDialogTrap({ active: true, dialogRef, initialFocusRef: textRef, onClose, disabled: busy || aiBusy });

  // Önizleme adresleri pencere kapanınca bırakılır.
  useEffect(
    () => () => {
      for (const item of stagedRef.current) if (item.url) URL.revokeObjectURL(item.url);
    },
    [],
  );

  /** Seçilen/yapıştırılan dosyaları sıraya ekler; sınırı aşanlar alınmaz. Eklenen tam listeyi döner. */
  function addFiles(incoming: File[]): Staged[] {
    setTab('photo');
    setAiError('');
    const usable = incoming.filter((file) => accept(file.type));
    if (usable.length < incoming.length) setAiError(t(gemini ? 'bulk.fileUnsupported' : 'bulk.pdfGeminiOnly'));
    const room = Math.max(0, maxStaged - stagedRef.current.length);
    if (usable.length > room) setAiError(t('bulk.tooMany', { max: maxStaged }));
    const added = usable.slice(0, room).map((file) => ({
      id: `staged-${++stagedSeq}`,
      file,
      url: file.type.startsWith('image/') && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : null,
    }));
    const next = [...stagedRef.current, ...added];
    stagedRef.current = next;
    setStaged(next);
    return next;
  }

  function removeStaged(id: string) {
    const next = stagedRef.current.filter((item) => {
      if (item.id === id && item.url) URL.revokeObjectURL(item.url);
      return item.id !== id;
    });
    stagedRef.current = next;
    setStaged(next);
  }

  async function pasteFromClipboard() {
    const result = await readClipboardFiles(accept);
    if (result.ok) addFiles(result.files);
    else setAiError(t(`bulk.paste_${result.reason}`));
  }

  usePasteFiles({ enabled: !!config && !busy && !aiBusy, accept, scopeRef: dialogRef, onFiles: addFiles });

  function replaceRows(next: BulkRow[]) {
    setRows(toEditable(next));
  }

  function onTextChange(value: string) {
    setText(value);
    setAiError('');
    replaceRows(parseShoppingList(value));
  }

  async function runLink(value: string) {
    if (!config || aiBusy) return;
    setAiBusy(true);
    setAiError('');
    try {
      const { recognizeFromLink } = await import('../lib/inventory-ai');
      const found = await recognizeFromLink(value, config);
      if (found.length === 0) setAiError(t('bulk.linkNothing'));
      else replaceRows(found);
    } catch (cause) {
      setAiError(cause instanceof Error && cause.message ? cause.message : t('bulk.aiFailed'));
    } finally {
      setAiBusy(false);
    }
  }

  async function runAi(input: AiInput) {
    if (!config || aiBusy) return;
    setAiBusy(true);
    setAiError('');
    try {
      const { recognizeInventory, downscaleImage } = await import('../lib/inventory-ai');
      // Görseller küçültülür (istek boyutu ve hız); PDF olduğu gibi gider.
      const prepared: AiInput =
        'files' in input
          ? {
              files: await Promise.all(
                input.files.map((file) => (file.type.startsWith('image/') ? downscaleImage(file) : file)),
              ),
            }
          : input;
      const found = await recognizeInventory(prepared, config);
      if (found.length === 0) setAiError(t('bulk.aiNothing'));
      else replaceRows(found);
    } catch (cause) {
      setAiError(cause instanceof Error && cause.message ? cause.message : t('bulk.aiFailed'));
    } finally {
      setAiBusy(false);
    }
  }

  // Dosya seçici tek bir bilinçli seçim olduğu için hemen tanınır; yapıştırma tek tek gelebildiği için düğme bekler.
  function onPicked(list: FileList | null) {
    const picked = Array.from(list ?? []);
    if (picked.length === 0) return;
    const next = addFiles(picked);
    if (next.length > 0) void runAi({ files: next.map((item) => item.file) });
  }

  const plan = useMemo(() => planBulkAdd(rows, items), [rows, items]);
  const chosen = rows.filter((row) => row.include && row.name.trim());

  function update(index: number, patch: Partial<EditableRow>) {
    setRows((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  }

  const categoryOptions = useMemo(() => {
    const set = new Set(categories);
    for (const row of rows) set.add(row.category);
    return [...set];
  }, [categories, rows]);

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy && !aiBusy) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="modal inventory-modal inventory-bulk"
        role="dialog"
        aria-modal="true"
        aria-labelledby="inventory-bulk-title"
        data-testid="inventory-bulk"
      >
        <header>
          <h2 id="inventory-bulk-title">{t('bulk.title')}</h2>
          <button type="button" className="icon-button" aria-label={t('invForm.close')} disabled={busy} onClick={onClose}>
            <X size={18} aria-hidden="true" />
          </button>
        </header>

        <div className="inventory-bulk-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'list'}
            className={tab === 'list' ? 'selected' : ''}
            data-bulk-tab="list"
            onClick={() => setTab('list')}
          >
            <ListPlus size={15} aria-hidden="true" />
            {t('bulk.tabList')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'photo'}
            className={tab === 'photo' ? 'selected' : ''}
            data-bulk-tab="photo"
            onClick={() => setTab('photo')}
          >
            <Camera size={15} aria-hidden="true" />
            {t('bulk.tabPhoto')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'link'}
            className={tab === 'link' ? 'selected' : ''}
            data-bulk-tab="link"
            onClick={() => setTab('link')}
          >
            <Link2 size={15} aria-hidden="true" />
            {t('bulk.tabLink')}
          </button>
        </div>

        {tab === 'list' ? (
          <div className="inventory-bulk-source">
            <textarea
              ref={textRef}
              value={text}
              rows={5}
              placeholder={t('bulk.listPlaceholder')}
              aria-label={t('bulk.listLabel')}
              disabled={busy}
              onChange={(event) => onTextChange(event.target.value)}
            />
            <div className="inventory-bulk-source-foot">
              <small>{t('bulk.listHint')}</small>
              {config && (
                <button
                  type="button"
                  className="text-button"
                  data-testid="bulk-ai-text"
                  disabled={busy || aiBusy || !text.trim()}
                  onClick={() => void runAi({ text })}
                >
                  <Sparkles size={14} aria-hidden="true" />
                  {aiBusy ? t('bulk.aiWorking') : t('bulk.aiParse')}
                </button>
              )}
            </div>
          </div>
        ) : tab === 'link' ? (
          <div className="inventory-bulk-source">
            {!config ? (
              <p className="inventory-bulk-nokey" data-testid="bulk-no-key">
                {t('bulk.noKey')}
              </p>
            ) : (
              <>
                <form
                  className="inventory-bulk-link"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (link.trim()) void runLink(link);
                  }}
                >
                  <input
                    type="url"
                    inputMode="url"
                    value={link}
                    maxLength={2000}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={t('bulk.linkPlaceholder')}
                    aria-label={t('bulk.linkLabel')}
                    data-testid="bulk-link-input"
                    disabled={busy || aiBusy}
                    onChange={(event) => {
                      setLink(event.target.value);
                      setAiError('');
                    }}
                  />
                  <button
                    type="submit"
                    className="button secondary"
                    data-testid="bulk-link-run"
                    disabled={busy || aiBusy || !link.trim()}
                  >
                    <Sparkles size={14} aria-hidden="true" />
                    {aiBusy ? t('bulk.aiWorking') : t('bulk.linkRun')}
                  </button>
                </form>
                <small>{t('bulk.linkHint')}</small>
              </>
            )}
          </div>
        ) : (
          <div className="inventory-bulk-source">
            {config ? (
              <>
                <input
                  ref={fileRef}
                  type="file"
                  accept={gemini ? 'image/*,application/pdf' : 'image/*'}
                  multiple
                  hidden
                  onChange={(event) => {
                    onPicked(event.target.files);
                    event.target.value = '';
                  }}
                />
                {staged.length === 0 ? (
                  <button
                    type="button"
                    className="inventory-bulk-photo"
                    data-testid="bulk-photo-btn"
                    disabled={busy || aiBusy}
                    onClick={() => fileRef.current?.click()}
                  >
                    <Camera size={28} aria-hidden="true" />
                    <span>{gemini ? t('bulk.photoPickPdf') : t('bulk.photoPick')}</span>
                  </button>
                ) : (
                  <ul className="inventory-bulk-staged" data-testid="bulk-staged">
                    {staged.map((item) => (
                      <li key={item.id}>
                        {item.url ? (
                          <img src={item.url} alt="" />
                        ) : (
                          <span className="inventory-bulk-pdf">
                            <FileText size={22} aria-hidden="true" />
                            <span>{item.file.name}</span>
                          </span>
                        )}
                        <button
                          type="button"
                          className="inventory-bulk-staged-remove"
                          aria-label={t('bulk.removeFile', { name: item.file.name })}
                          disabled={busy || aiBusy}
                          onClick={() => removeStaged(item.id)}
                        >
                          <X size={14} aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                    {staged.length < maxStaged && (
                      <li>
                        <button
                          type="button"
                          className="inventory-bulk-staged-add"
                          aria-label={t('bulk.addMore')}
                          disabled={busy || aiBusy}
                          onClick={() => fileRef.current?.click()}
                        >
                          <ImagePlus size={22} aria-hidden="true" />
                        </button>
                      </li>
                    )}
                  </ul>
                )}
                <div className="inventory-bulk-photo-actions">
                  <button
                    type="button"
                    className="button secondary"
                    data-testid="bulk-paste-btn"
                    disabled={busy || aiBusy}
                    onClick={() => void pasteFromClipboard()}
                  >
                    <ClipboardPaste size={15} aria-hidden="true" />
                    {t('bulk.pasteButton')}
                  </button>
                  {staged.length > 0 && (
                    <button
                      type="button"
                      className="button primary"
                      data-testid="bulk-recognize"
                      disabled={busy || aiBusy}
                      onClick={() => void runAi({ files: staged.map((item) => item.file) })}
                    >
                      <Sparkles size={15} aria-hidden="true" />
                      {aiBusy ? t('bulk.aiWorking') : t('bulk.recognize', { count: staged.length })}
                    </button>
                  )}
                </div>
                <small>
                  {gemini ? t('bulk.photoHintPdf') : t('bulk.photoHint', { provider: 'Groq' })} {t('bulk.pasteHint', { max: maxStaged })}
                </small>
              </>
            ) : (
              <p className="inventory-bulk-nokey" data-testid="bulk-no-key">
                {t('bulk.noKey')}
              </p>
            )}
          </div>
        )}

        {aiError && (
          <p className="inventory-form-error danger" role="alert">
            <LocalText text={aiError} />
          </p>
        )}

        {rows.length > 0 && (
          <div className="inventory-bulk-preview" data-testid="bulk-preview">
            <p className="inventory-bulk-preview-head">{t('bulk.previewHead', { count: chosen.length })}</p>
            <ul>
              {plan.map((row, index) => (
                <li key={rows[index].uid} className={rows[index].include ? '' : 'is-off'} data-bulk-row={index}>
                  <input
                    type="checkbox"
                    checked={rows[index].include}
                    aria-label={t('bulk.include', { name: row.name })}
                    disabled={busy}
                    onChange={(event) => update(index, { include: event.target.checked })}
                  />
                  <div className="inventory-bulk-fields">
                    <input
                      value={rows[index].name}
                      maxLength={120}
                      aria-label={t('invForm.name')}
                      disabled={busy}
                      onChange={(event) => update(index, { name: event.target.value })}
                    />
                    <input
                      value={rows[index].spec}
                      maxLength={200}
                      placeholder={t('invForm.spec')}
                      aria-label={t('invForm.spec')}
                      disabled={busy}
                      onChange={(event) => update(index, { spec: event.target.value })}
                    />
                    <select
                      value={rows[index].category}
                      aria-label={t('invForm.category')}
                      disabled={busy}
                      onChange={(event) => update(index, { category: event.target.value })}
                    >
                      {categoryOptions.map((category) => (
                        <option key={category} value={category}>
                          {categoryLabel(category, t)}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={MAX_QUANTITY}
                      value={rows[index].quantity}
                      aria-label={t('invForm.quantity')}
                      disabled={busy}
                      onChange={(event) =>
                        update(index, { quantity: Math.max(1, Math.min(MAX_QUANTITY, Math.trunc(Number(event.target.value) || 1))) })
                      }
                    />
                  </div>
                  <span className="inventory-bulk-badge" data-kind={row.existing ? 'merge' : 'new'}>
                    {row.existing
                      ? t('bulk.merge', { from: row.existing.quantity, to: row.existing.quantity + rows[index].quantity })
                      : t('bulk.new')}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {error && (
          <p className="inventory-form-error danger" role="alert">
            <LocalText text={error} />
          </p>
        )}

        <div className="inventory-form-actions">
          <button
            type="button"
            className="button primary"
            data-testid="bulk-submit"
            disabled={busy || aiBusy || chosen.length === 0}
            onClick={() => onSubmit(chosen.map(({ include: _include, ...row }) => row))}
          >
            {busy ? t('invForm.saving') : t('bulk.submit', { count: chosen.length })}
          </button>
          <button type="button" className="button secondary" disabled={busy} onClick={onClose}>
            {t('invForm.cancel')}
          </button>
        </div>
      </div>
    </div>
  );
}
