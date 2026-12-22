import { Bell, BellOff, RefreshCw } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';

export default function WaiterHeader({
  title,
  subtitle,
  connectionState = 'connected',
  isRefreshing = false,
  onRefresh,
  soundEnabled = true,
  onToggleSound,
}) {
  const { user } = useAuth();
  const teamLabel = user?.cafe?.name
    ? `${user.cafe.name.toUpperCase()}  /  FLOOR TEAM`
    : 'FLOOR TEAM';

  return (
    <section className="w-full bg-primary px-6 py-6 flex flex-col items-start gap-2 shrink-0">
      <div className="w-full flex items-center justify-between gap-2">
        <p className="font-sans font-normal text-[12px] leading-[18px] text-secondary whitespace-pre truncate">
          {`CafeFlow  /  ${teamLabel}`}
        </p>

        <div className="flex items-center gap-2 shrink-0">
          <span
            className="inline-flex items-center gap-1 font-sans text-[11px] leading-[16px] text-secondary"
            title={
              connectionState === 'connected'
                ? 'Realtime updates active'
                : 'Reconnecting / polling fallback'
            }
          >
            <span
              className={`w-2 h-2 rounded-full inline-block ${
                connectionState === 'connected' ? 'bg-secondary' : 'bg-accent'
              }`}
              aria-hidden="true"
            />
            <span>{connectionState === 'connected' ? 'Live' : 'Sync'}</span>
          </span>

          {onToggleSound && (
            <button
              type="button"
              onClick={onToggleSound}
              aria-pressed={soundEnabled}
              aria-label={soundEnabled ? 'Turn alert sound off' : 'Turn alert sound on'}
              className="p-1 rounded-sm text-secondary hover:text-surface hover:bg-surface/10 transition-colors"
            >
              {soundEnabled ? (
                <Bell className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <BellOff className="w-3.5 h-3.5" aria-hidden="true" />
              )}
            </button>
          )}

          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={isRefreshing}
              aria-label="Refresh floor data"
              className="p-1 rounded-sm text-secondary hover:text-surface hover:bg-surface/10 transition-colors disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
            </button>
          )}
        </div>
      </div>

      <h1 className="font-heading font-bold text-[28px] leading-[36px] text-surface">
        {title}
      </h1>
      <p className="font-sans font-normal text-[12px] leading-[18px] text-secondary">
        {subtitle}
      </p>
    </section>
  );
}
