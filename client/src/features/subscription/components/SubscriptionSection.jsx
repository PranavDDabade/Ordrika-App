import { useCallback, useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { AnimatePresence } from 'framer-motion';
import Alert from '../../../components/ui/Alert';
import Modal from '../../../components/ui/Modal';
import Pagination from '../../../components/ui/Pagination';
import { useAuth } from '../../../context/AuthContext';
import { useSubscription } from '../../../context/SubscriptionContext';
import {
  cancelMySubscription,
  getMySubscription,
  getPaymentHistory,
  getSubscriptionNotifications,
  markSubscriptionNotificationsRead,
} from '../../../services/subscriptionService';
import { formatDate, formatDateTime } from '../../../utils/subscriptionFormat';
import PageHeader from '../../admin/components/PageHeader';
import PaymentHistoryTable from './PaymentHistoryTable';
import PlanPicker from './PlanPicker';
import SubscriptionStatusCard from './SubscriptionStatusCard';

const EMPTY_PAGE = { page: 1, limit: 10, total: 0, totalPages: 1 };

function CancelDialog({ subscription, onClose, onCancelled }) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    if (isSaving) return;
    setIsSaving(true);
    setError('');
    try {
      await cancelMySubscription({ reason: reason.trim() });
      onCancelled();
    } catch (err) {
      setError(err?.message || 'Unable to cancel. Please try again.');
      setIsSaving(false);
    }
  };

  return (
    <Modal title="Cancel subscription" onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        {error && <Alert>{error}</Alert>}
        <p className="font-sans text-[14px] leading-[22px] text-muted">
          You keep full access until {formatDate(subscription.expiryDate)}. After that your workspace is paused and
          guests can’t place new orders. Your menu, orders and reports are kept.
        </p>
        <label className="flex flex-col gap-1">
          <span className="font-sans text-[12px] text-muted">Why are you leaving? (optional)</span>
          <textarea
            rows={3}
            maxLength={300}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="bg-background rounded-md px-3 py-2 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
          />
        </label>
        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 rounded-md bg-background text-text font-sans font-semibold text-[14px] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            Keep subscription
          </button>
          <button
            type="submit"
            disabled={isSaving}
            className="px-4 py-2.5 rounded-md bg-danger text-surface font-sans font-semibold text-[14px] disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-danger focus-visible:ring-offset-2"
          >
            {isSaving ? 'Cancelling…' : 'Cancel subscription'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function NotificationList({ notifications }) {
  return (
    <section aria-label="Subscription updates" className="w-full bg-surface rounded-lg p-5 sm:p-6 flex flex-col gap-3">
      <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">Updates</h2>
      {notifications.length === 0 ? (
        <p className="font-sans text-[14px] leading-[22px] text-muted">Reminders and payment results appear here.</p>
      ) : (
        <ul className="flex flex-col gap-3 max-h-[260px] overflow-y-auto">
          {notifications.map((n) => (
            <li key={n.id} className="flex items-start justify-between gap-4 font-sans text-[14px] leading-[20px]">
              <span className={n.severity === 'danger' ? 'text-danger' : 'text-text'}>
                {!n.read && <span className="font-semibold text-primary">New: </span>}
                {n.message}
              </span>
              <span className="shrink-0 text-[12px] text-muted">{formatDateTime(n.createdAt)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Owner subscription dashboard. Stays open after the subscription ends. */
export default function SubscriptionSection() {
  const { user } = useAuth();
  const { access, refresh } = useSubscription();
  const { hash } = useLocation();
  const isOwner = user?.role === 'owner';

  const [subscription, setSubscription] = useState(null);
  const [notifications, setNotifications] = useState([]);
  const [payments, setPayments] = useState(null);
  const [pagination, setPagination] = useState(EMPTY_PAGE);
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [isCancelOpen, setIsCancelOpen] = useState(false);
  const [renewRequest, setRenewRequest] = useState(0);

  const load = useCallback(async () => {
    try {
      const [mine, updates, history] = await Promise.all([
        getMySubscription(),
        getSubscriptionNotifications(),
        getPaymentHistory({ page }),
      ]);
      setSubscription(mine);
      setNotifications(updates.notifications);
      setPayments(history.payments);
      setPagination(history.pagination);
      setError('');
      if (updates.unreadCount > 0) markSubscriptionNotificationsRead().catch(() => {});
    } catch (err) {
      setError(err?.message || 'Unable to load your subscription.');
    }
  }, [page]);

  // Reload when the server reports a change, not on every order event
  const changeKey = `${access?.statusCode || ''}|${access?.endsAt || ''}|${access?.planName || ''}`;
  useEffect(() => {
    load();
  }, [load, changeKey]);

  const isReady = Boolean(subscription);
  useEffect(() => {
    if (isReady && hash === '#payments') document.getElementById('payments')?.scrollIntoView();
  }, [isReady, hash]);

  const handleCancelled = async () => {
    setIsCancelOpen(false);
    setNotice('Your subscription is cancelled. You keep access until the end of the paid period.');
    await Promise.all([load(), refresh()]);
  };

  return (
    <>
      <PageHeader title="Subscription" subtitle="Your CafeFlow plan, payments and renewal." actionLabel={null} />

      {error && (
        <Alert actionLabel="Retry" onAction={load}>
          {error}
        </Alert>
      )}
      {notice && <Alert tone="success">{notice}</Alert>}

      {!subscription ? (
        !error && <div className="h-[220px] rounded-lg bg-surface animate-pulse" role="status" aria-label="Loading" />
      ) : (
        <>
          {!subscription.hasAccess && (
            <Alert>
              {subscription.statusCode === 'SUSPENDED'
                ? 'Your subscription is suspended. Contact CafeFlow support.'
                : 'Your workspace is paused. Choose a plan to open it again. All your data is safe.'}
            </Alert>
          )}
          <SubscriptionStatusCard
            subscription={subscription}
            canManage={isOwner}
            onRenew={
              subscription.canPurchase && subscription.planId && subscription.source === 'payment'
                ? () => setRenewRequest((n) => n + 1)
                : undefined
            }
            onCancel={() => setIsCancelOpen(true)}
          />
          <NotificationList notifications={notifications} />
          <PlanPicker
            subscription={subscription}
            canBuy={isOwner && subscription.canPurchase}
            renewRequest={renewRequest}
          />
          <section id="payments" aria-label="Payment history" className="w-full bg-surface rounded-lg overflow-hidden">
            <h2 className="p-5 font-heading font-semibold text-[16px] leading-[24px] text-text">Payment history</h2>
            <PaymentHistoryTable payments={payments || []} isLoading={!payments} />
            <Pagination pagination={pagination} onPage={setPage} />
          </section>
          {subscription.supportEmail && (
            <p className="font-sans text-[13px] leading-[20px] text-muted">
              Questions about billing? Email{' '}
              <a className="text-primary font-semibold underline" href={`mailto:${subscription.supportEmail}`}>
                {subscription.supportEmail}
              </a>
            </p>
          )}
        </>
      )}

      <AnimatePresence>
        {isCancelOpen && subscription && (
          <CancelDialog
            subscription={subscription}
            onClose={() => setIsCancelOpen(false)}
            onCancelled={handleCancelled}
          />
        )}
      </AnimatePresence>
    </>
  );
}
