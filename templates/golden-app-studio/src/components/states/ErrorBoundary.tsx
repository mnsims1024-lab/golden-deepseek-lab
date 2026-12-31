import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/Button';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message || 'Unexpected rendering error.' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Golden Studio ErrorBoundary caught:', error, info);
  }

  handleReset = () => {
    this.setState({ hasError: false, message: '' });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-dvh flex items-center justify-center p-6 bg-[var(--surface-0)] text-[var(--ink-0)]">
          <div className="max-w-md w-full rounded-2xl bg-[var(--surface-1)] border border-[var(--border)] p-6 space-y-4 text-center">
            <div className="mx-auto h-12 w-12 rounded-2xl bg-[var(--danger-soft)] text-[var(--danger)] flex items-center justify-center">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <h1 className="font-display text-2xl font-semibold">Something went off track</h1>
            <p className="text-sm text-[var(--ink-2)]">{this.state.message}</p>
            <Button onClick={this.handleReset} leftIcon={<RotateCcw className="h-4 w-4" />} className="w-full">
              Reload Screen
            </Button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
