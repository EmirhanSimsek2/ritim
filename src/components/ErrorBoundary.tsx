import { Component, type ErrorInfo, type ReactNode } from 'react';

const TEXT = {
  title: 'Bir şeyler ters gitti',
  body: 'Uygulama beklenmedik bir hatayla karşılaştı. Sayfayı yeniden yüklemek çoğu zaman sorunu çözer.',
  reassure: 'Kayıtların sunucuda güvende; yeniden yüklemek onları silmez.',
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
    return (
      <main className="error-boundary" role="alert" data-testid="error-boundary">
        <span className="brand-mark">r.</span>
        <h1>{TEXT.title}</h1>
        <p>{TEXT.body}</p>
        <p className="error-boundary-note">{TEXT.reassure}</p>
        <button className="button primary" onClick={() => location.reload()}>{TEXT.reload}</button>
        <details>
          <summary>{TEXT.details}</summary>
          <pre>{error.message}{error.stack ? `\n${error.stack}` : ''}</pre>
        </details>
      </main>
    );
  }
}
