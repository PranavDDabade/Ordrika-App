import { Menu, RefreshCw } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';

function getInitials(name) {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'PA';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export default function PlatformToolbar({
  sectionLabel = 'Overview',
  connectionState = 'connecting',
  isRefreshing = false,
  onRefresh,
  onOpenMobileMenu,
  onOpenCommandPalette,
}) {
  const { user } = useAuth();
  const initials = getInitials(user?.name);
  const referenceMonth = new Date().toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
  });
  const isLive = connectionState === 'connected';

  return (
    <header className="w-full bg-surface px-4 sm:px-6 py-4 sm:py-6 flex items-center justify-between gap-4 sm:gap-6 shrink-0">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open platform menu"
          className="lg:hidden p-1.5 -ml-1 rounded-sm text-text hover:bg-background transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <Menu className="w-5 h-5" />
        </button>

        <nav aria-label="Breadcrumb" className="min-w-0">
          <p className="font-sans font-normal text-[14px] leading-[22px] text-muted whitespace-pre truncate">
            {`Platform  /  ${sectionLabel}`}
          </p>
        </nav>
      </div>

      <div className="flex items-center gap-3 sm:gap-4 shrink-0 font-sans font-normal text-[12px] leading-[18px] text-muted">
        <button
          type="button"
          onClick={onOpenCommandPalette}
          aria-label="Global search (Ctrl + K)"
          className="inline-flex items-center gap-4 sm:gap-6 text-muted hover:text-text transition-colors rounded-sm px-1.5 py-0.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <span>Global search…</span>
          <kbd className="font-sans font-normal text-[12px] leading-[18px] text-muted">
            ⌘ K
          </kbd>
        </button>

        <span
          className="hidden sm:inline-flex items-center gap-1.5 text-[11px] font-medium px-2 py-0.5 rounded-sm bg-background"
          title={
            isLive
              ? 'Realtime platform socket connected'
              : 'Realtime disconnected — fallback polling every 20s'
          }
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              isLive ? 'bg-primary' : 'bg-accent'
            }`}
            aria-hidden="true"
          />
          {isLive ? 'Live' : 'Sync'}
        </span>

        {onRefresh && (
          <button
            type="button"
            onClick={onRefresh}
            disabled={isRefreshing}
            aria-label="Refresh platform data"
            className="p-1.5 rounded-sm hover:bg-background text-muted hover:text-text transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
          </button>
        )}

        <span className="hidden md:inline text-muted" aria-hidden="true">
          |
        </span>

        <span className="hidden md:inline whitespace-nowrap">{referenceMonth}</span>

        <span className="hidden sm:inline text-muted" aria-hidden="true">
          |
        </span>

        <span className="hidden sm:inline whitespace-nowrap font-medium text-text">
          {initials}
        </span>
      </div>
    </header>
  );
}
