import { Component, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { checkConnection, isOnline, subscribeConnection } from '../../utils/connection.js';
import { useScreenText } from './ConnectionBanner.jsx';

function ScreenFailed() {
  const text = useScreenText();
  const [state, setState] = useState('idle'); // idle | checking | offline

  // Reloading without a connection would replace the app with the browser's own error page
  const tryAgain = async () => {
    setState('checking');
    if (await checkConnection()) window.location.reload();
    else setState('offline');
  };

  return (
    <div className="min-h-dvh w-full bg-background flex items-center justify-center p-6">
      <div role="alert" className="w-full max-w-[420px] bg-surface rounded-lg p-6 sm:p-8 flex flex-col items-start gap-3">
        <h1 className="font-heading font-bold text-[20px] leading-[28px] text-text">{text('screen.failedTitle')}</h1>
        <p className="font-sans text-[14px] leading-[22px] text-muted">
          {text(state === 'offline' ? 'screen.stillOffline' : 'screen.failedBody')}
        </p>
        <button
          type="button"
          onClick={tryAgain}
          disabled={state === 'checking'}
          className="mt-1 h-11 px-5 rounded-md bg-primary text-surface font-sans font-semibold text-[14px] inline-flex items-center gap-2 disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
        >
          <RefreshCw className={`w-4 h-4 ${state === 'checking' ? 'animate-spin' : ''}`} aria-hidden="true" />
          {text('common.tryAgain')}
        </button>
      </div>
    </div>
  );
}

class Boundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  async componentDidCatch() {
    // Failed for want of a connection: load the screen by itself once there is one again
    if (await checkConnection()) return;
    this.unsubscribe?.();
    this.unsubscribe = subscribeConnection(() => {
      if (isOnline() && this.state.failed) window.location.reload();
    });
  }

  componentDidUpdate(previous) {
    if (this.state.failed && previous.pathname !== this.props.pathname) this.setState({ failed: false });
  }

  componentWillUnmount() {
    this.unsubscribe?.();
  }

  render() {
    return this.state.failed ? <ScreenFailed /> : this.props.children;
  }
}

/** Shows "Try again" in place of a blank page when a screen can't be loaded or drawn. */
export default function ScreenErrorBoundary({ children }) {
  const { pathname } = useLocation();
  return <Boundary pathname={pathname}>{children}</Boundary>;
}
