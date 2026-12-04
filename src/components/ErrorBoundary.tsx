import { Component, type ErrorInfo, type ReactNode } from 'react';

const TEXT = {
  title: 'Bir şeyler ters gitti',
  body: 'Uygulama beklenmedik bir hatayla karşılaştı. Sayfayı yeniden yüklemek çoğu zaman sorunu çözer.',
  scopedBody: 'Bu bölümde beklenmedik bir hata oluştu. Diğer sekmeleri kullanmaya devam edebilir veya bu bölümü yeniden deneyebilirsin.',
  reassure: 'Kayıtların sunucuda güvende; yeniden yüklemek onları silmez.',
  retry: 'Tekrar dene',
  reload: 'Yeniden yükle',
  details: 'Hata ayrıntısı',
};

type Props = { children: ReactNode; scope?: string };
type BoundaryState = { error: Error | null };

export default class ErrorBoundary extends Component<Props, BoundaryState> {
  state: BoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): BoundaryState {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('ErrorBoundary', this.props.scope ?? 'root', error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const scoped = Boolean(this.props.scope);
    const content = (
      <>
        {!scoped && <span className="brand-mark">r.</span>}
        {scoped ? <h2>{TEXT.title}</h2> : <h1>{TEXT.title}</h1>}
        <p>{scoped ? TEXT.scopedBody : TEXT.body}</p>
        <p className="error-boundary-note">{TEXT.reassure}</p>
        <div className="error-boundary-actions">
          {scoped && (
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
            className={scoped ? 'button secondary' : 'button primary'}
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
