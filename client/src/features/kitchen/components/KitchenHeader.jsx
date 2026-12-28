import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../../context/AuthContext';

function formatCurrentTime() {
  return new Date()
    .toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    .toLowerCase();
}

export default function KitchenHeader({
  soundEnabled,
  onToggleSound,
  connectionState = 'connecting',
}) {
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const [currentTime, setCurrentTime] = useState(formatCurrentTime);

  const cafeTitle = user?.cafe?.name ? user.cafe.name.toUpperCase() : 'WORKSPACE';

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      setCurrentTime(formatCurrentTime());
    }, 15000);
    return () => window.clearInterval(intervalId);
  }, []);

  const handleSignOut = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const statusText =
    connectionState === 'connected'
      ? 'Live'
      : connectionState === 'connecting'
        ? 'Connecting'
        : 'Sync paused';

  return (
    <header className="w-full bg-primary px-4 sm:px-6 lg:px-8 py-4 sm:py-5 flex flex-wrap items-center justify-between gap-3 shrink-0">
      <div className="flex flex-wrap items-baseline gap-3 sm:gap-4 min-w-0">
        <span className="font-heading font-bold text-[24px] sm:text-[28px] leading-[32px] sm:leading-[36px] text-surface whitespace-nowrap">
          CafeFlow
        </span>
        <span className="font-sans font-normal text-[12px] leading-[18px] text-surface/90 min-w-0 [overflow-wrap:anywhere]">
          {`KITCHEN  /  ${cafeTitle}`}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2.5 sm:gap-3 font-sans font-normal text-[12px] leading-[18px] text-surface">
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <span
            className={`w-2 h-2 rounded-full inline-block ${
              connectionState === 'connected' ? 'bg-surface' : 'bg-accent'
            }`}
            aria-hidden="true"
          />
          <span>{statusText}</span>
        </span>

        <span className="text-surface/70" aria-hidden="true">
          ·
        </span>

        <button
          type="button"
          onClick={onToggleSound}
          aria-pressed={soundEnabled}
          aria-label={soundEnabled ? 'Turn kitchen sound off' : 'Turn kitchen sound on'}
          className="px-1.5 py-0.5 rounded-sm text-surface hover:bg-surface/10 transition-colors whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-secondary"
        >
          {soundEnabled ? 'Sound on' : 'Sound off'}
        </button>

        <span className="text-surface/70" aria-hidden="true">
          ·
        </span>

        <time className="whitespace-nowrap">{currentTime}</time>

        <span className="text-surface/70" aria-hidden="true">
          ·
        </span>

        <button
          type="button"
          onClick={handleSignOut}
          className="px-1.5 py-0.5 rounded-sm text-surface/90 hover:text-surface hover:bg-surface/10 transition-colors whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-secondary"
        >
          Sign out
        </button>
      </div>
    </header>
  );
}
