export default function KitchenStatusBar({ connectionState = 'connecting', syncText }) {
  const isConnected = connectionState === 'connected';
  const statusCopy = isConnected
    ? 'Connected · Orders sync automatically'
    : connectionState === 'connecting'
      ? 'Connecting to live order stream…'
      : 'Realtime paused · Auto-refresh fallback active';

  return (
    <footer className="sticky bottom-0 z-10 w-full bg-surface px-4 sm:px-6 lg:px-8 py-3.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
      <p className="inline-flex items-center gap-2 font-sans font-normal text-[12px] leading-[18px] text-text">
        <span
          className={`w-2 h-2 rounded-full inline-block shrink-0 ${
            isConnected ? 'bg-primary' : 'bg-accent'
          }`}
          aria-hidden="true"
        />
        <span>{statusCopy}</span>
      </p>

      <p className="font-sans font-normal text-[12px] leading-[18px] text-muted whitespace-pre">
        {syncText || 'All stations'}
      </p>
    </footer>
  );
}
