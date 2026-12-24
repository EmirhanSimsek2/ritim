import { Component, type ErrorInfo, type ReactNode } from 'react';
import { isChunkLoadError, reportError } from '../lib/error-report.ts';
import { readLocale, t, type MessageKey } from '../i18n/index.ts';
import BrandMark from './BrandMark';

// Kök sınır LocaleProvider'ın dışında olabilir; bu yüzden hook yerine kayıtlı dil okunur.
const TEXT_KEYS = {
  title: 'boundary.title',
  body: 'boundary.body',
  scopedBody: 'boundary.scopedBody',
  reassure: 'boundary.reassure',
  retry: 'boundary.retry',
  reload: 'boundary.reload',
  details: 'boundary.details',
  chunkTitle: 'boundary.chunkTitle',
  chunkBody: 'boundary.chunkBody',
} as const satisfies Record<string, MessageKey>;

type Props = { children: ReactNode; scope?: string };
type BoundaryState = { error: Error | null };

export default class ErrorBoundary extends Component<Props, BoundaryState> {
  state: BoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): BoundaryState {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    reportError(error, this.props.scope ?? 'root');
    console.error('ErrorBoundary', this.props.scope ?? 'root', error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const scoped = Boolean(this.props.scope);
    // React keeps a failed lazy import, so only a reload can load that screen: do not offer a retry that cannot work.
    const chunk = isChunkLoadError(error);
    const locale = readLocale();
    const TEXT = Object.fromEntries(
      Object.entries(TEXT_KEYS).map(([name, key]) => [name, t(key, undefined, locale)]),
    ) as Record<keyof typeof TEXT_KEYS, string>;
    const content = (
      <>
        {!scoped && <BrandMark />}
        {scoped ? <h2>{chunk ? TEXT.chunkTitle : TEXT.title}</h2> : <h1>{chunk ? TEXT.chunkTitle : TEXT.title}</h1>}
        <p>{chunk ? TEXT.chunkBody : scoped ? TEXT.scopedBody : TEXT.body}</p>
        <p className="error-boundary-note">{TEXT.reassure}</p>
        <div className="error-boundary-actions">
          {scoped && !chunk && (
            <button
              type="button"
              className="button primary"
              onClick={() => this.setState({ error: null })}
            >
              {TEXT.retry}
            </button>
          )}
          <button
            type="button"
            className={scoped && !chunk ? 'button secondary' : 'button primary'}
            onClick={() => location.reload()}
          >
            {TEXT.reload}
          </button>
        </div>
        <details>
          <summary>{TEXT.details}</summary>
          <pre>{error.message}{error.stack ? `\n${error.stack}` : ''}</pre>
        </details>
      </>
    );
    if (scoped) {
      return (
        <section
          className="card error-boundary error-boundary-scoped"
          role="alert"
          data-testid="error-boundary"
        >
          {content}
        </section>
      );
    }
    return (
      <main className="error-boundary" role="alert" data-testid="error-boundary">
        {content}
      </main>
    );
  }
}
