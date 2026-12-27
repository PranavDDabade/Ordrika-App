import { useState } from 'react';
import { RefreshCw, Search, Trash2 } from 'lucide-react';
import {
  deleteAdminGuest,
  deleteAdminOrderGuest,
  findAdminGuest,
  stopAdminGuestOffers,
} from '../../../services/adminService';

const card = 'bg-surface rounded-lg p-6 flex flex-col gap-4 max-w-[680px]';
const h2 = 'font-heading font-semibold text-[16px] leading-[24px] text-text';
const text = 'font-sans text-[13px] leading-[19px]';
const focusRing = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-primary';
const button = `min-h-10 px-4 rounded-md font-sans font-semibold text-[13px] inline-flex items-center justify-center gap-1.5 disabled:opacity-50 ${focusRing}`;

const formatDate = (iso) =>
  iso ? new Date(iso).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

/** Asks once more before deleting, because deleted details can't be brought back. */
function ConfirmDelete({ question, busy, onConfirm, onCancel }) {
  return (
    <div role="group" aria-label="Confirm deletion" className="rounded-md bg-danger/10 p-4 flex flex-col gap-3">
      <p className={`${text} text-text`}>{question}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={onConfirm} disabled={busy} className={`${button} bg-danger text-surface`}>
          {busy ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
          Delete for good
        </button>
        <button type="button" onClick={onCancel} disabled={busy} className={`${button} bg-surface text-text`}>
          Keep
        </button>
      </div>
    </div>
  );
}

const Row = ({ label, children }) => (
  <div className="flex justify-between gap-4 py-2 border-t border-border">
    <dt className="text-muted">{label}</dt>
    <dd className="text-text text-right">{children}</dd>
  </div>
);

/** Settings → Privacy: the owner finds one guest by mobile number, stops offers or deletes them. */
export default function PrivacyPanel() {
  const [phone, setPhone] = useState('');
  const [guest, setGuest] = useState(null);
  const [searchedPhone, setSearchedPhone] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirming, setConfirming] = useState(false);

  const run = async (name, action) => {
    if (busy) return;
    setBusy(name);
    setError('');
    setNotice('');
    try {
      await action();
    } catch (err) {
      setError(err?.message || 'Something went wrong. Please try again.');
    } finally {
      setBusy('');
    }
  };

  const search = (event) => {
    event.preventDefault();
    setGuest(null);
    setConfirming(false);
    run('find', async () => {
      const wanted = phone.trim();
      setGuest(await findAdminGuest(wanted));
      setSearchedPhone(wanted);
    });
  };

  const stopOffers = () =>
    run('offers', async () => {
      setGuest(await stopAdminGuestOffers(searchedPhone));
      setNotice('Offers stopped for this guest.');
    });

  const remove = () =>
    run('delete', async () => {
      const { ordersCleared } = await deleteAdminGuest(searchedPhone);
      setGuest(null);
      setPhone('');
      setConfirming(false);
      setNotice(
        `Guest details deleted${ordersCleared ? ` from ${ordersCleared} ${ordersCleared === 1 ? 'order' : 'orders'}` : ''}. Bills and sales totals are unchanged.`
      );
    });

  const openOrders = guest?.openOrderNumbers || [];

  return (
    <section className={card} aria-label="Guest privacy">
      <div className="flex flex-col gap-1">
        <h2 className={h2}>Guest details</h2>
        <p className={`${text} text-muted`}>
          When a guest asks, find them by mobile number to stop offers or delete their details. For an order without a
          mobile number, open it in Live orders.
        </p>
      </div>

      <form onSubmit={search} className="flex flex-wrap items-end gap-2">
        <label className="flex-1 min-w-[200px] flex flex-col gap-1">
          <span className="font-sans text-[12px] text-muted">Guest's mobile number</span>
          <input
            type="tel"
            inputMode="tel"
            autoComplete="off"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="98765 43210"
            className={`h-10 bg-background rounded-md px-3 font-sans text-[14px] text-text ${focusRing}`}
          />
        </label>
        <button type="submit" disabled={Boolean(busy) || !phone.trim()} className={`${button} bg-primary text-surface`}>
          {busy === 'find' ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
          Find guest
        </button>
      </form>

      {error && (
        <p role="alert" className={`${text} text-danger`}>
          {error}
        </p>
      )}
      <p role="status" className={`${text} text-text empty:hidden`}>
        {notice || (guest && !guest.found ? 'Nothing is saved for this mobile number.' : '')}
      </p>

      {guest?.found && (
        <>
          <dl className={text}>
            <Row label="Names given">{guest.names.join(', ') || 'None'}</Row>
            <Row label="Orders">
              {guest.ordersCount}
              {guest.lastOrderAt ? ` · last on ${formatDate(guest.lastOrderAt)}` : ''}
            </Row>
            <Row label="Loyalty points">{guest.loyalty ? guest.loyalty.pointsBalance : 'None'}</Row>
            <Row label="Offers">
              {!guest.offers
                ? 'Never agreed'
                : guest.offers.agreed
                  ? `Agreed on ${formatDate(guest.offers.agreedAt)}`
                  : `Stopped on ${formatDate(guest.offers.withdrawnAt)}`}
            </Row>
          </dl>

          {openOrders.length > 0 && (
            <p className={`${text} rounded-md bg-warning px-3 py-2 text-text`}>
              Order {openOrders.map((n) => `#${n}`).join(', ')} is still being prepared. Finish or cancel it before
              deleting the details.
            </p>
          )}

          {confirming ? (
            <ConfirmDelete
              question="This deletes the guest's name, number, notes, comments, loyalty points and offer consent. It can't be undone. Dishes, amounts and tax stay in your records."
              busy={busy === 'delete'}
              onConfirm={remove}
              onCancel={() => setConfirming(false)}
            />
          ) : (
            <div className="flex flex-wrap gap-2">
              {guest.offers?.agreed && (
                <button type="button" onClick={stopOffers} disabled={Boolean(busy)} className={`${button} bg-background text-text`}>
                  Stop offers
                </button>
              )}
              <button
                type="button"
                onClick={() => setConfirming(true)}
                disabled={Boolean(busy) || openOrders.length > 0}
                className={`${button} bg-danger/10 text-danger`}
              >
                <Trash2 className="w-4 h-4" />
                Delete guest details
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

/** In an order's details: deletes the guest details of this one order. */
export function DeleteOrderGuest({ orderNumber, onDeleted }) {
  const [step, setStep] = useState('idle'); // idle | confirm | busy | done
  const [error, setError] = useState('');

  const remove = async () => {
    setStep('busy');
    setError('');
    try {
      await deleteAdminOrderGuest(orderNumber);
      setStep('done');
      onDeleted?.();
    } catch (err) {
      setError(err?.message || 'Unable to delete the guest details.');
      setStep('idle');
    }
  };

  return (
    <div className="flex flex-col gap-2">
      {step === 'done' ? (
        <p role="status" className={`${text} text-text`}>
          Guest details deleted from this order.
        </p>
      ) : step === 'idle' ? (
        <button
          type="button"
          onClick={() => setStep('confirm')}
          className={`self-start py-1.5 font-sans font-semibold text-[12px] text-danger underline underline-offset-2 rounded-sm ${focusRing}`}
        >
          Delete guest details
        </button>
      ) : (
        <ConfirmDelete
          question="This deletes the guest's name, number, notes and comment from this order. It can't be undone. Dishes, amounts and tax stay."
          busy={step === 'busy'}
          onConfirm={remove}
          onCancel={() => setStep('idle')}
        />
      )}
      {error && (
        <p role="alert" className={`${text} text-danger`}>
          {error}
        </p>
      )}
    </div>
  );
}
