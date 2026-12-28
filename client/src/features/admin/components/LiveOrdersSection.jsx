import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import UpiChecksPanel from '../../../components/staff/UpiChecksPanel.jsx';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown, RefreshCw, Search, X } from 'lucide-react';
import PageHeader from './PageHeader';
import MetricCard from './MetricCard';
import {
  formatOrderStatusLabel,
  getAdminOrderDetails,
  getAdminOrders,
  getAdminOrderStats,
  recordAdminCounterRefund,
  refundAdminOrder,
  updateAdminOrderStatus,
} from '../../../services/adminService';
import PaymentMethodButtons, {
  PAYMENT_METHOD_NAMES,
} from '../../../components/staff/PaymentMethodButtons.jsx';
import OrderNote from '../../../shared/components/OrderNote.jsx';
import GroupBillModal from './GroupBillModal.jsx';
import TableOrderCards from './TableOrderCards';
import { formatPaise } from '../../../utils/currency';
import { DeleteOrderGuest } from './PrivacyPanel';
import OrderRefundPanel from './OrderRefundPanel';
import { useAuth } from '../../../context/AuthContext';
import PrintBillButton from '../../../components/staff/PrintBillButton.jsx';
import { describeOrderBill } from '../../../utils/orderDisplay.js';
import { groupOrdersByBill } from '../../../utils/orderGroups.js';

const REFUND_LABELS = {
  pending: 'Refund in progress',
  processed: 'Refunded',
  failed: 'Refund failed',
};

/** Counter money is given back by staff, so "in progress" would be wrong until they do it. */
function refundLabel(order) {
  if (order?.refundStatus === 'pending' && isRefundToGive(order)) return 'Refund to give';
  return REFUND_LABELS[order?.refundStatus] || '';
}

function isRefundToGive(order) {
  return (
    ['cancelled', 'rejected'].includes(order?.status) &&
    order.paymentMethod === 'pay_at_counter' &&
    order.paymentStatus === 'Paid'
  );
}

const NOT_COLLECTED_VALUE = 'not_collected';

function padTwo(num) {
  return String(num ?? 0).padStart(2, '0');
}

function formatShortTime(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function formatPaymentMethodLabel(method) {
  if (method === 'razorpay') return 'Razorpay';
  if (method === 'pay_at_counter') return 'Pay at counter';
  return method || '—';
}

const ORDER_ACTION_REASONS = Object.freeze([
  'Item or ingredient out of stock',
  'Kitchen is too busy right now',
  'Customer requested cancellation',
  'Payment issue or unverified UPI',
  'Kitchen closing / outside service hours',
]);

const CUSTOM_REASON_VALUE = '__custom__';

const STATUS_TABS = [
  { id: 'tables', label: 'Active orders' },
  { id: 'all', label: 'All orders' },
  { id: 'new', label: 'New' },
  { id: 'accepted', label: 'Accepted' },
  { id: 'preparing', label: 'Preparing' },
  { id: 'ready', label: 'Ready' },
  { id: 'served', label: 'Served' },
  { id: 'completed', label: 'Completed' },
  { id: 'cancelled', label: 'Cancelled' },
  { id: 'rejected', label: 'Rejected' },
];

export default function LiveOrdersSection({ realtimeTick = 0 }) {
  const { user } = useAuth();
  const [orders, setOrders] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 15, total: 0, totalPages: 1 });
  const [stats, setStats] = useState({ byStatus: {}, byPaymentStatus: {} });

  const [activeStatus, setActiveStatus] = useState('tables');
  const byTable = activeStatus === 'tables';
  const [paymentStatusFilter, setPaymentStatusFilter] = useState('');
  const [paymentMethodFilter, setPaymentMethodFilter] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [page, setPage] = useState(1);

  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [updatingOrderNum, setUpdatingOrderNum] = useState(null);

  const [selectedOrder, setSelectedOrder] = useState(null);
  const [isLoadingDetails, setIsLoadingDetails] = useState(false);
  const [billPartyId, setBillPartyId] = useState('');
  // Groups in the list whose separate orders are shown
  const [openGroups, setOpenGroups] = useState([]);

  // Confirmation + required reason modal for cancel / reject / complete
  const [confirmState, setConfirmState] = useState(null); // { orderNumber, nextStatus, selectedReason, reason }

  const loadData = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setIsLoading(true);
    }
    setError('');
    try {
      const cleanSearch = searchInput.trim().replace(/^#/, '');
      const [ordersRes, statsRes] = await Promise.all([
        getAdminOrders({
          status: byTable ? 'active' : activeStatus === 'all' ? undefined : activeStatus,
          paymentStatus: paymentStatusFilter || undefined,
          paymentMethod: paymentMethodFilter || undefined,
          search: cleanSearch || undefined,
          // Every open order at once, so each table card is complete
          page: byTable ? 1 : page,
          limit: byTable ? 100 : 15,
          sort: byTable ? 'oldest' : 'newest',
        }),
        getAdminOrderStats(),
      ]);
      setOrders(ordersRes.orders);
      setPagination(ordersRes.pagination);
      setStats(statsRes);
    } catch (err) {
      setError(err?.message || 'Unable to load orders.');
    } finally {
      setIsLoading(false);
    }
  }, [activeStatus, byTable, paymentMethodFilter, paymentStatusFilter, searchInput, page]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (realtimeTick > 0) {
      loadData({ silent: true });
    }
  }, [realtimeTick, loadData]);

  const byStatus = stats.byStatus || {};
  const activeCount =
    (byStatus.new || 0) +
    (byStatus.accepted || 0) +
    (byStatus.preparing || 0) +
    (byStatus.ready || 0) +
    (byStatus.served || 0);
  const totalOrdersAll = Object.values(byStatus).reduce((sum, n) => sum + Number(n || 0), 0);

  const tabsWithCounts = useMemo(
    () =>
      STATUS_TABS.map((tab) => ({
        ...tab,
        count:
          tab.id === 'all' ? totalOrdersAll : tab.id === 'tables' ? activeCount : byStatus[tab.id] || 0,
      })),
    [byStatus, totalOrdersAll, activeCount]
  );

  const handleOpenDetails = async (orderNumber) => {
    setIsLoadingDetails(true);
    setActionError('');
    try {
      const fresh = await getAdminOrderDetails(orderNumber);
      setSelectedOrder(fresh);
    } catch (err) {
      setActionError(err?.message || 'Unable to load order details.');
    } finally {
      setIsLoadingDetails(false);
    }
  };

  const confirmOrder = confirmState
    ? [selectedOrder, ...orders].find((o) => o?.orderNumber === confirmState.orderNumber)
    : null;
  const isCancellingPaid =
    ['cancelled', 'rejected'].includes(confirmState?.nextStatus) &&
    confirmOrder?.paymentStatus === 'Paid';
  const willRefund = isCancellingPaid && confirmOrder.paymentMethod === 'razorpay';
  const needsSettlement =
    confirmState?.nextStatus === 'completed' &&
    confirmOrder?.paymentMethod === 'pay_at_counter' &&
    confirmOrder?.paymentStatus === 'Pending';

  const handleExecuteStatusTransition = async (event) => {
    if (event) event.preventDefault();
    if (!confirmState) return;
    const { orderNumber, nextStatus, selectedReason = '', reason = '', settlement = '' } = confirmState;
    const isTermination = nextStatus === 'cancelled' || nextStatus === 'rejected';
    const manualReason = String(reason || '').trim();

    let resolvedReason = '';
    if (isTermination) {
      if (selectedReason === CUSTOM_REASON_VALUE) {
        resolvedReason = manualReason;
      } else if (selectedReason) {
        resolvedReason = manualReason ? `${selectedReason} — ${manualReason}` : selectedReason;
      } else {
        resolvedReason = manualReason;
      }

      if (!resolvedReason) {
        setActionError(`Please select or enter a reason to mark order #${orderNumber} as ${nextStatus}.`);
        return;
      }
    }

    let payment;
    if (needsSettlement) {
      if (!settlement) {
        setActionError('Choose how the guest paid, or that the payment was not collected.');
        return;
      }
      if (settlement === NOT_COLLECTED_VALUE) {
        if (manualReason.length < 3) {
          setActionError('Give a reason for closing this order without payment.');
          return;
        }
        resolvedReason = manualReason;
        payment = { notCollected: true };
      } else {
        payment = { paymentCollected: true, paymentMethod: settlement };
      }
    }

    setUpdatingOrderNum(orderNumber);
    setActionError('');
    try {
      const res = await updateAdminOrderStatus(orderNumber, {
        status: nextStatus,
        reason: resolvedReason.slice(0, 250),
        payment,
      });
      setConfirmState(null);
      if (selectedOrder && selectedOrder.orderNumber === orderNumber && res?.order) {
        setSelectedOrder(res.order);
      }
      await loadData({ silent: true });
    } catch (err) {
      setActionError(err?.message || 'Unable to update order status.');
    } finally {
      setUpdatingOrderNum(null);
    }
  };

  const handleCounterRefund = async (orderNumber, method) => {
    setUpdatingOrderNum(orderNumber);
    setActionError('');
    try {
      setSelectedOrder(await recordAdminCounterRefund(orderNumber, method));
      await loadData({ silent: true });
    } catch (err) {
      setActionError(err?.message || 'Unable to record this refund.');
    } finally {
      setUpdatingOrderNum(null);
    }
  };

  const handleRetryRefund = async (orderNumber) => {
    setUpdatingOrderNum(orderNumber);
    setActionError('');
    try {
      const order = await refundAdminOrder(orderNumber);
      setSelectedOrder(order);
      if (order?.refundStatus === 'failed') {
        setActionError('Razorpay did not accept the refund. Check your Razorpay balance and retry.');
      }
      await loadData({ silent: true });
    } catch (err) {
      setActionError(err?.message || 'Unable to refund this order.');
    } finally {
      setUpdatingOrderNum(null);
    }
  };


  return (
    <>
      <PageHeader
        title="Live orders"
        subtitle="Manage every order, from first tap to final plate."
        actionLabel="Refresh orders"
        feedbackLabel="Updated"
        onAction={() => loadData({ silent: false })}
      />

      <UpiChecksPanel area="admin" refreshKey={realtimeTick} className="max-w-[880px]" />

      <section
        aria-label="Live order summary"
        className="w-full grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-4"
      >
        <MetricCard
          compact
          label="Active orders"
          value={padTwo(activeCount)}
          trend={`${byStatus.served || 0} served awaiting completion`}
          index={0}
        />
        <MetricCard
          compact
          label="New"
          value={padTwo(byStatus.new || 0)}
          trend="Awaiting kitchen acceptance"
          index={1}
        />
        <MetricCard
          compact
          label="In kitchen"
          value={padTwo((byStatus.accepted || 0) + (byStatus.preparing || 0))}
          trend={`${byStatus.accepted || 0} accepted · ${byStatus.preparing || 0} preparing`}
          index={2}
        />
        <MetricCard
          compact
          label="Ready to serve"
          value={padTwo(byStatus.ready || 0)}
          trend="Waiter pickup queue"
          index={3}
        />
      </section>

      <div className="w-full flex flex-col gap-3">
        <div
          role="tablist"
          aria-label="Filter orders by status"
          className="w-full flex flex-wrap items-center gap-2"
        >
          {tabsWithCounts.map((filter) => {
            const isActive = filter.id === activeStatus;
            return (
              <motion.button
                key={filter.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => {
                  setActiveStatus(filter.id);
                  setPage(1);
                }}
                whileHover={{ scale: 1.03 }}
                whileTap={{ scale: 0.96 }}
                transition={{ duration: 0.14 }}
                className={`px-3 py-1 rounded-sm font-sans font-normal text-[12px] leading-[18px] whitespace-nowrap transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                  isActive ? 'bg-secondary text-primary' : 'bg-warning text-text'
                }`}
              >
                {filter.label} {filter.count}
              </motion.button>
            );
          })}
        </div>

        <div className="w-full flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[200px] max-w-[280px]">
            <Search className="w-3.5 h-3.5 text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              inputMode="numeric"
              value={searchInput}
              onChange={(e) => {
                setSearchInput(e.target.value);
                setPage(1);
              }}
              placeholder="Search order # (e.g. 1046)"
              aria-label="Search by order number"
              className="w-full bg-surface border border-border rounded-md pl-8 pr-3 py-1.5 font-sans text-[13px] text-text placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-primary"
            />
          </div>

          <select
            value={paymentStatusFilter}
            onChange={(e) => {
              setPaymentStatusFilter(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by payment status"
            className="bg-surface border border-border rounded-md px-3 py-1.5 font-sans text-[13px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
          >
            <option value="">All payment statuses</option>
            <option value="Paid">Paid</option>
            <option value="Pending">Pending</option>
            <option value="Failed">Failed</option>
            <option value="Refunded">Refunded</option>
            <option value="Partially refunded">Partially refunded</option>
            <option value="Not collected">Not collected</option>
          </select>

          <select
            value={paymentMethodFilter}
            onChange={(e) => {
              setPaymentMethodFilter(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by payment method"
            className="bg-surface border border-border rounded-md px-3 py-1.5 font-sans text-[13px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
          >
            <option value="">All payment methods</option>
            <option value="pay_at_counter">Pay at counter</option>
            <option value="razorpay">Razorpay</option>
          </select>
        </div>
      </div>

      {(error || actionError) && (
        <div
          role="alert"
          className="w-full bg-danger/10 border border-danger/30 text-danger rounded-md px-4 py-3 flex items-center justify-between gap-3 font-sans text-[13px]"
        >
          <span>{error || actionError}</span>
          {error && (
            <button
              type="button"
              onClick={() => loadData({ silent: false })}
              className="inline-flex items-center gap-1.5 font-semibold underline"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Retry
            </button>
          )}
        </div>
      )}

      <motion.section
        aria-label="Incoming and active orders"
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24 }}
        className="w-full bg-surface rounded-lg overflow-hidden"
      >
        <div className="w-full p-5 flex items-start justify-between gap-4">
          <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
            Incoming &amp; active orders
          </h2>
          <button
            type="button"
            onClick={() => {
              setActiveStatus('all');
              setPaymentMethodFilter('');
              setPaymentStatusFilter('');
              setSearchInput('');
              setPage(1);
            }}
            className="font-sans font-normal text-[12px] leading-[18px] text-primary hover:underline whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
          >
            View all
          </button>
        </div>

        {byTable ? (
          <TableOrderCards
            orders={orders}
            isLoading={isLoading}
            busyOrderNumber={updatingOrderNum}
            onView={(order) => handleOpenDetails(order.orderNumber)}
            onViewBill={setBillPartyId}
            onComplete={(order) =>
              setConfirmState({ orderNumber: order.orderNumber, nextStatus: 'completed', reason: '' })
            }
          />
        ) : (
        <div className="w-full overflow-x-auto">
          <div className="min-w-[780px]">
            <div className="bg-background p-3 grid grid-cols-6 gap-4">
              <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                Orders / time
              </span>
              <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                Table / type
              </span>
              <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                Items
              </span>
              <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                Total bill
              </span>
              <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                Status
              </span>
              <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                Action
              </span>
            </div>

            {isLoading ? (
              <div className="p-8 text-center font-sans text-[14px] text-muted">
                Loading orders...
              </div>
            ) : orders.length === 0 ? (
              <div className="p-8 text-center font-sans text-[14px] text-muted">
                No orders match the current filters.
              </div>
            ) : (
              groupOrdersByBill(orders).map((bill) => {
                const isSingle = bill.orders.length === 1;
                const isOpen = !isSingle && openGroups.includes(bill.key);
                const itemCount = bill.items.reduce((sum, it) => sum + Number(it.quantity || 0), 0);
                const refunds = bill.orders.filter((o) => ['pending', 'failed'].includes(o.refundStatus));
                const orderActions = (order) => (
                  <>
                    {order.status === 'served' && (
                      <button
                        type="button"
                        disabled={updatingOrderNum === order.orderNumber}
                        onClick={() =>
                          setConfirmState({
                            orderNumber: order.orderNumber,
                            nextStatus: 'completed',
                            reason: '',
                          })
                        }
                        className="font-sans font-semibold text-[13px] text-primary hover:underline disabled:opacity-50"
                      >
                        {updatingOrderNum === order.orderNumber ? 'Saving...' : 'Complete'}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isLoadingDetails}
                      onClick={() => handleOpenDetails(order.orderNumber)}
                      className="font-sans font-normal text-[14px] leading-[22px] text-text hover:text-primary hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
                    >
                      View order
                    </button>
                  </>
                );
                return (
                  <Fragment key={bill.key}>
                    <div className="p-4 grid grid-cols-6 gap-4 items-center border-b border-border last:border-b-0 font-sans font-normal text-[14px] leading-[22px] text-text hover:bg-background/40 transition-colors">
                      <span>
                        {bill.orders.map((o) => `#${o.orderNumber}`).join(', ')} · {formatShortTime(bill.orders[0].createdAt)}
                      </span>
                      <span>{describeOrderBill(bill.orders[0])}</span>
                      <span>
                        {itemCount} {itemCount === 1 ? 'item' : 'items'}
                      </span>
                      <div className="flex flex-col">
                        <span className="font-semibold">{formatPaise(bill.totalPaise)}</span>
                        <span className="text-[11px] leading-[16px] text-muted">
                          {bill.usesGroupBill
                            ? bill.unpaidPaise > 0
                              ? `${formatPaise(bill.unpaidPaise)} unpaid`
                              : 'Paid'
                            : [
                                ...new Set(
                                  bill.orders.map(
                                    (o) => `${formatPaymentMethodLabel(o.paymentMethod)} · ${o.paymentStatus}`
                                  )
                                ),
                              ].join(', ')}
                          {bill.usesGroupBill && bill.billOrderCount > 1 && ` · ${bill.billOrderCount} orders on this bill`}
                          {refunds.map((o) => (
                            <span key={o.id} className="text-danger font-semibold">
                              {' '}
                              · {refundLabel(o)}
                              {!isSingle && ` #${o.orderNumber}`}
                            </span>
                          ))}
                          {bill.usesGroupBill &&
                            bill.awaitingOnline.map((o) => (
                              <span key={o.id} className="text-danger">
                                {' '}
                                · #{o.orderNumber} ({formatPaise(o.totalPaise)}) waiting for online payment
                              </span>
                            ))}
                        </span>
                      </div>
                      <span>
                        {bill.statuses
                          .map(([status, n]) => `${bill.statuses.length > 1 ? `${n} ` : ''}${formatOrderStatusLabel(status)}`)
                          .join(', ')}
                      </span>
                      <div className="flex flex-wrap items-center gap-3">
                        {isSingle && orderActions(bill.orders[0])}
                        {bill.partyId && (
                          <button
                            type="button"
                            onClick={() => setBillPartyId(bill.partyId)}
                            aria-label={`View bill for ${bill.place}, ${bill.name}`}
                            className="font-sans font-semibold text-[13px] text-primary hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
                          >
                            View bill
                          </button>
                        )}
                        {!isSingle && (
                          <button
                            type="button"
                            aria-expanded={isOpen}
                            aria-label={`${isOpen ? 'Hide' : 'Show'} orders for ${bill.place}, ${bill.name}`}
                            onClick={() =>
                              setOpenGroups((keys) =>
                                isOpen ? keys.filter((key) => key !== bill.key) : [...keys, bill.key]
                              )
                            }
                            className="font-sans text-[13px] text-text hover:text-primary hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
                          >
                            {isOpen ? 'Hide' : 'Show'} {bill.orders.length} orders
                          </button>
                        )}
                      </div>
                    </div>
                    {isOpen &&
                      bill.orders.map((order) => (
                        <div
                          key={order.id}
                          className="px-4 py-2.5 grid grid-cols-6 gap-4 items-center border-b border-border bg-background/60 font-sans text-[13px] leading-[20px] text-text"
                        >
                          <span>
                            #{order.orderNumber} · {formatShortTime(order.createdAt)}
                          </span>
                          <span className="col-span-2">
                            {(order.items || []).map((it) => `${it.quantity}× ${it.name}`).join(', ')}
                          </span>
                          <span className="text-[11px] leading-[16px] text-muted">
                            {formatPaymentMethodLabel(order.paymentMethod)} · {order.paymentStatus}
                          </span>
                          <span>{formatOrderStatusLabel(order.status)}</span>
                          <div className="flex flex-wrap items-center gap-3">{orderActions(order)}</div>
                        </div>
                      ))}
                  </Fragment>
                );
              })
            )}
          </div>
        </div>

        )}

        {!byTable && pagination.totalPages > 1 && (
          <div className="px-5 py-3 border-t border-border flex items-center justify-between font-sans text-[12px] text-muted">
            <span>
              Page {pagination.page} of {pagination.totalPages} · {pagination.total} total orders
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={pagination.page <= 1 || isLoading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1 rounded-sm bg-background text-text disabled:opacity-40"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={pagination.page >= pagination.totalPages || isLoading}
                onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
                className="px-3 py-1 rounded-sm bg-background text-text disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </motion.section>

      <AnimatePresence>
        {billPartyId && (
          <GroupBillModal
            key={billPartyId}
            partyId={billPartyId}
            refreshKey={realtimeTick}
            onClose={() => setBillPartyId('')}
            onPaid={() => loadData({ silent: true })}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {selectedOrder && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center px-4"
            role="dialog"
            aria-modal="true"
            aria-label={`Order ${selectedOrder.orderNumber} details`}
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setSelectedOrder(null)}
              className="fixed inset-0 bg-text/40 backdrop-blur-[1px]"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              className="relative z-10 w-full max-w-[460px] bg-surface rounded-lg p-6 flex flex-col gap-4 border border-border shadow-xl max-h-[90vh] overflow-y-auto"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-sans text-[12px] leading-[18px] text-primary">
                    {describeOrderBill(selectedOrder)} · {formatOrderStatusLabel(selectedOrder.status)} ·{' '}
                    {selectedOrder.customerDetails?.name || 'Guest'}
                  </p>
                  <h3 className="font-heading font-bold text-[20px] leading-[28px] text-text">
                    Order #{selectedOrder.orderNumber} · {formatShortTime(selectedOrder.createdAt)}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedOrder(null)}
                  aria-label="Close order details"
                  className="p-1.5 rounded-sm bg-background text-text"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <ul className="bg-background rounded-md p-4 flex flex-col gap-2 font-sans text-[14px] leading-[22px] text-text">
                {(selectedOrder.items || []).map((item, idx) => (
                  <li key={`${item.name}-${idx}`} className="flex flex-col gap-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <span>
                        {item.quantity} × {item.name}
                      </span>
                      <span className="text-muted">{formatPaise(item.lineTotalPaise)}</span>
                    </div>
                    {item.selectedAddOns?.length > 0 && (
                      <span className="text-[12px] text-muted">
                        + {item.selectedAddOns.map((a) => a.label).join(', ')}
                      </span>
                    )}
                    {item.specialInstructions && (
                      <span className="text-[12px] text-danger">
                        Note: {item.specialInstructions}
                      </span>
                    )}
                  </li>
                ))}
              </ul>

              <OrderNote tag={selectedOrder.noteTag} text={selectedOrder.noteText} />

              {selectedOrder.statusReason && (
                <p className="font-sans text-[12px] leading-[18px] text-muted">
                  Status reason: {selectedOrder.statusReason}
                </p>
              )}

              {selectedOrder.rejection?.reason === 'out_of_stock' && selectedOrder.rejection.outOfStockItems?.length > 0 && (
                <p className="rounded-md bg-warning px-3 py-2 font-sans text-[12px] leading-[18px] text-danger">
                  Rejected by kitchen — out of stock: {selectedOrder.rejection.outOfStockItems.join(', ')}
                </p>
              )}

              {(selectedOrder.customerPhoneLast4 || selectedOrder.loyaltyPointsEarned > 0) && (
                <p className="font-sans text-[12px] leading-[18px] text-muted">
                  {selectedOrder.customerPhoneLast4 ? `Guest phone •••• ${selectedOrder.customerPhoneLast4}` : ''}
                  {selectedOrder.customerPhoneLast4 && selectedOrder.loyaltyPointsEarned > 0 ? ' · ' : ''}
                  {selectedOrder.loyaltyPointsEarned > 0 ? `${selectedOrder.loyaltyPointsEarned} loyalty points earned` : ''}
                </p>
              )}

              <div className="flex flex-col gap-1 pt-2 border-t border-border font-sans text-[13px]">
                <div className="flex items-center justify-between text-muted">
                  <span>Subtotal</span>
                  <span>{formatPaise(selectedOrder.subtotalPaise)}</span>
                </div>
                {selectedOrder.discountPaise > 0 && (
                  <div className="flex items-center justify-between text-success">
                    <span>Coupon {selectedOrder.couponCode}</span>
                    <span>−{formatPaise(selectedOrder.discountPaise)}</span>
                  </div>
                )}
                {selectedOrder.loyaltyPointsRedeemed > 0 && (
                  <div className="flex items-center justify-between text-success">
                    <span>Points redeemed ({selectedOrder.loyaltyPointsRedeemed})</span>
                    <span>−{formatPaise(selectedOrder.loyaltyDiscountPaise || selectedOrder.loyaltyPointsRedeemed * 100)}</span>
                  </div>
                )}
                <div className="flex items-center justify-between text-muted">
                  <span>Tax</span>
                  <span>{formatPaise(selectedOrder.taxPaise)}</span>
                </div>
                <div className="flex items-center justify-between text-muted">
                  <span>Payment</span>
                  <span>
                    {formatPaymentMethodLabel(selectedOrder.paymentMethod)} ·{' '}
                    {selectedOrder.paymentStatus}
                  </span>
                </div>
                {(selectedOrder.counterPayments || []).map((entry) => (
                  <div key={entry.kind} className="flex items-center justify-between gap-2 text-muted">
                    <span>{entry.kind === 'refund' ? 'Given back' : 'Collected'}</span>
                    <span className="text-right">
                      {formatPaise(entry.amountPaise)} · {PAYMENT_METHOD_NAMES[entry.method] || entry.method}
                      {entry.recordedByName ? ` · ${entry.recordedByName}` : ''} · {formatShortTime(entry.createdAt)}
                    </span>
                  </div>
                ))}
                {refundLabel(selectedOrder) && (
                  <div className="flex items-center justify-between gap-2 text-muted">
                    <span>Refund</span>
                    <span className="flex items-center gap-2">
                      <span className={selectedOrder.refundStatus === 'failed' ? 'text-danger' : ''}>
                        {refundLabel(selectedOrder)}
                      </span>
                      {selectedOrder.refundStatus === 'failed' &&
                        ['cancelled', 'rejected'].includes(selectedOrder.status) && (
                          <button
                            type="button"
                            disabled={updatingOrderNum === selectedOrder.orderNumber}
                            onClick={() => handleRetryRefund(selectedOrder.orderNumber)}
                            className="px-3 py-1.5 rounded-md bg-primary text-surface font-semibold text-[12px] disabled:opacity-50"
                          >
                            Retry refund
                          </button>
                        )}
                    </span>
                  </div>
                )}
                {isRefundToGive(selectedOrder) && (
                  <div className="rounded-md bg-warning/60 px-3 py-2.5 my-1">
                    <PaymentMethodButtons
                      label={`${selectedOrder.paidOnGroupBill ? 'Paid online with the group bill. ' : ''}Give back ${formatPaise(selectedOrder.totalPaise)}, then tap how you returned it.`}
                      methods={['cash', 'card', 'upi', ...(selectedOrder.paidOnGroupBill ? ['online'] : [])]}
                      disabled={updatingOrderNum === selectedOrder.orderNumber}
                      onPick={(method) => handleCounterRefund(selectedOrder.orderNumber, method)}
                    />
                  </div>
                )}
                <div className="flex items-center justify-between pt-1">
                  <span className="font-sans text-[14px] font-semibold text-text">Total</span>
                  <span className="font-heading font-bold text-[18px] text-text">
                    {formatPaise(selectedOrder.totalPaise)}
                  </span>
                </div>
              </div>

              {selectedOrder.invoiceNumber && (
                <dl className="w-full rounded-md bg-background p-4 flex flex-col gap-1.5 font-sans text-[13px] leading-[19px]">
                  {[
                    ['Tax invoice', selectedOrder.invoiceNumber],
                    ...(selectedOrder.creditNotes || []).map((note) => [
                      `Credit note ${note.number}`,
                      `−${formatPaise(note.amountPaise)}`,
                    ]),
                  ].map(([label, value]) => (
                    <div key={label} className="flex flex-wrap items-center justify-between gap-x-3">
                      <dt className="text-muted">{label}</dt>
                      <dd className="font-semibold text-text">{value}</dd>
                    </div>
                  ))}
                </dl>
              )}

              {!['cancelled', 'rejected'].includes(selectedOrder.status) && (
                <OrderRefundPanel
                  key={`refunds-${selectedOrder.orderNumber}`}
                  order={selectedOrder}
                  isOwner={user?.role === 'owner'}
                  onRefunded={(updated) => {
                    if (updated) setSelectedOrder(updated);
                    loadData({ silent: true });
                  }}
                />
              )}

              {selectedOrder.billingPartyId && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedOrder(null);
                    setBillPartyId(selectedOrder.billingPartyId);
                  }}
                  className="w-full rounded-md border border-border bg-surface text-text px-4 py-2.5 font-sans font-semibold text-[13px] hover:bg-background focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  View {selectedOrder.billingPartyLabel || 'group'} combined bill
                </button>
              )}

              <PrintBillButton
                key={selectedOrder.orderNumber}
                order={selectedOrder}
                className="w-full rounded-md border border-border bg-surface text-text px-4 py-2.5 font-sans font-semibold text-[13px] hover:bg-background disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              />

              {user?.role === 'owner' && !['new', 'accepted', 'preparing', 'ready'].includes(selectedOrder.status) && (
                <DeleteOrderGuest
                  key={`privacy-${selectedOrder.orderNumber}`}
                  orderNumber={selectedOrder.orderNumber}
                  onDeleted={() => {
                    handleOpenDetails(selectedOrder.orderNumber);
                    loadData({ silent: true });
                  }}
                />
              )}

              {(selectedOrder.status === 'served' ||
                ['new', 'accepted', 'preparing'].includes(selectedOrder.status)) && (
                <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-border">
                  {['new', 'accepted'].includes(selectedOrder.status) && (
                    <button
                      type="button"
                      disabled={updatingOrderNum === selectedOrder.orderNumber}
                      onClick={() =>
                        setConfirmState({
                          orderNumber: selectedOrder.orderNumber,
                          nextStatus: 'rejected',
                          selectedReason: '',
                          reason: '',
                        })
                      }
                      className="px-3.5 py-2 rounded-md bg-danger/10 text-danger font-sans font-semibold text-[13px] disabled:opacity-50"
                    >
                      Reject order
                    </button>
                  )}
                  {['new', 'accepted', 'preparing'].includes(selectedOrder.status) && (
                    <button
                      type="button"
                      disabled={updatingOrderNum === selectedOrder.orderNumber}
                      onClick={() =>
                        setConfirmState({
                          orderNumber: selectedOrder.orderNumber,
                          nextStatus: 'cancelled',
                          selectedReason: '',
                          reason: '',
                        })
                      }
                      className="px-3.5 py-2 rounded-md bg-warning text-text font-sans font-semibold text-[13px] disabled:opacity-50"
                    >
                      Cancel order
                    </button>
                  )}
                  {selectedOrder.status === 'served' && (
                    <button
                      type="button"
                      disabled={updatingOrderNum === selectedOrder.orderNumber}
                      onClick={() =>
                        setConfirmState({
                          orderNumber: selectedOrder.orderNumber,
                          nextStatus: 'completed',
                          selectedReason: '',
                          reason: '',
                        })
                      }
                      className="px-4 py-2 rounded-md bg-primary text-surface font-sans font-semibold text-[13px] disabled:opacity-50"
                    >
                      {selectedOrder.tableNumber ? 'Complete order & release table' : 'Complete order'}
                    </button>
                  )}
                </div>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {confirmState && (
          <div
            className="fixed inset-0 z-[60] flex items-center justify-center px-4"
            role="dialog"
            aria-modal="true"
            aria-label="Confirm order status change"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setConfirmState(null)}
              className="fixed inset-0 bg-text/50 backdrop-blur-[1px]"
            />
            <motion.form
              onSubmit={handleExecuteStatusTransition}
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              className="relative z-10 w-full max-w-[400px] bg-surface rounded-lg p-6 flex flex-col gap-4 border border-border shadow-xl"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-heading font-bold text-[18px] text-text">
                  Mark order #{confirmState.orderNumber} as{' '}
                  {formatOrderStatusLabel(confirmState.nextStatus)}?
                </h3>
                <button
                  type="button"
                  onClick={() => setConfirmState(null)}
                  className="p-1.5 rounded-sm bg-background text-text"
                  aria-label="Close confirmation"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <p className="font-sans text-[13px] text-muted">
                {confirmState.nextStatus === 'completed'
                  ? 'This finalizes the served order'
                  : 'This action cannot be undone'}
                {confirmOrder && !confirmOrder.tableNumber
                  ? '.'
                  : confirmState.nextStatus === 'completed'
                    ? ' and releases the table if no other active order occupies it.'
                    : ' and releases the table if this order currently occupies it.'}
                {willRefund && (
                  <strong className="block pt-2 text-text">
                    {formatPaise(confirmOrder.totalPaise)} will be refunded to the customer through
                    Razorpay.
                  </strong>
                )}
                {isCancellingPaid && !willRefund && (
                  <strong className="block pt-2 text-text">
                    The guest already paid {formatPaise(confirmOrder.totalPaise)}. Give it back, then
                    record the refund on this order.
                  </strong>
                )}
              </p>

              {needsSettlement && (
                <div className="flex flex-col gap-2">
                  <PaymentMethodButtons
                    label={`Collected ${formatPaise(confirmOrder.totalPaise)}? How was it paid?`}
                    value={confirmState.settlement || ''}
                    onPick={(settlement) => {
                      setActionError('');
                      setConfirmState((prev) => (prev ? { ...prev, settlement } : null));
                    }}
                  />
                  <label className="flex items-center gap-2 font-sans text-[13px] text-text">
                    <input
                      type="checkbox"
                      checked={confirmState.settlement === NOT_COLLECTED_VALUE}
                      onChange={(e) => {
                        setActionError('');
                        const settlement = e.target.checked ? NOT_COLLECTED_VALUE : '';
                        setConfirmState((prev) => (prev ? { ...prev, settlement } : null));
                      }}
                    />
                    Not collected (does not count as sales)
                  </label>
                  {confirmState.settlement === NOT_COLLECTED_VALUE && (
                    <input
                      aria-label="Reason the payment was not collected"
                      value={confirmState.reason || ''}
                      maxLength={200}
                      onChange={(e) =>
                        setConfirmState((prev) => (prev ? { ...prev, reason: e.target.value } : null))
                      }
                      placeholder="Reason, e.g. guests left without paying"
                      className="w-full rounded-md bg-background px-3 py-2 font-sans text-[13px] text-text border border-border focus:outline-none focus:ring-2 focus:ring-primary"
                    />
                  )}
                </div>
              )}

              {(confirmState.nextStatus === 'cancelled' ||
                confirmState.nextStatus === 'rejected') && (
                <div className="flex flex-col gap-3">
                  <label className="flex flex-col gap-1.5">
                    <span className="font-sans text-[12px] text-muted">
                      Select a reason
                    </span>
                    <div className="relative">
                      <select
                        aria-label="Order rejection or cancellation reason"
                        value={confirmState.selectedReason || ''}
                        onChange={(e) => {
                          setActionError('');
                          setConfirmState((prev) =>
                            prev ? { ...prev, selectedReason: e.target.value } : null
                          );
                        }}
                        className="w-full appearance-none bg-background rounded-md pl-3 pr-9 py-2.5 font-sans text-[14px] text-text border border-border focus:outline-none focus:ring-2 focus:ring-primary"
                      >
                        <option value="">Choose a preset reason...</option>
                        {ORDER_ACTION_REASONS.map((label) => (
                          <option key={label} value={label}>
                            {label}
                          </option>
                        ))}
                        <option value={CUSTOM_REASON_VALUE}>Other reason (enter manually)</option>
                      </select>
                      <ChevronDown className="w-4 h-4 text-muted pointer-events-none absolute right-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
                    </div>
                  </label>

                  <label className="flex flex-col gap-1.5">
                    <span className="font-sans text-[12px] text-muted">
                      {confirmState.selectedReason === CUSTOM_REASON_VALUE || !confirmState.selectedReason
                        ? 'Manual reason (required if no preset picked)'
                        : 'Additional manual note (optional)'}
                    </span>
                    <textarea
                      rows={2}
                      required={
                        confirmState.selectedReason === CUSTOM_REASON_VALUE ||
                        !confirmState.selectedReason
                      }
                      maxLength={250}
                      value={confirmState.reason}
                      onChange={(e) => {
                        setActionError('');
                        setConfirmState((prev) =>
                          prev ? { ...prev, reason: e.target.value } : null
                        );
                      }}
                      placeholder={
                        confirmState.selectedReason === CUSTOM_REASON_VALUE || !confirmState.selectedReason
                          ? 'Type your custom reason...'
                          : 'Add extra details for the guest (optional)...'
                      }
                      className="bg-background rounded-md px-3 py-2 font-sans text-[14px] text-text border border-border resize-none focus:outline-none focus:ring-2 focus:ring-primary"
                    />
                  </label>
                </div>
              )}

              {actionError && (
                <p role="alert" className="font-sans text-[13px] text-danger">
                  {actionError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setConfirmState(null)}
                  className="px-4 py-2 rounded-md bg-background font-sans font-semibold text-[13px] text-text"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={updatingOrderNum === confirmState.orderNumber}
                  className={`px-4 py-2 rounded-md font-sans font-semibold text-[13px] text-surface disabled:opacity-50 ${
                    confirmState.nextStatus === 'completed' ? 'bg-primary' : 'bg-danger'
                  }`}
                >
                  {updatingOrderNum === confirmState.orderNumber
                    ? 'Updating...'
                    : `Confirm ${confirmState.nextStatus}`}
                </button>
              </div>
            </motion.form>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
