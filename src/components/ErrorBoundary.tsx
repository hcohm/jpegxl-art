import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false, errorMessage: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'An unexpected rendering error occurred.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('JXL Art Studio error boundary caught:', error, info);
  }

  private handleResetLocalState = () => {
    try {
      localStorage.removeItem('jxl-art-studio:doc:v1');
      localStorage.removeItem('jxl-art-studio:slots:v1');
      sessionStorage.removeItem('jxl-art-studio:exported-jxl:v1');
    } catch {
      // ignore storage errors
    }
    const cleanUrl = `${window.location.origin}${window.location.pathname}`;
    window.location.replace(cleanUrl);
  };

  private handleReload = () => {
    window.location.reload();
  };

  render(): React.ReactNode {
    if (!this.state.hasError) return this.props.children;

    return (
      <div className="error-boundary-shell">
        <div className="error-boundary-card">
          <div className="brand-logo" style={{ width: 42, height: 42, fontSize: 16 }}>
            JX
          </div>
          <h1>Studio Encountered an Issue</h1>
          <p>
            Something went wrong while rendering the workspace. You can reload the page or reset
            saved local studio state to recover cleanly.
          </p>
          <pre className="error-boundary-detail">{this.state.errorMessage}</pre>
          <div className="error-boundary-actions">
            <button type="button" className="btn" onClick={this.handleReload}>
              Reload Studio
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={this.handleResetLocalState}
            >
              Reset Local Studio State
            </button>
          </div>
        </div>
      </div>
    );
  }
}
