import { Component, StrictMode, type ErrorInfo, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { FluentProvider, webLightTheme } from '@fluentui/react-components';
import { App } from './App';
import './styles/app.css';

interface ErrorBoundaryState {
  error: Error | null;
}

class AppErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('App render error:', error, info);
  }

  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 32, fontFamily: 'sans-serif', maxWidth: 640, margin: '40px auto' }}>
          <h2 style={{ marginTop: 0, color: '#c42b1c' }}>应用启动遇到错误</h2>
          <pre
            style={{
              background: '#f3f3f3',
              padding: 12,
              borderRadius: 6,
              overflowX: 'auto',
              fontSize: 13,
            }}
          >
            {this.state.error.message}
          </pre>
          <button
            type="button"
            style={{ padding: '8px 16px', cursor: 'pointer' }}
            onClick={() => window.location.reload()}
          >
            重新加载
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppErrorBoundary>
      <FluentProvider theme={webLightTheme} style={{ height: '100%', width: '100%' }}>
        <App />
      </FluentProvider>
    </AppErrorBoundary>
  </StrictMode>,
);
