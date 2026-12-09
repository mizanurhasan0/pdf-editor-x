'use client';
import dynamic from 'next/dynamic';
import { Component, useEffect, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { HomeScreen } from '@/components/home/HomeScreen';
import { Button } from '@/components/ui/button';
import { useDocumentStore } from '@/stores/document';
import { useUiStore } from '@/stores/ui';
import { closeDocument } from '@/editor/open';

const EditorShell = dynamic(() => import('@/components/editor/EditorShell').then((m) => m.EditorShell), {
  ssr: false,
  loading: () => (
    <div className="flex h-screen items-center justify-center text-sm text-muted-foreground">Loading editor…</div>
  ),
});

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error('Editor crashed', error, info.componentStack); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="flex h-screen items-center justify-center bg-workspace p-6">
        <div className="max-w-md rounded-xl border border-border bg-background p-6 text-center shadow-page">
          <AlertTriangle className="mx-auto mb-3 size-8 text-destructive" />
          <h1 className="text-lg font-semibold">Something went wrong</h1>
          <p className="mt-2 text-sm text-muted-foreground">The editor hit an unexpected error. Your original file is untouched. {this.state.error.message}</p>
          <div className="mt-5 flex justify-center gap-2">
            <Button variant="outline" onClick={() => this.setState({ error: null })}>Try again</Button>
            <Button onClick={() => { closeDocument(); this.setState({ error: null }); }}><RotateCcw /> Back to start</Button>
          </div>
        </div>
      </div>
    );
  }
}

export default function Page() {
  const status = useDocumentStore((s) => s.status);
  useEffect(() => {
    useUiStore.getState().set({ dark: document.documentElement.classList.contains('dark') });
  }, []);
  return <ErrorBoundary>{status === 'ready' ? <EditorShell /> : <HomeScreen />}</ErrorBoundary>;
}
