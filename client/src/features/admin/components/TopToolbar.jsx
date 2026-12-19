import { Menu, RefreshCw } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';

function getInitials(name) {
  if (!name || typeof name !== 'string') return 'AD';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'AD';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export default function TopToolbar({
  sectionLabel = 'Overview',
  metaLabel,
  connectionState = 'connected',
  isRefreshing = false,
  onRefresh,
  onOpenMobileMenu,
  onOpenCommandPalette,
}) {
  const { user } = useAuth();
  const initials = getInitials(user?.name);
  const displayMeta =
    metaLabel ||
    new Date().toLocaleDateString('en-US', {
      weekday: 'long',
      month: 'short',
      day: 'numeric',
    });

  return (
    <header className="w-full bg-surface px-4 sm:px-6 py-4 sm:py-6 flex items-center justify-between gap-4 sm:gap-6 shrink-0">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="lg:hidden p-1.5 -ml-1 rounded-sm text-text hover:bg-background transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <Menu className="w-5 h-5" />
        </button>

        <nav aria-label="Breadcrumb" className="min-w-0">
          <p className="font-sans font-normal text-[14px] leading-[22px] text-muted whitespace-pre truncate">
            {`Workspace  /  ${sectionLabel}`}
          </p>
        </nav>
      </div>

      <div className="flex items-center gap-3 sm:gap-4 shrink-0 font-sans font-normal text-[12px] leading-[18px] text-muted">
        <span
          className="hidden sm:inline-flex items-center gap-1.5"
          title={
            connectionState === 'connected'
              ? 'Live updates connected'
              : 'Disconnected · Fallback polling active'
          }
        >
          <span
            className={`w-2 h-2 rounded-full inline-block ${
              connectionState === 'connected' ? 'bg-primary' : 'bg-accent'
            }`}
            aria-hidden="true"
          />
          <span>{connectionState === 'connected' ? 'Live' : 'Sync'}</span>
        </span>

        {onRefresh && (
          <button
            type="button"
            onClick={onRefresh}
            disabled={isRefreshing}
            aria-label="Refresh workspace data"
            className="p-1.5 rounded-sm text-muted hover:text-text hover:bg-background transition-colors disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
          </button>
        )}

        <button
          type="button"
          onClick={onOpenCommandPalette}
          aria-label="Search anything (Ctrl + K)"
          className="inline-flex items-center gap-4 sm:gap-6 text-muted hover:text-text transition-colors rounded-sm px-1.5 py-0.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <span>Search anything…</span>
          <kbd className="font-sans font-normal text-[12px] leading-[18px] text-muted">
            ⌘ K
          </kbd>
        </button>

        <span className="hidden md:inline text-muted" aria-hidden="true">
          |
        </span>

        <span className="hidden md:inline whitespace-nowrap">{displayMeta}</span>

        <span className="hidden sm:inline text-muted" aria-hidden="true">
          |
        </span>

        <span className="hidden sm:inline whitespace-nowrap font-semibold text-text">
          {initials}
        </span>
      </div>
    </header>
  );
}
