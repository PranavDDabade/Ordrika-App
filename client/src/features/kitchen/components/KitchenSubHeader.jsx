import { History, RefreshCw } from 'lucide-react';

export default function KitchenSubHeader({
  activeOrderCount,
  completedTodayCount = 0,
  isRefreshing = false,
  onRefresh,
  onOpenHistory,
}) {
  const orderWord = activeOrderCount === 1 ? 'order' : 'orders';

  return (
    <div className="w-full flex flex-wrap items-baseline justify-between gap-3">
      <h1 className="font-heading font-bold text-[24px] sm:text-[28px] leading-[32px] sm:leading-[36px] text-text">
        A great service starts here.
      </h1>

      <div className="flex flex-wrap items-center gap-3">
        <p className="font-sans font-normal text-[12px] leading-[18px] text-muted whitespace-pre">
          {`${activeOrderCount} active ${orderWord}  ·  ${completedTodayCount} completed today`}
        </p>

        <button
          type="button"
          onClick={onOpenHistory}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-sm bg-surface text-text font-sans text-[12px] leading-[18px] hover:bg-secondary/60 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <History className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
          <span>History</span>
        </button>

        <button
          type="button"
          onClick={onRefresh}
          disabled={isRefreshing}
          aria-label="Refresh kitchen orders"
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-sm bg-surface text-primary font-sans font-semibold text-[12px] leading-[18px] hover:bg-secondary/60 transition-colors disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>Refresh</span>
        </button>
      </div>
    </div>
  );
}
