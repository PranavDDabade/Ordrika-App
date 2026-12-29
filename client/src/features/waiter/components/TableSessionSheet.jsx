import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, PauseCircle, PlayCircle, Plus, Receipt, Users } from 'lucide-react';
import Modal from '../../../components/ui/Modal.jsx';
import * as waiterService from '../../../services/waiterService.js';
import * as adminService from '../../../services/adminService.js';
import PaymentMethodButtons from '../../../components/staff/PaymentMethodButtons.jsx';
import { outcomeUnknown } from '../../../hooks/useOrderSending.js';

const APIS = {
  waiter: {
    load: waiterService.getWaiterTableSession,
    close: (tableId) => waiterService.closeWaiterTableSession(tableId),
    closing: waiterService.setWaiterTableSessionClosing,
    partyBill: waiterService.getWaiterBillingPartyBill,
    markPartyPaid: waiterService.markWaiterBillingPartyPaid,
    cancelOrder: waiterService.cancelWaiterOrder,
  },
  admin: {
    load: adminService.getAdminTableSession,
    close: adminService.closeAdminTableSession,
    closing: adminService.setAdminTableSessionClosing,
    partyBill: adminService.getAdminBillingPartyBill,
    markPartyPaid: adminService.markAdminBillingPartyPaid,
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
  if (order.paymentStatus === 'Not collected') return 'Not collected';
  if (order.upiStatus === 'claimed') return 'UPI to check';
  return order.paymentMethod === 'razorpay' ? 'Online, unpaid' : 'Pay at counter';
}

/** What the guest asked for. Allergies stand out. */
function OrderNote({ order }) {
  if (!order.noteTag && !order.noteText) return null;
  const isAllergy = order.noteTag === 'ALLERGY';
  return (
    <p className={`mt-1 w-full break-words ${isAllergy ? 'font-semibold text-danger' : 'text-text'}`}>
      {isAllergy && (
        <span className="mr-1.5 px-1.5 rounded-sm bg-danger text-surface font-semibold">ALLERGY</span>
      )}
      {order.noteText || (isAllergy ? 'Check with the guest' : order.noteTag)}
    </p>
  );
}

function OpenOrderList({ orders }) {
  return (
    <ul className="flex flex-col gap-1.5">
      {orders.map((order) => (
        <li
          key={order.orderNumber}
          className="rounded-md bg-background px-3 py-2 flex flex-wrap items-center gap-1.5 font-sans text-[12px] leading-[18px]"
        >
          <span className="flex-1 font-semibold text-text">
            #{order.orderNumber}
            {order.participantLabel ? ` · ${order.participantLabel}` : ''}
          </span>
          <span className="px-1.5 rounded-sm bg-secondary text-primary">
            {STATUS_LABEL[order.status] || order.status}
          </span>
          <span className="text-text">{paymentLabel(order)}</span>
          <span className="text-muted">{formatPaise(order.totalPaise)}</span>
          <OrderNote order={order} />
        </li>
      ))}
    </ul>
  );
}

/**
 * Every order in one table's session (render inside <AnimatePresence>), grouped by the guest who placed it, with the money still
 * to collect. Staff can pause new orders ("last orders") and close the session once nothing is
 * open; when something is, the server says what, and the sheet lists it.
 * The waiter's popup adds `intro` (table details) and `actions` (clear table), and also opens for a
 * table without a session.
 */
export default function TableSessionSheet({
  table,
  onClose,
  onChanged,
  area = 'waiter',
  intro = null,
  actions = null,
}) {
  const api = APIS[area] || APIS.waiter;
  // Owners and managers (admin area) may close a table with open items, giving a reason
  const canOverride = area === 'admin';
  const [overrideReason, setOverrideReason] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  // Why a payment was not recorded. Unlike `error`, it stays when the bill refreshes
  const [paymentNotice, setPaymentNotice] = useState('');
  const [blockers, setBlockers] = useState([]);
  const [busy, setBusy] = useState('');
  const [activePartyBill, setActivePartyBill] = useState(null);
  const [billLoadingId, setBillLoadingId] = useState('');
  const [payingPartyId, setPayingPartyId] = useState('');
  const [cancellingOrder, setCancellingOrder] = useState(null);
  const navigate = useNavigate();
  const hasSession = Boolean(table.session);
  const openOrders = table.openOrders || [];

  const load = useCallback(async () => {
    try {
      const res = await api.load(table.id);
      setData(res?.session || null);
      setError('');
      return Boolean(res?.session);
    } catch (err) {
      setError(err?.message || 'Could not load this table.');
      return true;
    }
  }, [api, table.id]);

  useEffect(() => {
    load();
  }, [
    load,
    hasSession,
    table.session?.orderCount,
    table.session?.status,
    table.session?.participantCount,
    // An order moved on in the kitchen or was paid
    JSON.stringify([
      table.session?.counts,
      table.session?.totals,
      table.openOrders?.map((order) => [order.orderNumber, order.status]),
    ]),
  ]);

  const run = async (kind, action) => {
    setBusy(kind);
    setError('');
    setPaymentNotice('');
    setBlockers([]);
    try {
      await action();
      await onChanged?.();
      if (kind === 'close') {
        onClose();
        return;
      }
      // Settling the last bill frees the table and ends its session
      if (!(await load())) onClose();
    } catch (err) {
      const found = err?.data?.error?.details?.blockers;
      if (Array.isArray(found) && found.length) setBlockers(found);
      // Show the bill as it is now, whatever became of the payment
      if (kind.startsWith('pay-')) {
        setPaymentNotice(
          outcomeUnknown(err)
            ? 'No clear answer from the server, so this payment may already be recorded. Once you are connected, check the bill again before collecting anything.'
            : err?.message || 'This payment was not recorded.'
        );
        setPayingPartyId('');
        setActivePartyBill(null);
        await load();
        return;
      }
      setError(err?.message || 'Something went wrong.');
    } finally {
      setBusy('');
    }
  };

  const billingParties = data?.billingParties || [];
  // The server checks the same; once the kitchen or a payment is involved, the owner decides
  const canCancel = (order) =>
    Boolean(api.cancelOrder) &&
    order.source === 'staff' &&
    order.status === 'new' &&
    order.paymentStatus === 'Pending' &&
    order.upiStatus !== 'claimed';
  const viewPartyBill = async (partyId) => {
    if (activePartyBill?.billingPartyId === partyId) {
      setActivePartyBill(null);
      return;
    }
    setBillLoadingId(partyId);
    setError('');
    try {
      const bill = await api.partyBill(table.id, partyId);
      setActivePartyBill(bill);
    } catch (err) {
      setError(err?.message || 'Could not load this bill.');
    } finally {
      setBillLoadingId('');
    }
  };

  // Such as an order still waiting for its online payment, which joins the bill once it is paid
  const onBills = new Set((data?.orders || []).map((o) => o.orderNumber));
  const otherOrders = intro ? openOrders.filter((o) => !onBills.has(o.orderNumber)) : [];
  const shownBlockers = blockers.length ? blockers : data?.blockers || [];

  return (
      <Modal title={`Table ${table.number}`} onClose={onClose} maxWidth="max-w-[520px]">
        {paymentNotice && (
          <p
            role="alert"
            className="sticky top-0 z-10 mb-4 rounded-md bg-warning px-3 py-2.5 font-sans font-semibold text-[13px] leading-[19px] text-text shadow-card"
          >
            {paymentNotice}
          </p>
        )}
        {intro}
        {!data && !error && !paymentNotice && (hasSession || !intro) && (
          <p className="font-sans text-[13px] text-muted">Loading…</p>
        )}
        {!data && !hasSession && intro && (
          openOrders.length === 0 ? (
            <p className="font-sans text-[13px] text-muted">No guests or orders at this table.</p>
          ) : (
            <OpenOrderList orders={openOrders} />
          )
        )}
        {!data && error && <p className="font-sans text-[13px] text-danger">{error}</p>}
        {!data && actions}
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

            {billingParties.length === 0 ? (
              <p className="font-sans text-[13px] text-muted">No orders yet. Guests have joined from their phones.</p>
            ) : (
              <div className="flex flex-col gap-3">
                {billingParties.map((party) => {
                  const isBillOpen = activePartyBill?.billingPartyId === party.id;
                  const canMarkPaid =
                    party.id !== 'unassigned' &&
                    (party.totals?.outstandingPaise || 0) > 0;
                  return (
                    <section
                      key={party.id}
                      aria-label={`Billing group ${party.name}`}
                      className="rounded-lg border border-border bg-background/60 p-3 flex flex-col gap-2"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h3 className="font-heading font-semibold text-[14px] leading-[20px] text-text flex items-center gap-2">
                            <span>{party.name}</span>
                            {party.joinCode && (
                              <span className="px-1.5 py-0.5 rounded-sm bg-surface font-mono text-[10px] text-muted">
                                {party.joinCode}
                              </span>
                            )}
                          </h3>
                          {party.participants?.length > 0 && (
                            <p className="font-sans text-[11px] text-muted">
                              {party.participants.map((p) => p.label).join(', ')}
                            </p>
                          )}
                        </div>
                        <div className="text-right font-sans">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-sm text-[11px] font-semibold ${
                              party.paymentStatus === 'paid'
                                ? 'bg-success/15 text-success'
                                : party.paymentStatus === 'partial'
                                  ? 'bg-warning text-text'
                                  : 'bg-secondary text-primary'
                            }`}
                          >
                            {party.paymentStatus === 'paid'
                              ? 'Paid'
                              : party.totals?.outstandingPaise > 0
                                ? `${formatPaise(party.totals.outstandingPaise)} due`
                                : 'No balance'}
                          </span>
                          <p className="text-[11px] text-muted mt-0.5">
                            Total {formatPaise(party.totals?.totalPaise || 0)}
                          </p>
                        </div>
                      </div>

                      {party.orders?.length === 0 ? (
                        <p className="font-sans text-[12px] text-muted">No orders placed in this bill yet.</p>
                      ) : (
                        <ul className="flex flex-col gap-1.5">
                          {party.orders.map((order) => (
                            <li key={order.orderNumber} className="rounded-md bg-surface px-3 py-2 font-sans text-[12px] leading-[18px]">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-text">
                                  #{order.orderNumber}
                                  {order.participantLabel ? ` · ${order.participantLabel}` : ''}
                                  {order.source === 'staff' &&
                                    order.customerName !== 'Guest' &&
                                    ` · ${order.customerName}`}
                                </span>
                                <span className="text-muted">{formatPaise(order.totalPaise)}</span>
                              </div>
                              <div className="text-muted">
                                {order.items.map((i, idx) => (
                                  <p key={`${order.orderNumber}-${idx}`} className="[overflow-wrap:anywhere]">
                                    {i.quantity}× {i.name}
                                    {i.selectedAddOns?.length > 0 &&
                                      ` (${i.selectedAddOns.map((a) => a.label).join(', ')})`}
                                    {i.specialInstructions && (
                                      <span className="block pl-3 font-semibold text-text">Note: {i.specialInstructions}</span>
                                    )}
                                  </p>
                                ))}
                              </div>
                              <OrderNote order={order} />
                              <div className="mt-0.5 flex flex-wrap gap-1.5">
                                <span className="px-1.5 rounded-sm bg-secondary text-primary">{STATUS_LABEL[order.status] || order.status}</span>
                                <span className="px-1.5 rounded-sm bg-background text-text">{paymentLabel(order)}</span>
                                {order.source === 'staff' && (
                                  <span className="text-muted">Taken by {order.placedByName}</span>
                                )}
                              </div>
                              {canCancel(order) &&
                                (cancellingOrder === order.orderNumber ? (
                                  <div className="mt-2 flex flex-wrap items-center gap-2">
                                    <span className="w-full text-text">Cancel order #{order.orderNumber}?</span>
                                    <button
                                      type="button"
                                      disabled={Boolean(busy)}
                                      onClick={() =>
                                        run(`cancel-${order.orderNumber}`, async () => {
                                          setCancellingOrder(null);
                                          await api.cancelOrder(order.orderNumber);
                                        })
                                      }
                                      className="rounded-md bg-danger text-surface px-3 py-2 font-semibold disabled:opacity-50"
                                    >
                                      Yes, cancel it
                                    </button>
                                    <button
                                      type="button"
                                      disabled={Boolean(busy)}
                                      onClick={() => setCancellingOrder(null)}
                                      className="rounded-md bg-background text-text px-3 py-2 font-semibold"
                                    >
                                      Keep it
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={Boolean(busy)}
                                    onClick={() => setCancellingOrder(order.orderNumber)}
                                    className="mt-1 py-1 font-semibold text-danger underline disabled:opacity-50"
                                  >
                                    {busy === `cancel-${order.orderNumber}` ? 'Cancelling…' : 'Cancel order'}
                                  </button>
                                ))}
                            </li>
                          ))}
                        </ul>
                      )}

                      {party.id !== 'unassigned' && (
                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          {area === 'waiter' && !party.isPaidLocked && data.status !== 'closing' && (
                            <button
                              type="button"
                              onClick={() => navigate(`/waiter/tables/${table.id}/order?bill=${party.id}`)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-surface border border-primary font-sans font-semibold text-[11px] text-primary hover:bg-secondary/50"
                            >
                              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                              Add to this bill
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={billLoadingId === party.id}
                            onClick={() => viewPartyBill(party.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-surface border border-border font-sans font-semibold text-[11px] text-text hover:bg-secondary/50"
                          >
                            <Receipt className="w-3.5 h-3.5" aria-hidden="true" />
                            {billLoadingId === party.id
                              ? 'Loading…'
                              : isBillOpen
                                ? 'Hide bill'
                                : 'View bill'}
                          </button>
                          {canMarkPaid && (
                            <button
                              type="button"
                              disabled={Boolean(busy)}
                              aria-expanded={payingPartyId === party.id}
                              onClick={() => setPayingPartyId((id) => (id === party.id ? '' : party.id))}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-primary text-surface font-sans font-semibold text-[11px] disabled:opacity-50"
                            >
                              <Check className="w-3.5 h-3.5" aria-hidden="true" />
                              {busy === `pay-${party.id}`
                                ? 'Settling…'
                                : `Mark ${formatPaise(party.totals.outstandingPaise)} paid`}
                            </button>
                          )}
                          {canMarkPaid && payingPartyId === party.id && (
                            <PaymentMethodButtons
                              label={`How did ${party.name} pay ${formatPaise(party.totals.outstandingPaise)}?`}
                              disabled={Boolean(busy)}
                              onPick={(method) =>
                                run(`pay-${party.id}`, async () => {
                                  await api.markPartyPaid(table.id, party.id, method, party.totals.outstandingPaise);
                                  setPayingPartyId('');
                                  if (activePartyBill?.billingPartyId === party.id) {
                                    setActivePartyBill(null);
                                  }
                                })
                              }
                            />
                          )}
                        </div>
                      )}

                      {isBillOpen && activePartyBill && (
                        <div className="rounded-md bg-surface border border-border p-3 flex flex-col gap-1.5 font-sans text-[12px]">
                          <div className="flex items-center justify-between font-semibold text-text">
                            <span>Independent Bill · {activePartyBill.billingPartyName}</span>
                            <span>{activePartyBill.paymentStatus.toUpperCase()}</span>
                          </div>
                          {activePartyBill.orders.map((ord) => (
                            <div key={ord.orderNumber} className="text-muted">
                              <span className="font-semibold text-text">#{ord.orderNumber}:</span>{' '}
                              {ord.items.map((it) => `${it.quantity}× ${it.name}`).join(', ')} —{' '}
                              {formatPaise(ord.totalPaise)}
                            </div>
                          ))}
                          <div className="border-t border-border pt-1.5 mt-1 flex flex-col gap-0.5 text-muted">
                            <div className="flex justify-between">
                              <span>Subtotal</span>
                              <span>{formatPaise(activePartyBill.subtotalPaise)}</span>
                            </div>
                            {activePartyBill.discountPaise > 0 && (
                              <div className="flex justify-between text-success">
                                <span>Discounts</span>
                                <span>−{formatPaise(activePartyBill.discountPaise)}</span>
                              </div>
                            )}
                            <div className="flex justify-between">
                              <span>Tax / GST</span>
                              <span>{formatPaise(activePartyBill.taxPaise)}</span>
                            </div>
                            <div className="flex justify-between font-semibold text-text pt-0.5">
                              <span>Total ({formatPaise(activePartyBill.paidPaise)} paid)</span>
                              <span>{formatPaise(activePartyBill.outstandingPaise)} due</span>
                            </div>
                          </div>
                        </div>
                      )}
                    </section>
                  );
                })}
              </div>
            )}

            {otherOrders.length > 0 && (
              <section aria-label="Other open orders" className="flex flex-col gap-1.5">
                <h3 className="font-sans font-semibold text-[13px] text-text">Other open orders</h3>
                <OpenOrderList orders={otherOrders} />
              </section>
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

            {actions}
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
