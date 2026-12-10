import { Suspense, type ReactNode } from 'react';
import ErrorBoundary from '../components/ErrorBoundary';
import TabLoading from '../components/TabLoading';

/** Tembel sekme: yüklenirken palet uyumlu gösterge, çalışma hatasında yalnızca o bölümün hata ekranı. */
export default function LazyTab({ scope, children }: { scope: string; children: ReactNode }) {
  return (
    <ErrorBoundary scope={scope}>
      <Suspense fallback={<TabLoading />}>{children}</Suspense>
    </ErrorBoundary>
  );
}
