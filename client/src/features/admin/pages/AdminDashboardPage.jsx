import { useCallback, useEffect, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { useStaffSocket } from '../../../hooks/useStaffSocket.js';
import * as adminService from '../../../services/adminService.js';
import { useBackOnline } from '../../../utils/connection.js';
import { formatPaise } from '../../../utils/currency.js';
import Sidebar from '../components/Sidebar';
import TopToolbar from '../components/TopToolbar';
import PageHeader from '../components/PageHeader';
import MetricCard from '../components/MetricCard';
import RevenueOverviewCard from '../components/RevenueOverviewCard';
import TopMenuItemsCard from '../components/TopMenuItemsCard';
import RecentOrdersTable from '../components/RecentOrdersTable';
import AdminCounterSection from '../components/AdminCounterSection';
import LiveOrdersSection from '../components/LiveOrdersSection';
import AdminMenuSection from '../components/AdminMenuSection';
import AdminCategoriesSection from '../components/AdminCategoriesSection';
import AdminTablesSection from '../components/AdminTablesSection';
import AdminQrCodesSection from '../components/AdminQrCodesSection';
import AdminStaffSection from '../components/AdminStaffSection';
import AdminReportsSection from '../components/AdminReportsSection';
import AdminSettingsSection from '../components/AdminSettingsSection';
import AdminOffersSection from '../components/AdminOffersSection';
import PolicyUpdateNotice from '../../legal/components/PolicyUpdateNotice';
import SubscriptionBanner from '../../subscription/components/SubscriptionBanner';
import SubscriptionSection from '../../subscription/components/SubscriptionSection';
import CommandPaletteModal from '../components/CommandPaletteModal';
import { ADMIN_NAV_ITEMS } from '../data/adminDashboardData';

const ADMIN_SOCKET_EVENTS = [
  'order:created',
  'order:status_updated',
  'order:completed',
  'order:cancelled',
  'order:rejected',
  'payment:captured',
  'payment:failed',
  'payment:refund_updated',
  'upi:claimed',
  'upi:decided',
  'table:status_updated',
  'waiter:assistance_created',
  'waiter:assistance_acknowledged',
  'waiter:assistance_resolved',
  'menu:updated',
  'categories:updated',
  'cafe:settings_updated',
];

const MENU_SOCKET_EVENTS = ['menu:updated', 'categories:updated', 'cafe:settings_updated'];

function getTimeOfDayGreeting() {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

export default function AdminDashboardPage({ section = 'overview' }) {
  const { user, token } = useAuth();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);

  const [realtimeTick, setRealtimeTick] = useState(0);
  // Bumped when the menu may have changed, for the counter
  const [menuTick, setMenuTick] = useState(0);

  const [dashboard, setDashboard] = useState(null);
  const [overviewLoading, setOverviewLoading] = useState(section === 'overview');
  const [overviewRefreshing, setOverviewRefreshing] = useState(false);
  const [overviewError, setOverviewError] = useState('');
  const [exportError, setExportError] = useState('');

  const currentNavItem =
    ADMIN_NAV_ITEMS.find((item) => item.id === section) || ADMIN_NAV_ITEMS[0];

  const { connectionState } = useStaffSocket({
    events: ADMIN_SOCKET_EVENTS,
    onEvent: (batch) => {
      setRealtimeTick((t) => t + 1);
      if (batch.some((e) => MENU_SOCKET_EVENTS.includes(e.event))) setMenuTick((t) => t + 1);
    },
    onReconnect: () => {
      setRealtimeTick((t) => t + 1);
      setMenuTick((t) => t + 1);
    },
  });

  // Fallback polling only while Socket.IO is disconnected; stops automatically when restored
  useEffect(() => {
    if (connectionState === 'connected') return undefined;
    const timer = window.setInterval(() => {
      setRealtimeTick((t) => t + 1);
    }, 20000);
    return () => window.clearInterval(timer);
  }, [connectionState]);

  useBackOnline(() => setRealtimeTick((t) => t + 1));

  const loadDashboardOverview = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setOverviewRefreshing(true);
    }
    try {
      const data = await adminService.getAdminDashboard();
      setDashboard(data);
      setOverviewError('');
    } catch (err) {
      setOverviewError(err?.message || 'Unable to load dashboard overview.');
    } finally {
      setOverviewLoading(false);
      setOverviewRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (section === 'overview') {
      loadDashboardOverview({ silent: Boolean(dashboard) });
    }
  }, [section, realtimeTick, loadDashboardOverview]); // eslint-disable-line react-hooks/exhaustive-deps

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

  const handleExportOverviewExcel = useCallback(async () => {
    setExportError('');
    try {
      await adminService.downloadAdminOverviewExcel({ token });
    } catch (err) {
      setExportError(err?.message || 'Unable to export Excel report.');
    }
  }, [token]);

  const handleManualRefresh = useCallback(() => {
    if (section === 'overview') {
      loadDashboardOverview({ silent: false });
    } else {
      setRealtimeTick((t) => t + 1);
    }
  }, [section, loadDashboardOverview]);

  const isOverview = section === 'overview';
  const firstName = (user?.name || 'Admin').split(' ')[0];
  const cafeName = user?.cafe?.name || 'your cafe';

  const kpiCards = dashboard
    ? [
        {
          id: 'revenue',
          label: 'Today’s revenue',
          value: formatPaise(dashboard.todaysRevenuePaise),
          trend: `${dashboard.eligiblePaidOrdersToday} eligible paid orders`,
        },
        {
          id: 'orders',
          label: 'Orders placed',
          value: String(dashboard.todaysOrderCount ?? 0),
          trend: `${dashboard.activeOrdersCount ?? 0} active now`,
        },
        {
          id: 'avg-order',
          label: 'Average order',
          value: formatPaise(dashboard.averageOrderValuePaise),
          trend: 'Across today’s eligible orders',
        },
        {
          id: 'tables',
          label: 'Tables occupied',
          value: `${dashboard.occupiedTables ?? 0} / ${dashboard.totalTables ?? 0}`,
          trend: `${dashboard.availableTables ?? 0} tables available`,
        },
      ]
    : [];

  return (
    <div
      className={`min-h-screen w-full bg-background flex overflow-x-hidden ${
        // Hidden overflow would stop the counter's order panel from staying in view
        section === 'counter' ? 'supports-[overflow:clip]:overflow-x-clip' : ''
      }`}
    >
      <Sidebar
        isMobileOpen={isMobileMenuOpen}
        onCloseMobile={() => setIsMobileMenuOpen(false)}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <TopToolbar
          sectionLabel={currentNavItem.label}
          metaLabel={isOverview ? undefined : user?.cafe?.name || 'Workspace'}
          connectionState={connectionState}
          isRefreshing={isOverview ? overviewRefreshing : false}
          onRefresh={handleManualRefresh}
          onOpenMobileMenu={() => setIsMobileMenuOpen(true)}
          onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
        />

        <main className="flex-1 p-4 sm:p-6 lg:p-[32px] flex flex-col gap-6">
          <PolicyUpdateNotice />
          {section !== 'subscription' && <SubscriptionBanner />}
          {isOverview ? (
            <>
              <PageHeader
                title={`${getTimeOfDayGreeting()}, ${firstName}`}
                subtitle={`Here’s what’s brewing at ${cafeName} today.`}
                actionLabel="Download Excel report"
                feedbackLabel="Excel exported"
                onAction={handleExportOverviewExcel}
              />

              {(overviewError || exportError) && (
                <div
                  role="alert"
                  className="w-full rounded-md bg-warning border border-danger/25 px-4 py-3 flex items-center justify-between gap-3 text-danger"
                >
                  <div className="flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <p className="font-sans text-[13px] text-danger">
                      {overviewError || exportError}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => loadDashboardOverview({ silent: false })}
                    className="font-sans font-semibold text-[12px] text-primary underline shrink-0"
                  >
                    Retry
                  </button>
                </div>
              )}

              {overviewLoading && !dashboard ? (
                <div className="w-full grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  {[1, 2, 3, 4].map((n) => (
                    <div
                      key={n}
                      className="h-[128px] rounded-lg bg-surface/70 animate-pulse"
                    />
                  ))}
                </div>
              ) : (
                <>
                  <section
                    aria-label="Key performance indicators"
                    className="w-full grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
                  >
                    {kpiCards.map((metric, index) => (
                      <MetricCard
                        key={metric.id}
                        label={metric.label}
                        value={metric.value}
                        trend={metric.trend}
                        index={index}
                      />
                    ))}
                  </section>

                  <div className="w-full grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
                    <RevenueOverviewCard
                      totalRevenuePaise={dashboard?.todaysRevenuePaise || 0}
                      revenueChart={dashboard?.revenueChart || []}
                      timezone={dashboard?.timezone}
                    />
                    <TopMenuItemsCard items={dashboard?.popularMenuItems || []} />
                  </div>

                  <RecentOrdersTable orders={dashboard?.recentOrders || []} />
                </>
              )}
            </>
          ) : section === 'counter' ? (
            <AdminCounterSection realtimeTick={realtimeTick} menuTick={menuTick} />
          ) : section === 'live-orders' ? (
            <LiveOrdersSection realtimeTick={realtimeTick} />
          ) : section === 'menu' ? (
            <AdminMenuSection realtimeTick={realtimeTick} />
          ) : section === 'categories' ? (
            <AdminCategoriesSection realtimeTick={realtimeTick} />
          ) : section === 'tables' ? (
            <AdminTablesSection realtimeTick={realtimeTick} />
          ) : section === 'qr-codes' ? (
            <AdminQrCodesSection realtimeTick={realtimeTick} />
          ) : section === 'staff' ? (
            <AdminStaffSection realtimeTick={realtimeTick} />
          ) : section === 'offers' ? (
            <AdminOffersSection realtimeTick={realtimeTick} />
          ) : section === 'reports' ? (
            <AdminReportsSection realtimeTick={realtimeTick} />
          ) : section === 'subscription' ? (
            <SubscriptionSection />
          ) : (
            <AdminSettingsSection realtimeTick={realtimeTick} />
          )}
        </main>
      </div>

      <CommandPaletteModal
        isOpen={isCommandPaletteOpen}
        onClose={() => setIsCommandPaletteOpen(false)}
        recentOrders={dashboard?.recentOrders || []}
        popularItems={dashboard?.popularMenuItems || []}
        onExportCsv={handleExportOverviewExcel}
      />
    </div>
  );
}
