import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { motion } from 'framer-motion';
import { useAuth } from '../../../context/AuthContext';
import { useStaffSocket } from '../../../hooks/useStaffSocket.js';
import { getPlatformOverview } from '../../../services/platformService.js';
import { formatPaise } from '../../../utils/currency.js';
import PageHeader from '../../admin/components/PageHeader';
import MetricCard from '../../admin/components/MetricCard';
import PlatformSidebar from '../components/PlatformSidebar';
import PlatformToolbar from '../components/PlatformToolbar';
import OnboardedCafesTable from '../components/OnboardedCafesTable';
import PlatformCafesSection from '../components/PlatformCafesSection';
import PlatformSubscriptionsSection from '../components/PlatformSubscriptionsSection';
import PlatformUsersSection from '../components/PlatformUsersSection';
import PlatformRevenueSection from '../components/PlatformRevenueSection';
import PlatformCommandPalette from '../components/PlatformCommandPalette';
import { PLATFORM_NAV_ITEMS } from '../data/platformData';

export const PLATFORM_SOCKET_EVENTS = [
  'platform:cafe_status_updated',
  'platform:subscription_updated',
  'platform:subscription_plan_updated',
];

function formatActivityTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export default function PlatformOverviewPage({ section = 'overview' }) {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'super_admin';

  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);

  const [realtimeTick, setRealtimeTick] = useState(0);
  const coalesceTimerRef = useRef(null);

  const [overview, setOverview] = useState(null);
  const [overviewLoading, setOverviewLoading] = useState(section === 'overview');
  const [overviewRefreshing, setOverviewRefreshing] = useState(false);
  const [overviewError, setOverviewError] = useState('');

  const currentNavItem =
    PLATFORM_NAV_ITEMS.find((item) => item.id === section) || PLATFORM_NAV_ITEMS[0];

  const scheduleRealtimeRefresh = useCallback(() => {
    if (coalesceTimerRef.current) {
      window.clearTimeout(coalesceTimerRef.current);
    }
    coalesceTimerRef.current = window.setTimeout(() => {
      coalesceTimerRef.current = null;
      setRealtimeTick((t) => t + 1);
    }, 250);
  }, []);

  useEffect(() => {
    return () => {
      if (coalesceTimerRef.current) {
        window.clearTimeout(coalesceTimerRef.current);
      }
    };
  }, []);

  const { connectionState } = useStaffSocket({
    events: PLATFORM_SOCKET_EVENTS,
    onEvent: scheduleRealtimeRefresh,
    onReconnect: () => setRealtimeTick((t) => t + 1),
  });

  // 20-second fallback polling only while Socket.IO is disconnected; stops automatically when connected
  useEffect(() => {
    if (connectionState === 'connected') return undefined;
    const timer = window.setInterval(() => {
      setRealtimeTick((t) => t + 1);
    }, 20000);
    return () => window.clearInterval(timer);
  }, [connectionState]);

  const loadOverview = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setOverviewRefreshing(true);
    }
    try {
      const data = await getPlatformOverview();
      setOverview(data);
      setOverviewError('');
    } catch (err) {
      setOverviewError(err?.message || 'Unable to load platform overview.');
    } finally {
      setOverviewLoading(false);
      setOverviewRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (section === 'overview') {
      loadOverview({ silent: Boolean(overview) });
    }
  }, [section, loadOverview]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (section === 'overview' && realtimeTick > 0) {
      loadOverview({ silent: true });
    }
  }, [section, realtimeTick, loadOverview]);

  useEffect(() => {
    const handleKeyDown = (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setIsCommandPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const isOverview = section === 'overview';
  const totalSubscriptions = (overview?.subscriptionsByPlan || []).reduce(
    (sum, r) => sum + Number(r.count || 0),
    0
  );

  return (
    <div className="min-h-screen w-full bg-background flex overflow-x-hidden">
      <PlatformSidebar
        isMobileOpen={isMobileMenuOpen}
        onCloseMobile={() => setIsMobileMenuOpen(false)}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <PlatformToolbar
          sectionLabel={currentNavItem.label}
          connectionState={connectionState}
          isRefreshing={overviewRefreshing}
          onRefresh={() => {
            if (isOverview) {
              loadOverview({ silent: false });
            } else {
              setRealtimeTick((t) => t + 1);
            }
          }}
          onOpenMobileMenu={() => setIsMobileMenuOpen(true)}
          onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
        />

        <main className="flex-1 p-4 sm:p-6 lg:p-[32px] flex flex-col gap-6">
          {isOverview ? (
            <>
              <PageHeader
                title="The big picture."
                subtitle="Every cafe. Every order. One connected platform."
                actionLabel="Refresh overview"
                feedbackLabel="Updated"
                disabled={overviewRefreshing}
                onAction={() => loadOverview({ silent: false })}
              />

              {overviewError && (
                <div
                  role="alert"
                  className="bg-surface border border-danger/25 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2 text-danger font-sans text-[13px]">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{overviewError}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => loadOverview({ silent: false })}
                    className="px-3 py-1.5 rounded-md bg-primary text-surface font-sans font-semibold text-[12px]"
                  >
                    Retry
                  </button>
                </div>
              )}

              <section
                aria-label="Platform key performance indicators"
                className="w-full grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
              >
                <MetricCard
                  label="Active cafes"
                  value={overviewLoading ? '...' : String(overview?.activeCafes ?? 0)}
                  trend={
                    overview
                      ? `${overview.totalCafes} total · ${overview.suspendedCafes} suspended · ${overview.trialCafes} trial`
                      : 'Loading...'
                  }
                  index={0}
                />

                {overview?.financialAccess ? (
                  <MetricCard
                    label="Captured volume (net)"
                    value={
                      overviewLoading
                        ? '...'
                        : formatPaise(overview?.totalCapturedVolume?.netCapturedPaise ?? 0)
                    }
                    trend={
                      overview
                        ? `Today: ${formatPaise(overview?.todaysCapturedVolume?.netCapturedPaise ?? 0)} · ${overview?.totalCapturedVolume?.capturedCount ?? 0} settled`
                        : 'Loading...'
                    }
                    index={1}
                  />
                ) : (
                  <MetricCard
                    label="Cafe subscriptions"
                    value={overviewLoading ? '...' : String(totalSubscriptions)}
                    trend={
                      overview
                        ? `${overview.trialCafes} trial · ${overview.pastDueCafes} past due`
                        : 'Loading...'
                    }
                    index={1}
                  />
                )}

                <MetricCard
                  label="Platform orders"
                  value={overviewLoading ? '...' : String(overview?.totalOrders ?? 0)}
                  trend={
                    overview
                      ? `${overview.todaysOrders} placed today (UTC)`
                      : 'Loading...'
                  }
                  index={2}
                />

                <MetricCard
                  label="Registered users"
                  value={overviewLoading ? '...' : String(overview?.totalUsers ?? 0)}
                  trend={
                    overview
                      ? `${overview.activeUsers} active accounts`
                      : 'Loading...'
                  }
                  index={3}
                />
              </section>

              <motion.section
                aria-label="Subscriptions by plan"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.24, delay: 0.12 }}
                className="w-full bg-surface rounded-lg p-5 flex flex-col gap-3"
              >
                <div className="flex items-center justify-between gap-4">
                  <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
                    Subscriptions by plan
                  </h2>
                  <span className="font-sans text-[12px] text-muted">
                    {totalSubscriptions} total subscriptions
                  </span>
                </div>

                {overviewLoading ? (
                  <div className="h-[64px] bg-background/60 rounded animate-pulse" />
                ) : (overview?.subscriptionsByPlan || []).length === 0 ? (
                  <p className="font-sans text-[13px] text-muted">
                    No active plan subscriptions recorded yet.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {(overview?.subscriptionsByPlan || []).map((row) => (
                      <div
                        key={row.planId || row.planName}
                        className="bg-background rounded-md p-4 flex items-center justify-between gap-3"
                      >
                        <div>
                          <p className="font-heading font-semibold text-[14px] text-text">
                            {row.planName}
                          </p>
                          <p className="font-sans text-[12px] text-muted">{row.planSlug || '—'}</p>
                        </div>
                        <span className="px-3 py-1 rounded-sm bg-secondary text-primary font-heading font-bold text-[15px]">
                          {row.count}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </motion.section>

              <OnboardedCafesTable
                cafes={overview?.recentCafes || []}
                isLoading={overviewLoading}
              />

              <motion.section
                aria-label="Recent platform activity"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.24, delay: 0.22 }}
                className="w-full bg-surface rounded-lg overflow-hidden"
              >
                <div className="w-full p-5 flex items-start justify-between gap-4">
                  <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
                    Recent platform activity
                  </h2>
                  <span className="font-sans text-[12px] text-muted">
                    {isSuperAdmin ? 'Full audit feed' : 'Standard activity feed'}
                  </span>
                </div>

                <div className="w-full overflow-x-auto">
                  <div className="min-w-[540px]">
                    <div className="bg-background p-3 grid grid-cols-3 gap-4">
                      <span className="font-sans text-[12px] text-muted">Event</span>
                      <span className="font-sans text-[12px] text-muted">Workspace</span>
                      <span className="font-sans text-[12px] text-muted">Time</span>
                    </div>
                    {(overview?.recentActivity || []).length === 0 ? (
                      <div className="p-6 text-center font-sans text-[13px] text-muted">
                        No recent security or platform events recorded.
                      </div>
                    ) : (
                      (overview?.recentActivity || []).map((evt) => (
                        <div
                          key={evt.id}
                          className="p-4 grid grid-cols-3 gap-4 items-center border-b border-border last:border-b-0 font-sans text-[13px] text-text"
                        >
                          <span>{evt.event}</span>
                          <span>{evt.workspaceName}</span>
                          <span className="text-muted">{formatActivityTime(evt.occurredAt)}</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </motion.section>
            </>
          ) : section === 'cafes' ? (
            <PlatformCafesSection realtimeTick={realtimeTick} />
          ) : section === 'subscriptions' ? (
            <PlatformSubscriptionsSection realtimeTick={realtimeTick} />
          ) : section === 'users' ? (
            <PlatformUsersSection realtimeTick={realtimeTick} />
          ) : (
            <PlatformRevenueSection realtimeTick={realtimeTick} />
          )}
        </main>
      </div>

      <PlatformCommandPalette
        isOpen={isCommandPaletteOpen}
        onClose={() => setIsCommandPaletteOpen(false)}
        recentCafes={overview?.recentCafes || []}
        isSuperAdmin={isSuperAdmin}
        onRefresh={() => {
          if (isOverview) {
            loadOverview({ silent: false });
          } else {
            setRealtimeTick((t) => t + 1);
          }
        }}
      />
    </div>
  );
}
