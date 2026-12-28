import { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { RefreshCw } from 'lucide-react';
import PageHeader from './PageHeader';
import MetricCard from './MetricCard';
import CustomerFeedbackCard from './CustomerFeedbackCard';
import {
  downloadAdminOverviewCsv,
  downloadTaxInvoicesCsv,
  downloadAdminOverviewExcel,
  getAdminOrdersReport,
  getAdminPopularItemsReport,
  getAdminReportsOverview,
} from '../../../services/adminService';
import { formatPaise } from '../../../utils/currency';
import { ORDER_TYPE_NAMES } from '../../../utils/orderDisplay';
import { useAuth } from '../../../context/AuthContext';
import { useSubscription } from '../../../context/SubscriptionContext';
import { hasFeature } from '../../../utils/subscriptionFormat';

function formatYmd(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getPresetRange(presetId) {
  const now = new Date();
  const end = formatYmd(now);
  if (presetId === 'last-7-days') {
    const startObj = new Date(now);
    startObj.setDate(now.getDate() - 6);
    return { startDate: formatYmd(startObj), endDate: end, badge: 'Last 7 days' };
  }
  if (presetId === 'this-month') {
    const startObj = new Date(now.getFullYear(), now.getMonth(), 1);
    return { startDate: formatYmd(startObj), endDate: end, badge: 'This month' };
  }
  const startObj = new Date(now);
  startObj.setDate(now.getDate() - 29);
  return { startDate: formatYmd(startObj), endDate: end, badge: 'Last 30 days' };
}

const orderTypeLabel = (orderType) => ORDER_TYPE_NAMES[orderType] || 'Table';

export default function AdminReportsSection({ realtimeTick = 0 }) {
  const { token } = useAuth();
  const { access } = useSubscription();
  // The server enforces this too; asking only when allowed keeps the other reports working
  const canSeePopularItems = hasFeature(access, 'analytics', 'advanced');
  const [presetId, setPresetId] = useState('last-30-days');
  const presetRange = useMemo(() => getPresetRange(presetId), [presetId]);

  const [startDate, setStartDate] = useState(presetRange.startDate);
  const [endDate, setEndDate] = useState(presetRange.endDate);

  const [overview, setOverview] = useState(null);
  const [ordersReport, setOrdersReport] = useState(null);
  const [popularItems, setPopularItems] = useState([]);

  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [exportError, setExportError] = useState('');

  const selectPreset = (nextPresetId) => {
    setPresetId(nextPresetId);
    const nextRange = getPresetRange(nextPresetId);
    setStartDate(nextRange.startDate);
    setEndDate(nextRange.endDate);
  };

  const loadReports = useCallback(
    async ({ silent = false } = {}) => {
      if (!silent) {
        setIsLoading(true);
      }
      setError('');
      try {
        const [ov, ordRep, popRep] = await Promise.all([
          getAdminReportsOverview({ startDate, endDate }),
          getAdminOrdersReport({ startDate, endDate }),
          canSeePopularItems ? getAdminPopularItemsReport({ startDate, endDate, limit: 5 }) : null,
        ]);
        setOverview(ov);
        setOrdersReport(ordRep);
        setPopularItems(popRep?.items || []);
      } catch (err) {
        setError(err?.message || 'Unable to load reports.');
      } finally {
        setIsLoading(false);
      }
    },
    [startDate, endDate, canSeePopularItems]
  );

  useEffect(() => {
    loadReports();
  }, [loadReports]);

  useEffect(() => {
    if (realtimeTick > 0) {
      loadReports({ silent: true });
    }
  }, [realtimeTick, loadReports]);

  const handleExportExcel = async () => {
    setExportError('');
    try {
      await downloadAdminOverviewExcel({ token, startDate, endDate });
      return true;
    } catch (err) {
      setExportError(err?.message || 'Unable to export Excel report.');
      return false;
    }
  };

  const handleExportInvoices = async () => {
    setExportError('');
    try {
      await downloadTaxInvoicesCsv({ token, startDate, endDate });
    } catch (err) {
      setExportError(err?.message || 'Unable to export tax invoices.');
    }
  };

  const handleExportCsv = async () => {
    setExportError('');
    try {
      await downloadAdminOverviewCsv({ token, startDate, endDate });
      return true;
    } catch (err) {
      setExportError(err?.message || 'Unable to export CSV report.');
      return false;
    }
  };

  const summary = overview?.summary || {
    netSalesPaise: 0,
    ordersCount: 0,
    averageOrderValuePaise: 0,
  };

  const salesByCategory = overview?.salesByCategory || [];
  const totalCategoryGrossPaise = salesByCategory.reduce(
    (sum, r) => sum + Number(r.grossSalesPaise || 0),
    0
  );
  const dailyBreakdown = overview?.dailyBreakdown || [];

  const salesByOrderType = overview?.salesByOrderType || [];
  const tableUtil = ordersReport?.tableUtilization || {
    occupiedTables: 0,
    totalTables: 0,
  };

  return (
    <>
      <PageHeader
        title="Reports"
        subtitle="Turn everyday orders into better business decisions."
        actionLabel="Export Excel"
        feedbackLabel="Excel exported"
        disabled={isLoading}
        onAction={handleExportExcel}
      />

      <div className="w-full flex flex-wrap items-center gap-3">
        {[
          { id: 'last-7-days', label: 'Last 7 days' },
          { id: 'this-month', label: 'This month' },
          { id: 'last-30-days', label: 'Last 30 days' },
        ].map((item) => {
          const active = item.id === presetId;
          return (
            <motion.button
              key={item.id}
              type="button"
              onClick={() => selectPreset(item.id)}
              whileHover={{ scale: 1.03 }}
              whileTap={{ scale: 0.96 }}
              transition={{ duration: 0.14 }}
              className={`px-3 py-1 rounded-sm font-sans font-normal text-[12px] leading-[18px] whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                active ? 'bg-secondary text-primary' : 'bg-surface text-text'
              }`}
            >
              {item.label}
            </motion.button>
          );
        })}

        <div className="flex flex-wrap items-center gap-2 font-sans text-[12px] text-muted">
          <input
            type="date"
            value={startDate}
            max={endDate}
            aria-label="Start date"
            onChange={(e) => {
              setPresetId('custom');
              setStartDate(e.target.value);
            }}
            className="bg-surface border border-border rounded-sm px-2 py-1 text-text text-[12px]"
          />
          <span>to</span>
          <input
            type="date"
            value={endDate}
            min={startDate}
            aria-label="End date"
            onChange={(e) => {
              setPresetId('custom');
              setEndDate(e.target.value);
            }}
            className="bg-surface border border-border rounded-sm px-2 py-1 text-text text-[12px]"
          />
          {overview?.timezone && <span>· {overview.timezone}</span>}
          <button
            type="button"
            disabled={isLoading}
            onClick={handleExportCsv}
            className="ml-auto px-3 py-1 rounded-sm border border-border bg-surface text-text font-sans text-[12px] hover:bg-background disabled:opacity-60 transition-colors"
          >
            Export CSV
          </button>
          <button
            type="button"
            disabled={isLoading}
            onClick={handleExportInvoices}
            className="px-3 py-1 rounded-sm border border-border bg-surface text-text font-sans text-[12px] hover:bg-background disabled:opacity-60 transition-colors"
          >
            Export tax invoices
          </button>
        </div>
      </div>

      {(error || exportError) && (
        <div
          role="alert"
          className="w-full bg-danger/10 border border-danger/30 text-danger rounded-md px-4 py-3 flex items-center justify-between gap-3 font-sans text-[13px]"
        >
          <span>{error || exportError}</span>
          {error && (
            <button
              type="button"
              onClick={() => loadReports({ silent: false })}
              className="inline-flex items-center gap-1.5 font-semibold underline"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Retry
            </button>
          )}
        </div>
      )}

      <section
        aria-label="Report summary metrics"
        className="w-full grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
      >
        <MetricCard
          label="Net sales"
          value={isLoading ? '...' : formatPaise(summary.netSalesPaise)}
          trend={
            summary.refundedPaise > 0
              ? `${formatPaise(summary.grossSalesPaise)} sold − ${formatPaise(summary.refundedPaise)} refunded (${summary.refundedOrdersCount})`
              : 'Paid orders, nothing refunded'
          }
          index={0}
        />
        <MetricCard
          label="Eligible orders"
          value={isLoading ? '...' : String(summary.ordersCount)}
          trend={
            salesByOrderType.map((row) => `${row.ordersCount} ${orderTypeLabel(row.orderType).toLowerCase()}`).join(' · ') ||
            'Paid orders'
          }
          index={1}
        />
        <MetricCard
          label="Average order"
          value={isLoading ? '...' : formatPaise(summary.averageOrderValuePaise)}
          trend="Across settled revenue"
          index={2}
        />
        <MetricCard
          label="Table occupancy"
          value={
            isLoading
              ? '...'
              : `${tableUtil.occupiedTables} / ${tableUtil.totalTables}`
          }
          trend={
            popularItems[0]
              ? `Top: ${popularItems[0].name} (${popularItems[0].unitsSold})`
              : 'Current floor utilization'
          }
          index={3}
        />
      </section>

      <CustomerFeedbackCard />

      <motion.section
        aria-label="Sales by order type"
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, delay: 0.04 }}
        className="w-full bg-surface rounded-lg overflow-hidden"
      >
        <div className="w-full p-5 flex items-start justify-between gap-4">
          <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
            Sales by order type
          </h2>
          <span className="font-sans font-normal text-[12px] leading-[18px] text-muted whitespace-nowrap">
            Paid orders
          </span>
        </div>

        <div className="w-full overflow-x-auto">
          <div className="min-w-[540px]">
            <div className="bg-background p-3 grid grid-cols-4 gap-4 font-sans font-normal text-[12px] leading-[18px] text-muted">
              <span>Order type</span>
              <span>Orders</span>
              <span>Net sales</span>
              <span>Share</span>
            </div>

            {isLoading ? (
              <div className="p-8 text-center font-sans text-[14px] text-muted">
                Loading order types...
              </div>
            ) : (
              salesByOrderType.map((row) => (
                <div
                  key={row.orderType}
                  className="p-4 grid grid-cols-4 gap-4 items-center border-b border-border last:border-b-0 font-sans font-normal text-[14px] leading-[22px] text-text hover:bg-background/40 transition-colors"
                >
                  <span>{orderTypeLabel(row.orderType)}</span>
                  <span>{row.ordersCount}</span>
                  <span>{formatPaise(row.netSalesPaise)}</span>
                  <span>
                    {summary.netSalesPaise > 0
                      ? ((row.netSalesPaise / summary.netSalesPaise) * 100).toFixed(1)
                      : '0.0'}
                    %
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </motion.section>

      <motion.section
        aria-label="Sales by category"
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, delay: 0.08 }}
        className="w-full bg-surface rounded-lg overflow-hidden"
      >
        <div className="w-full p-5 flex items-start justify-between gap-4">
          <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
            Sales by category
          </h2>
          <span className="font-sans font-normal text-[12px] leading-[18px] text-muted whitespace-nowrap">
            {startDate} – {endDate}
          </span>
        </div>

        <div className="w-full overflow-x-auto">
          <div className="min-w-[540px]">
            <div className="bg-background p-3 grid grid-cols-4 gap-4">
              <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                Category
              </span>
              <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                Units sold
              </span>
              <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                Gross sales
              </span>
              <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                Share
              </span>
            </div>

            {isLoading ? (
              <div className="p-8 text-center font-sans text-[14px] text-muted">
                Loading category report...
              </div>
            ) : salesByCategory.length === 0 ? (
              <div className="p-8 text-center font-sans text-[14px] text-muted">
                No eligible category sales in this date range.
              </div>
            ) : (
              salesByCategory.map((row) => {
                const sharePct =
                  totalCategoryGrossPaise > 0
                    ? ((row.grossSalesPaise / totalCategoryGrossPaise) * 100).toFixed(1)
                    : '0.0';
                return (
                  <div
                    key={row.categoryId || row.categoryName}
                    className="p-4 grid grid-cols-4 gap-4 items-center border-b border-border last:border-b-0 font-sans font-normal text-[14px] leading-[22px] text-text hover:bg-background/40 transition-colors"
                  >
                    <span>{row.categoryName}</span>
                    <span>{row.unitsSold}</span>
                    <span>{formatPaise(row.grossSalesPaise)}</span>
                    <span>{sharePct}%</span>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </motion.section>

      <motion.section
        aria-label="Daily performance"
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, delay: 0.12 }}
        className="w-full bg-surface rounded-lg overflow-hidden"
      >
        <div className="w-full p-5 flex items-start justify-between gap-4">
          <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
            Daily performance
          </h2>
          <span className="font-sans font-normal text-[12px] leading-[18px] text-muted whitespace-nowrap">
            {dailyBreakdown.length} active day(s)
          </span>
        </div>

        <div className="w-full overflow-x-auto">
          <div className="min-w-[540px]">
            <div className="bg-background p-3 grid grid-cols-4 gap-4">
              <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                Date
              </span>
              <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                Orders
              </span>
              <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                Net sales
              </span>
              <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                Avg. order
              </span>
            </div>

            {isLoading ? (
              <div className="p-8 text-center font-sans text-[14px] text-muted">
                Loading daily breakdown...
              </div>
            ) : dailyBreakdown.length === 0 ? (
              <div className="p-8 text-center font-sans text-[14px] text-muted">
                No eligible orders recorded in this date range.
              </div>
            ) : (
              dailyBreakdown.map((row) => {
                const avgPaise =
                  row.ordersCount > 0
                    ? Math.round(row.netSalesPaise / row.ordersCount)
                    : 0;
                return (
                  <div
                    key={row.date}
                    className="p-4 grid grid-cols-4 gap-4 items-center border-b border-border last:border-b-0 font-sans font-normal text-[14px] leading-[22px] text-text hover:bg-background/40 transition-colors"
                  >
                    <span>{row.date}</span>
                    <span>{row.ordersCount}</span>
                    <span className="flex flex-col">
                      {formatPaise(row.netSalesPaise)}
                      {row.refundedPaise > 0 && (
                        <span className="text-[12px] leading-[18px] text-danger">
                          after {formatPaise(row.refundedPaise)} refunded
                        </span>
                      )}
                    </span>
                    <span>{formatPaise(avgPaise)}</span>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </motion.section>
    </>
  );
}
