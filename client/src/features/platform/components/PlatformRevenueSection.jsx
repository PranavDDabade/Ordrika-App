import { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { Lock, RefreshCw } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import {
  getPlatformPayments,
  getPlatformRevenueByCafe,
  getPlatformRevenueOverview,
} from '../../../services/platformService';
import { formatPaise } from '../../../utils/currency';
import PageHeader from '../../admin/components/PageHeader';
import MetricCard from '../../admin/components/MetricCard';
import RecurringRevenueCard from './RecurringRevenueCard';

function formatYmd(date) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function defaultRange() {
  const now = new Date();
  const end = formatYmd(now);
  const startObj = new Date(now);
  startObj.setUTCDate(now.getUTCDate() - 29);
  return { startDate: formatYmd(startObj), endDate: end };
}

export default function PlatformRevenueSection({ realtimeTick = 0 }) {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'super_admin';
  const initialRange = useMemo(() => defaultRange(), []);

  const [startDate, setStartDate] = useState(initialRange.startDate);
  const [endDate, setEndDate] = useState(initialRange.endDate);
  const [groupBy, setGroupBy] = useState('day');
  const [paymentStatusFilter, setPaymentStatusFilter] = useState('');
  const [cafePage, setCafePage] = useState(1);
  const [paymentsPage, setPaymentsPage] = useState(1);

  const [revOverview, setRevOverview] = useState(null);
  const [byCafe, setByCafe] = useState({ cafes: [], pagination: { page: 1, totalPages: 1 } });
  const [paymentsRes, setPaymentsRes] = useState({
    payments: [],
    pagination: { page: 1, totalPages: 1 },
  });

  const [isLoading, setIsLoading] = useState(isSuperAdmin);
  const [error, setError] = useState('');

  const loadRevenue = useCallback(
    async ({ silent = false } = {}) => {
      if (!isSuperAdmin) return;
      if (!silent) {
        setIsLoading(true);
      }
      setError('');
      try {
        const [ov, cafesData, payData] = await Promise.all([
          getPlatformRevenueOverview({ startDate, endDate, groupBy }),
          getPlatformRevenueByCafe({ startDate, endDate, page: cafePage, limit: 10 }),
          getPlatformPayments({
            startDate,
            endDate,
            status: paymentStatusFilter || undefined,
            page: paymentsPage,
            limit: 10,
          }),
        ]);
        setRevOverview(ov);
        setByCafe(cafesData);
        setPaymentsRes(payData);
      } catch (err) {
        setError(err?.message || 'Unable to load platform revenue reports.');
      } finally {
        setIsLoading(false);
      }
    },
    [isSuperAdmin, startDate, endDate, groupBy, cafePage, paymentStatusFilter, paymentsPage]
  );

  useEffect(() => {
    if (isSuperAdmin) {
      loadRevenue();
    }
  }, [isSuperAdmin, loadRevenue]);

  useEffect(() => {
    if (isSuperAdmin && realtimeTick > 0) {
      loadRevenue({ silent: true });
    }
  }, [isSuperAdmin, realtimeTick, loadRevenue]);

  if (!isSuperAdmin) {
    return (
      <>
        <PageHeader
          title="Revenue"
          subtitle="Central payment volume and platform subscription financials."
        />
        <section
          role="alert"
          className="w-full bg-surface rounded-lg p-8 flex flex-col items-start gap-2 border border-border"
        >
          <div className="inline-flex items-center gap-2 text-primary font-heading font-semibold text-[16px]">
            <Lock className="w-4 h-4" />
            <span>Restricted to Super administrators</span>
          </div>
          <p className="font-sans text-[14px] text-muted">
            Your account has <strong>{user?.role}</strong> permissions. Central Razorpay payment
            volume and financial settlements are restricted to <code>super_admin</code> accounts.
          </p>
        </section>
      </>
    );
  }

  const vol = revOverview?.customerPaymentVolume || {
    grossCapturedPaise: 0,
    verifiedRefundedPaise: 0,
    netCapturedPaise: 0,
    capturedCount: 0,
    failedCount: 0,
    pendingCount: 0,
    authorizedCount: 0,
    byPeriod: [],
  };
  const subIncome = revOverview?.platformSubscriptionIncome || {
    paidSubscriptionIncomePaise: 0,
    paidInvoicesCount: 0,
    pendingInvoicesPaise: 0,
    failedInvoicesPaise: 0,
  };

  const chartSeries = (vol.byPeriod || []).map((row, idx, arr) => ({
    label: row.period,
    amountPaise: row.netCapturedPaise,
    secondaryText: `${row.capturedCount} settled`,
    highlighted: idx === arr.length - 1,
  }));

  return (
    <>
      <PageHeader
        title="Revenue"
        subtitle="A clear view of central customer payments and platform subscriptions."
        actionLabel="Refresh financials"
        feedbackLabel="Updated"
        disabled={isLoading}
        onAction={() => loadRevenue({ silent: false })}
      />

      <div className="w-full flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1 bg-surface rounded-sm p-1 border border-border">
          {['day', 'month'].map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => setGroupBy(mode)}
              className={`px-3 py-1 rounded-sm font-sans text-[12px] ${
                groupBy === mode ? 'bg-secondary text-primary font-semibold' : 'text-muted'
              }`}
            >
              By {mode}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 font-sans text-[12px] text-muted">
          <input
            type="date"
            value={startDate}
            max={endDate}
            aria-label="Revenue start date"
            onChange={(e) => {
              setStartDate(e.target.value);
              setCafePage(1);
              setPaymentsPage(1);
            }}
            className="bg-surface border border-border rounded-sm px-2.5 py-1 text-text text-[12px]"
          />
          <span>to</span>
          <input
            type="date"
            value={endDate}
            min={startDate}
            aria-label="Revenue end date"
            onChange={(e) => {
              setEndDate(e.target.value);
              setCafePage(1);
              setPaymentsPage(1);
            }}
            className="bg-surface border border-border rounded-sm px-2.5 py-1 text-text text-[12px]"
          />
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="w-full bg-danger/10 border border-danger/30 text-danger rounded-md px-4 py-3 flex items-center justify-between gap-3 font-sans text-[13px]"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => loadRevenue({ silent: false })}
            className="inline-flex items-center gap-1.5 font-semibold underline"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Retry
          </button>
        </div>
      )}

      <section
        aria-label="Revenue key metrics"
        className="w-full grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
      >
        <MetricCard
          label="Net captured volume"
          value={isLoading ? '...' : formatPaise(vol.netCapturedPaise)}
          trend={`${vol.capturedCount} captured payment(s)`}
          index={0}
        />
        <MetricCard
          label="Gross captured"
          value={isLoading ? '...' : formatPaise(vol.grossCapturedPaise)}
          trend={`Refunded: ${formatPaise(vol.verifiedRefundedPaise)}`}
          index={1}
        />
        <MetricCard
          label="Payment attempts"
          value={isLoading ? '...' : String(vol.capturedCount)}
          trend={`${vol.pendingCount} pending · ${vol.authorizedCount} auth · ${vol.failedCount} failed`}
          index={2}
        />
        <MetricCard
          label="Paid subscription income"
          value={isLoading ? '...' : formatPaise(subIncome.paidSubscriptionIncomePaise)}
          trend={`${subIncome.paidInvoicesCount} paid · Pending: ${formatPaise(subIncome.pendingInvoicesPaise)}`}
          index={3}
        />
      </section>

      <RecurringRevenueCard
        title="Net captured payment trend"
        summary={
          isLoading
            ? 'Loading...'
            : `${formatPaise(vol.netCapturedPaise)} net  ·  ${startDate} to ${endDate}`
        }
        rangeLabel={`Grouped by ${groupBy}`}
        series={chartSeries}
        isLoading={isLoading}
        emptyMessage="No captured Razorpay payments in this date range."
      />

      <motion.section
        aria-label="Revenue by cafe"
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, delay: 0.16 }}
        className="w-full bg-surface rounded-lg overflow-hidden"
      >
        <div className="w-full p-5 flex items-start justify-between gap-4">
          <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
            Captured payment volume by cafe
          </h2>
          <span className="font-sans text-[12px] text-muted">
            {byCafe.pagination?.total ?? byCafe.cafes.length} cafe(s)
          </span>
        </div>

        <div className="w-full overflow-x-auto">
          <div className="min-w-[640px]">
            <div className="bg-background p-3 grid grid-cols-5 gap-4">
              <span className="font-sans text-[12px] text-muted">Cafe</span>
              <span className="font-sans text-[12px] text-muted">Captured orders</span>
              <span className="font-sans text-[12px] text-muted">Gross captured</span>
              <span className="font-sans text-[12px] text-muted">Verified refunds</span>
              <span className="font-sans text-[12px] text-muted">Net captured</span>
            </div>

            {isLoading ? (
              <div className="p-8 text-center font-sans text-[14px] text-muted">
                Loading cafe revenue...
              </div>
            ) : byCafe.cafes.length === 0 ? (
              <div className="p-8 text-center font-sans text-[14px] text-muted">
                No captured cafe payments in this range.
              </div>
            ) : (
              byCafe.cafes.map((row) => (
                <div
                  key={row.cafeId}
                  className="p-4 grid grid-cols-5 gap-4 items-center border-b border-border last:border-b-0 font-sans text-[14px] text-text"
                >
                  <span>{row.cafeName}</span>
                  <span>{row.capturedCount}</span>
                  <span>{formatPaise(row.grossCapturedPaise)}</span>
                  <span>{formatPaise(row.verifiedRefundedPaise)}</span>
                  <span className="font-semibold text-primary">
                    {formatPaise(row.netCapturedPaise)}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        {(byCafe.pagination?.totalPages || 1) > 1 && (
          <div className="px-5 py-3 border-t border-border flex items-center justify-between font-sans text-[12px] text-muted">
            <span>
              Page {byCafe.pagination.page} of {byCafe.pagination.totalPages}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={cafePage <= 1}
                onClick={() => setCafePage((p) => Math.max(1, p - 1))}
                className="px-3 py-1 rounded-sm bg-background text-text disabled:opacity-40"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={cafePage >= byCafe.pagination.totalPages}
                onClick={() => setCafePage((p) => p + 1)}
                className="px-3 py-1 rounded-sm bg-background text-text disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </motion.section>

      <motion.section
        aria-label="Central Razorpay payments"
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, delay: 0.2 }}
        className="w-full bg-surface rounded-lg overflow-hidden"
      >
        <div className="w-full p-5 flex flex-wrap items-center justify-between gap-4">
          <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
            Central Razorpay transactions
          </h2>
          <select
            value={paymentStatusFilter}
            onChange={(e) => {
              setPaymentStatusFilter(e.target.value);
              setPaymentsPage(1);
            }}
            aria-label="Filter payments by status"
            className="bg-background border border-border rounded-sm px-3 py-1 font-sans text-[12px] text-text"
          >
            <option value="">All statuses</option>
            <option value="captured">Captured</option>
            <option value="pending">Pending</option>
            <option value="created">Created</option>
            <option value="authorized">Authorized</option>
            <option value="failed">Failed</option>
            <option value="refunded">Refunded</option>
            <option value="partially_refunded">Partially refunded</option>
          </select>
        </div>

        <div className="w-full overflow-x-auto">
          <div className="min-w-[680px]">
            <div className="bg-background p-3 grid grid-cols-5 gap-4">
              <span className="font-sans text-[12px] text-muted">Order &amp; cafe</span>
              <span className="font-sans text-[12px] text-muted">Provider IDs</span>
              <span className="font-sans text-[12px] text-muted">Amount</span>
              <span className="font-sans text-[12px] text-muted">Status</span>
              <span className="font-sans text-[12px] text-muted">Refunded</span>
            </div>

            {isLoading ? (
              <div className="p-8 text-center font-sans text-[14px] text-muted">
                Loading transactions...
              </div>
            ) : paymentsRes.payments.length === 0 ? (
              <div className="p-8 text-center font-sans text-[14px] text-muted">
                No transactions match the current filters.
              </div>
            ) : (
              paymentsRes.payments.map((p) => (
                <div
                  key={p.id}
                  className="p-4 grid grid-cols-5 gap-4 items-center border-b border-border last:border-b-0 font-sans text-[13px] text-text"
                >
                  <div>
                    <span className="font-medium">#{p.orderNumber}</span>
                    <span className="block text-[11px] text-muted">{p.cafeName || '—'}</span>
                  </div>
                  <div className="font-mono text-[11px] text-muted truncate">
                    {p.providerPaymentId || p.providerOrderId || '—'}
                  </div>
                  <span>{formatPaise(p.amountPaise)}</span>
                  <span>{p.status}</span>
                  <span>{formatPaise(p.refundedAmountPaise || 0)}</span>
                </div>
              ))
            )}
          </div>
        </div>

        {(paymentsRes.pagination?.totalPages || 1) > 1 && (
          <div className="px-5 py-3 border-t border-border flex items-center justify-between font-sans text-[12px] text-muted">
            <span>
              Page {paymentsRes.pagination.page} of {paymentsRes.pagination.totalPages}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={paymentsPage <= 1}
                onClick={() => setPaymentsPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1 rounded-sm bg-background text-text disabled:opacity-40"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={paymentsPage >= paymentsRes.pagination.totalPages}
                onClick={() => setPaymentsPage((p) => p + 1)}
                className="px-3 py-1 rounded-sm bg-background text-text disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </motion.section>
    </>
  );
}
