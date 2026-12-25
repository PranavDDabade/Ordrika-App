import { useCallback, useEffect, useState } from 'react';
import { PauseCircle, PlayCircle, Users } from 'lucide-react';
import Modal from '../../../components/ui/Modal.jsx';
import * as waiterService from '../../../services/waiterService.js';
import * as adminService from '../../../services/adminService.js';

const APIS = {
  waiter: {
    load: waiterService.getWaiterTableSession,
    close: (tableId) => waiterService.closeWaiterTableSession(tableId),
    closing: waiterService.setWaiterTableSessionClosing,
  },
  admin: {
    load: adminService.getAdminTableSession,
    close: adminService.closeAdminTableSession,
    closing: adminService.setAdminTableSessionClosing,
  },
};
import { formatPaise } from '../../../utils/currency.js';

const STATUS_LABEL = {
  new: 'New',
  accepted: 'Accepted',
  preparing: 'Preparing',
  ready: 'Ready',
  served: 'Served',
  completed: 'Completed',
  cancelled: 'Cancelled',
  rejected: 'Rejected',
};

function paymentLabel(order) {
  if (order.paymentStatus === 'Paid') return order.paymentMethod === 'razorpay' ? 'Paid online' : 'Paid';
  if (order.paymentStatus === 'Refunded' || order.paymentStatus === 'Partially refunded') {
    return order.paymentStatus;
  }
  if (order.upiStatus === 'claimed') return 'UPI to check';
  return order.paymentMethod === 'razorpay' ? 'Online, unpaid' : 'Pay at counter';
}

/**
 * Every order in one table's session (render inside <AnimatePresence>), grouped by the guest who placed it, with the money still
 * to collect. Staff can pause new orders ("last orders") and close the session once nothing is
 * open; when something is, the server says what, and the sheet lists it.
 */
export default function TableSessionSheet({ table, onClose, onChanged, area = 'waiter' }) {
  const api = APIS[area] || APIS.waiter;
  // Owners and managers (admin area) may close a table with open items, giving a reason
  const canOverride = area === 'admin';
  const [overrideReason, setOverrideReason] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [blockers, setBlockers] = useState([]);
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await api.load(table.id);
      setData(res?.session || null);
      setError('');
    } catch (err) {
      setError(err?.message || 'Could not load this table.');
    }
  }, [api, table.id]);

  useEffect(() => {
    load();
  }, [load, table.session?.orderCount, table.session?.status, table.session?.participantCount]);

  const run = async (kind, action) => {
    setBusy(kind);
    setError('');
    setBlockers([]);
    try {
      await action();
      await onChanged?.();
      if (kind === 'close') {
        onClose();
        return;
      }
      await load();
    } catch (err) {
      const found = err?.data?.error?.details?.blockers;
      if (Array.isArray(found) && found.length) setBlockers(found);
      setError(err?.message || 'Something went wrong.');
    } finally {
      setBusy('');
    }
  };

  const byGuest = [];
  for (const order of data?.orders || []) {
    const label = order.participantLabel || 'Guest (older app)';
    let group = byGuest.find((g) => g.label === label);
    if (!group) {
      group = { label, orders: [] };
      byGuest.push(group);
    }
    group.orders.push(order);
  }
  const shownBlockers = blockers.length ? blockers : data?.blockers || [];

  return (
      <Modal title={`Table ${table.number}`} onClose={onClose} maxWidth="max-w-[520px]">
        {!data && !error && <p className="font-sans text-[13px] text-muted">Loading…</p>}
        {!data && error && <p className="font-sans text-[13px] text-danger">{error}</p>}
        {data && (
          <div className="flex flex-col gap-4" data-testid="table-session-sheet">
            <div className="flex flex-wrap items-center gap-2 font-sans text-[12px] leading-[18px] text-muted">
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-sm bg-secondary text-primary font-semibold">
                <Users className="w-3.5 h-3.5" aria-hidden="true" />
                Session #{data.number} · {data.participantCount}{' '}
                {data.participantCount === 1 ? 'guest' : 'guests'}
              </span>
              {data.status === 'closing' && (
                <span className="px-2.5 py-1 rounded-sm bg-warning text-text font-semibold">
                  New orders paused
                </span>
              )}
            </div>

            <dl className="grid grid-cols-3 gap-2 font-sans">
              {[
                ['Total', data.totals.totalPaise],
                ['Paid', data.totals.paidPaise],
                ['To collect', data.totals.outstandingPaise],
              ].map(([label, value]) => (
                <div key={label} className="rounded-md bg-background px-3 py-2">
                  <dt className="text-[11px] leading-[16px] text-muted">{label}</dt>
                  <dd className="text-[15px] leading-[22px] font-semibold text-text">{formatPaise(value)}</dd>
                </div>
              ))}
            </dl>

            {byGuest.length === 0 ? (
              <p className="font-sans text-[13px] text-muted">No orders yet. Guests have joined from their phones.</p>
            ) : (
              <div className="flex flex-col gap-3">
                {byGuest.map((group) => (
                  <section key={group.label} aria-label={`Orders from ${group.label}`} className="flex flex-col gap-1.5">
                    <h3 className="font-heading font-semibold text-[13px] leading-[18px] text-text">{group.label}</h3>
                    <ul className="flex flex-col gap-1.5">
                      {group.orders.map((order) => (
                        <li key={order.orderNumber} className="rounded-md bg-background px-3 py-2 font-sans text-[12px] leading-[18px]">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-text">#{order.orderNumber}</span>
                            <span className="text-muted">{formatPaise(order.totalPaise)}</span>
                          </div>
                          <div className="text-muted">
                            {order.items.map((i) => `${i.quantity}× ${i.name}`).join(', ')}
                          </div>
                          <div className="mt-0.5 flex flex-wrap gap-1.5">
                            <span className="px-1.5 rounded-sm bg-secondary text-primary">{STATUS_LABEL[order.status] || order.status}</span>
                            <span className="px-1.5 rounded-sm bg-surface text-text">{paymentLabel(order)}</span>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            )}

            {shownBlockers.length > 0 && (
              <div role="status" className="rounded-md bg-warning/60 px-3 py-2 font-sans text-[12px] leading-[18px] text-text">
                <p className="font-semibold">Before closing:</p>
                <ul className="list-disc pl-4">
                  {shownBlockers.map((b, i) => (
                    <li key={`${b.type}-${b.orderNumber || i}`}>
                      {b.message}
                      {b.participantLabel ? ` (${b.participantLabel})` : ''}
                    </li>
                  ))}
                </ul>
                {!canOverride && (
                  <p className="mt-1 text-muted">A manager can close it anyway from the admin dashboard.</p>
                )}
              </div>
            )}
            {error && data && <p className="font-sans text-[12px] text-danger">{error}</p>}

            {canOverride && shownBlockers.length > 0 && (
              <div className="flex flex-col gap-2 rounded-md border border-border px-3 py-2.5">
                <label htmlFor="session-override-reason" className="font-sans text-[12px] leading-[18px] font-semibold text-text">
                  Close anyway (recorded in the audit log)
                </label>
                <input
                  id="session-override-reason"
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value.slice(0, 200))}
                  placeholder="Reason, e.g. guests left without paying"
                  className="w-full rounded-md bg-background px-3 py-2 font-sans text-[13px] text-text focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                />
                <button
                  type="button"
                  disabled={Boolean(busy) || overrideReason.trim().length < 3}
                  onClick={() =>
                    run('close', () => api.close(table.id, { override: true, reason: overrideReason.trim() }))
                  }
                  className="self-start bg-danger text-surface rounded-md px-3 py-2 font-sans font-semibold text-[12px] disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  Close session anyway
                </button>
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-2">
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() =>
                  run('closing', () => api.closing(table.id, data.status !== 'closing'))
                }
                className="flex-1 inline-flex items-center justify-center gap-1.5 bg-surface border border-border text-text rounded-md px-3 py-2.5 font-sans font-semibold text-[13px] disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                {data.status === 'closing' ? (
                  <>
                    <PlayCircle className="w-4 h-4" aria-hidden="true" /> Allow orders again
                  </>
                ) : (
                  <>
                    <PauseCircle className="w-4 h-4" aria-hidden="true" /> Pause new orders
                  </>
                )}
              </button>
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() => run('close', () => api.close(table.id))}
                className="flex-1 bg-primary text-surface rounded-md px-3 py-2.5 font-sans font-semibold text-[13px] disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                {busy === 'close' ? 'Closing…' : 'Close session'}
              </button>
            </div>
          </div>
        )}
      </Modal>
  );
}
