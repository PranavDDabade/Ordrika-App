import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence } from 'framer-motion';
import Alert from '../../../components/ui/Alert';
import Modal from '../../../components/ui/Modal';
import Pagination from '../../../components/ui/Pagination';
import { getPlatformSubscriptionDetails, searchPlatformSubscriptions } from '../../../services/platformService';
import { formatPaise } from '../../../utils/currency';
import { formatCycle, formatDate, formatPaymentStatus } from '../../../utils/subscriptionFormat';
import PaymentHistoryTable from '../../subscription/components/PaymentHistoryTable';
import SubscriptionStatusBadge from '../../subscription/components/SubscriptionStatusBadge';
import SubscriptionActionDialog, { ACTIONS, availableActions } from './SubscriptionActionDialog';

const STATUSES = ['Trial', 'Active', 'Past due', 'Pending', 'Payment failed', 'Cancelled', 'Expired', 'Suspended'];
const CONTROL =
  'bg-background border border-border rounded-md px-3 py-2 font-sans text-[13px] text-text focus:outline-none focus-visible:ring-2 focus-visible:ring-primary';

function DetailsDialog({ subscriptionId, isSuperAdmin, onAction, onClose }) {
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    getPlatformSubscriptionDetails(subscriptionId)
      .then((data) => active && setDetail(data))
      .catch((err) => active && setError(err?.message || 'Unable to load this subscription.'));
    return () => {
      active = false;
    };
  }, [subscriptionId]);

  const sub = detail?.subscription;
  return (
    <Modal title={sub ? sub.cafeName : 'Subscription'} onClose={onClose} maxWidth="max-w-[860px]">
      {error && <Alert>{error}</Alert>}
      {!sub && !error && <div className="h-[200px] rounded-md bg-background animate-pulse" role="status" aria-label="Loading" />}
      {sub && (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 font-sans text-[14px] leading-[20px] text-text">
            <SubscriptionStatusBadge status={sub.status} />
            <span>{sub.planName || 'No plan'}</span>
            <span className="text-muted">
              {formatDate(sub.startDate)} to {formatDate(sub.renewalDate)}
            </span>
          </div>
          {isSuperAdmin && (
            <div className="flex flex-wrap gap-2" role="group" aria-label="Manual actions">
              {availableActions(sub).map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => onAction(id, sub)}
                  className={`px-3 py-2 rounded-md font-sans font-semibold text-[13px] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                    ACTIONS[id].danger ? 'bg-danger/10 text-danger' : 'bg-secondary text-primary'
                  }`}
                >
                  {ACTIONS[id].label}
                </button>
              ))}
            </div>
          )}

          <section aria-label="Payment history" className="flex flex-col gap-2">
            <h4 className="font-heading font-semibold text-[15px] text-text">Payment history</h4>
            <div className="border border-border rounded-md overflow-hidden">
              <PaymentHistoryTable payments={detail.payments || []} />
            </div>
          </section>

          {detail.invoices?.length > 0 && (
            <section aria-label="Invoices" className="flex flex-col gap-2">
              <h4 className="font-heading font-semibold text-[15px] text-text">Invoices</h4>
              <ul className="bg-background rounded-md p-3 flex flex-col gap-2 font-sans text-[13px] leading-[18px]">
                {detail.invoices.map((inv) => (
                  <li key={inv.id} className="flex items-center justify-between gap-3">
                    <span>
                      <span className="font-mono text-[12px]">{inv.invoiceNumber}</span>
                      <span className="block text-[12px] text-muted">
                        {inv.planNameSnapshot}, {formatDate(inv.issuedAt)}
                      </span>
                    </span>
                    <span className="text-right">
                      {formatPaise(inv.amountPaise)}
                      <span className="block text-[12px] text-muted">{inv.status}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {sub.cancellations.length > 0 && (
            <section aria-label="Cancellation history" className="flex flex-col gap-2">
              <h4 className="font-heading font-semibold text-[15px] text-text">Cancellations</h4>
              <ul className="bg-background rounded-md p-3 flex flex-col gap-2 font-sans text-[13px] leading-[18px]">
                {sub.cancellations.map((c) => (
                  <li key={c.at}>
                    {formatDate(c.at)} by {c.byRole === 'owner' ? 'the owner' : 'CafeFlow'}
                    {c.immediate ? ', access ended at once' : `, access until ${formatDate(c.accessUntil)}`}
                    {c.reason && <span className="block text-muted">{c.reason}</span>}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </Modal>
  );
}

export default function CafeSubscriptionTable({ plans, isSuperAdmin, realtimeTick }) {
  const [filters, setFilters] = useState({ search: '', status: '', planId: '', billingCycle: '' });
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [detailsId, setDetailsId] = useState(null);
  const [pendingAction, setPendingAction] = useState(null);
  const requestRef = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setFilters((prev) => (prev.search === search.trim() ? prev : { ...prev, search: search.trim() }));
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const load = useCallback(async () => {
    const request = ++requestRef.current;
    try {
      const data = await searchPlatformSubscriptions({ ...filters, page, limit: 15 });
      if (request !== requestRef.current) return; // a newer search is on its way
      setResult(data);
      setError('');
    } catch (err) {
      if (request === requestRef.current) setError(err?.message || 'Unable to load subscriptions.');
    }
  }, [filters, page]);
  useEffect(() => {
    load();
  }, [load, realtimeTick]);

  const setFilter = (key) => (e) => {
    setFilters((prev) => ({ ...prev, [key]: e.target.value }));
    setPage(1);
  };

  return (
    <>
      {error && (
        <Alert actionLabel="Retry" onAction={load}>
          {error}
        </Alert>
      )}
      {notice && <Alert tone="success">{notice}</Alert>}
      <section aria-label="Cafe subscriptions" className="w-full bg-surface rounded-lg overflow-hidden">
        <div className="p-5 flex flex-wrap items-center gap-3">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search cafe, owner or email"
            aria-label="Search cafes"
            className={`${CONTROL} w-full sm:w-[260px]`}
          />
          <select value={filters.status} onChange={setFilter('status')} aria-label="Status" className={CONTROL}>
            <option value="">All statuses</option>
            {STATUSES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
          <select value={filters.planId} onChange={setFilter('planId')} aria-label="Plan" className={CONTROL}>
            <option value="">All plans</option>
            {plans.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <select value={filters.billingCycle} onChange={setFilter('billingCycle')} aria-label="Billing cycle" className={CONTROL}>
            <option value="">Any cycle</option>
            <option value="monthly">Monthly</option>
            <option value="yearly">Yearly</option>
          </select>
        </div>

        {!result ? (
          !error && <p role="status" className="p-8 text-center font-sans text-[14px] text-muted">Loading subscriptions…</p>
        ) : result.subscriptions.length === 0 ? (
          <p className="p-8 text-center font-sans text-[14px] text-muted">No cafe subscriptions match these filters.</p>
        ) : (
          <div className="w-full overflow-x-auto" tabIndex={0} role="region" aria-label="Subscriptions table">
            <table className="w-full min-w-[960px] text-left font-sans text-[13px] leading-[20px] text-text">
              <thead className="bg-background text-[12px] text-muted">
                <tr>
                  {['Cafe', 'Owner', 'Plan', 'Status', 'Cycle', 'Started', 'Ends', 'Last payment', 'Action'].map((h) => (
                    <th key={h} scope="col" className="px-4 py-3 font-normal whitespace-nowrap">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {result.subscriptions.map((sub) => (
                  <tr key={sub.id} className="border-b border-border last:border-b-0 hover:bg-background/40">
                    <td className="px-4 py-3 font-semibold">{sub.cafeName}</td>
                    <td className="px-4 py-3">
                      {sub.ownerName || '—'}
                      <span className="block text-[12px] text-muted">{sub.ownerEmail}</span>
                    </td>
                    <td className="px-4 py-3">{sub.planName || '—'}</td>
                    <td className="px-4 py-3">
                      <SubscriptionStatusBadge status={sub.status} />
                    </td>
                    <td className="px-4 py-3">{formatCycle(sub.billingCycle)}</td>
                    <td className="px-4 py-3 whitespace-nowrap">{formatDate(sub.startDate)}</td>
                    <td className="px-4 py-3 whitespace-nowrap">{formatDate(sub.renewalDate)}</td>
                    <td className="px-4 py-3">{formatPaymentStatus(sub.paymentStatus)}</td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => setDetailsId(sub.id)}
                        aria-label={`${isSuperAdmin ? 'Manage' : 'View'} ${sub.cafeName}`}
                        className="font-semibold text-primary underline rounded-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      >
                        {isSuperAdmin ? 'Manage' : 'View'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {result && <Pagination pagination={result.pagination} onPage={setPage} />}
      </section>

      <AnimatePresence>
        {detailsId && (
          <DetailsDialog
            key={detailsId}
            subscriptionId={detailsId}
            isSuperAdmin={isSuperAdmin}
            onClose={() => setDetailsId(null)}
            onAction={(action, subscription) => {
              setNotice('');
              setDetailsId(null);
              setPendingAction({ action, subscription });
            }}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {pendingAction && (
          <SubscriptionActionDialog
            {...pendingAction}
            plans={plans}
            onClose={() => setPendingAction(null)}
            onDone={(message) => {
              setPendingAction(null);
              setNotice(message);
              load();
            }}
          />
        )}
      </AnimatePresence>
    </>
  );
}
