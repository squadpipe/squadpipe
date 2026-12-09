import React from 'react';
import { clearAuthSession } from '../../utils/authStorage';
import { attemptChunkRecoveryReload, isChunkLoadError } from '../../utils/lazyRetry';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  isChunkError: boolean;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '', isChunkError: false };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'An unexpected interface error occurred.',
      isChunkError: isChunkLoadError(error),
    };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    if (isChunkLoadError(error) && attemptChunkRecoveryReload()) {
      return;
    }
    console.error('Unhandled React UI error:', error, errorInfo);
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleResetSession = () => {
    clearAuthSession();
    window.location.href = '/';
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#fafaf8] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-[#e8e7e2] rounded-2xl p-6 card-shadow space-y-4 text-center">
            <div className="w-10 h-10 rounded-full bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center mx-auto text-base font-semibold">
              !
            </div>
            <div className="space-y-1.5">
              <h1 className="text-lg sm:text-[19px] font-semibold text-[#0e100f] tracking-[-0.024em]">
                {this.state.isChunkError ? 'App update or network issue' : 'Something went wrong'}
              </h1>
              <p className="text-xs text-[#7c817f]">
                {this.state.isChunkError
                  ? 'A newer version of SquadPipe was deployed or your connection dropped. Reload to fetch the latest page.'
                  : 'The workspace encountered an unexpected error. Your saved CRM records are safe.'}
              </p>
            </div>
            <div className="flex items-center justify-center gap-2 pt-2">
              <button
                type="button"
                onClick={this.handleReload}
                className="h-9 px-4 rounded-full bg-[#0f5c56] hover:bg-[#0b4641] text-white text-xs font-semibold cursor-pointer transition-colors"
              >
                Reload Workspace
              </button>
              <button
                type="button"
                onClick={this.handleResetSession}
                className="h-9 px-4 rounded-full bg-white border border-[#d5d4ce] hover:bg-[#f5f4f0] text-[#0e100f] text-xs font-semibold cursor-pointer transition-colors"
              >
                Sign Out & Reset
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

