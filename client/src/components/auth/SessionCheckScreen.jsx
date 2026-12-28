import { RefreshCw } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';

/** Shown to someone who is signed in while the server has not confirmed it yet. */
export default function SessionCheckScreen() {
  const { sessionError, refreshUser, logout } = useAuth();

  if (sessionError?.type === 'network') {
    return (
      <div className="min-h-dvh w-full bg-background flex items-center justify-center p-6">
        <div className="w-full max-w-[420px] bg-surface rounded-lg border border-border p-6 sm:p-8 flex flex-col gap-4">
          <div className="inline-flex items-center gap-2 text-danger font-heading font-semibold text-[16px]">
            <RefreshCw className="w-5 h-5" />
            <span>Connection interrupted</span>
          </div>
          <p className="font-sans text-[14px] leading-[22px] text-muted">
            {sessionError.message}
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => refreshUser()}
              className="bg-primary text-surface rounded-md px-4 py-2.5 font-sans font-semibold text-[14px] leading-[20px] hover:opacity-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              Retry connection
            </button>
            <button
              type="button"
              onClick={() => logout()}
              className="bg-background text-text border border-border rounded-md px-4 py-2.5 font-sans font-semibold text-[14px] leading-[20px] hover:bg-secondary/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              Sign in again
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-dvh w-full bg-background flex items-center justify-center p-6">
      <div className="w-full max-w-[380px] bg-surface rounded-lg border border-border p-8 flex flex-col items-center text-center gap-3">
        <div className="w-10 h-10 rounded-full border-2 border-secondary border-t-primary animate-spin" />
        <p className="font-heading font-semibold text-[16px] leading-[24px] text-text">
          CafeFlow
        </p>
        <p className="font-sans text-[13px] leading-[20px] text-muted">
          Verifying your staff session…
        </p>
      </div>
    </div>
  );
}
