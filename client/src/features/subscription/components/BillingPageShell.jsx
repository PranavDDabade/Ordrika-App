import { useAuth } from '../../../context/AuthContext';

/** Page frame for billing screens that must work without an active subscription. */
export default function BillingPageShell({ children, narrow = false }) {
  const { user, logout } = useAuth();
  return (
    <div className="min-h-dvh w-full bg-background flex flex-col">
      <header className="w-full bg-primary text-surface">
        <div className="mx-auto w-full max-w-[1120px] px-4 sm:px-6 py-4 flex items-center justify-between gap-4">
          <span className="font-heading font-bold text-[22px] leading-[28px]">CafeFlow</span>
          <div className="flex items-center gap-4 min-w-0">
            <span className="font-sans text-[13px] leading-[20px] text-secondary truncate">{user?.cafe?.name}</span>
            <button
              type="button"
              onClick={() => logout()}
              className="shrink-0 font-sans font-semibold text-[13px] leading-[20px] underline rounded-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-secondary"
            >
              Sign out
            </button>
          </div>
        </div>
      </header>
      <main
        className={`mx-auto w-full flex-1 px-4 sm:px-6 py-8 sm:py-10 flex flex-col gap-6 ${
          narrow ? 'max-w-[520px] justify-center' : 'max-w-[1120px]'
        }`}
      >
        {children}
      </main>
    </div>
  );
}
