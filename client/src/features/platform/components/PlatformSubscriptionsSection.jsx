import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Plus, RefreshCw, X } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import {
  assignCafeSubscription,
  createPlatformSubscriptionPlan,
  getPlatformCafes,
  getPlatformOverview,
  getPlatformSubscriptionDetails,
  getPlatformSubscriptionPlans,
  getPlatformSubscriptions,
  updatePlatformSubscription,
  updatePlatformSubscriptionPlan,
  updatePlatformSubscriptionPlanStatus,
  updatePlatformSubscriptionStatus,
} from '../../../services/platformService';
import { paiseToRupeesInput, rupeesToPaise } from '../../../services/adminService';
import { formatPaise } from '../../../utils/currency';
import PageHeader from '../../admin/components/PageHeader';

function formatShortDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

const NEXT_SUB_STATUSES = {
  Trial: ['Active', 'Past due', 'Cancelled', 'Expired'],
  Active: ['Past due', 'Cancelled', 'Expired'],
  'Past due': ['Active', 'Cancelled', 'Expired'],
  Cancelled: [],
  Expired: [],
};

export default function PlatformSubscriptionsSection({ realtimeTick = 0 }) {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'super_admin';

  const [plans, setPlans] = useState([]);
  const [planCounts, setPlanCounts] = useState({});
  const [subscriptions, setSubscriptions] = useState([]);
  const [subPagination, setSubPagination] = useState({ page: 1, limit: 15, total: 0, totalPages: 1 });
  const [cafes, setCafes] = useState([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);

  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [editingPlan, setEditingPlan] = useState(null);
  const [isCreatePlanOpen, setIsCreatePlanOpen] = useState(false);
  const [newPlanDraft, setNewPlanDraft] = useState({
    name: '',
    priceRupees: '99.00',
    billingIntervalDays: '30',
    tagline: '',
    featuresText: '',
    isFeatured: false,
  });

  const [isAssignOpen, setIsAssignOpen] = useState(false);
  const [assignDraft, setAssignDraft] = useState({ cafeId: '', planId: '', status: 'Active' });

  const [selectedSubDetail, setSelectedSubDetail] = useState(null); // { subscription, invoices }
  const [subEditDraft, setSubEditDraft] = useState({ planId: '', extendDays: '' });

  const loadData = useCallback(
    async ({ silent = false } = {}) => {
      if (!silent) {
        setIsLoading(true);
      }
      setError('');
      try {
        const [plansRes, subsRes, ovRes, cafesRes] = await Promise.all([
          getPlatformSubscriptionPlans({ includeInactive: true }),
          getPlatformSubscriptions({ status: statusFilter || undefined, page, limit: 15 }),
          getPlatformOverview(),
          isSuperAdmin ? getPlatformCafes({ limit: 100 }) : Promise.resolve({ cafes: [] }),
        ]);

        setPlans(plansRes);
        setSubscriptions(subsRes.subscriptions);
        setSubPagination(subsRes.pagination);
        setCafes(cafesRes.cafes || []);

        const countsMap = {};
        for (const row of ovRes?.subscriptionsByPlan || []) {
          if (row.planId) countsMap[row.planId] = row.count;
        }
        setPlanCounts(countsMap);
      } catch (err) {
        setError(err?.message || 'Unable to load plans and subscriptions.');
      } finally {
        setIsLoading(false);
      }
    },
    [statusFilter, page, isSuperAdmin]
  );

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (realtimeTick > 0) {
      loadData({ silent: true });
    }
  }, [realtimeTick, loadData]);

  const handleSavePlan = async (event) => {
    event.preventDefault();
    if (!editingPlan || isSubmitting) return;
    const pricePaise = rupeesToPaise(editingPlan.priceRupees);
    if (pricePaise === null) {
      setActionError('Plan monthly price must be non-negative.');
      return;
    }

    setIsSubmitting(true);
    setActionError('');
    try {
      await updatePlatformSubscriptionPlan(editingPlan.id, {
        name: editingPlan.name.trim(),
        monthlyPricePaise: pricePaise,
        billingIntervalDays: Math.max(1, Number(editingPlan.billingIntervalDays) || 30),
        tagline: editingPlan.tagline.trim(),
        features: String(editingPlan.featuresText || '')
          .split('\n')
          .map((f) => f.trim())
          .filter(Boolean),
        isFeatured: Boolean(editingPlan.isFeatured),
      });
      setEditingPlan(null);
      await loadData({ silent: true });
    } catch (err) {
      setActionError(err?.message || 'Unable to update subscription plan.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleTogglePlanActive = async (plan) => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    setActionError('');
    try {
      await updatePlatformSubscriptionPlanStatus(plan.id, !plan.isActive);
      setEditingPlan(null);
      await loadData({ silent: true });
    } catch (err) {
      setActionError(err?.message || 'Unable to change plan active state.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCreatePlan = async (event) => {
    event.preventDefault();
    if (isSubmitting) return;
    const pricePaise = rupeesToPaise(newPlanDraft.priceRupees);
    if (pricePaise === null) {
      setActionError('Plan monthly price must be non-negative.');
      return;
    }

    setIsSubmitting(true);
    setActionError('');
    try {
      await createPlatformSubscriptionPlan({
        name: newPlanDraft.name.trim(),
        monthlyPricePaise: pricePaise,
        billingIntervalDays: Math.max(1, Number(newPlanDraft.billingIntervalDays) || 30),
        tagline: newPlanDraft.tagline.trim(),
        features: String(newPlanDraft.featuresText || '')
          .split('\n')
          .map((f) => f.trim())
          .filter(Boolean),
        isFeatured: Boolean(newPlanDraft.isFeatured),
      });
      setNewPlanDraft({
        name: '',
        priceRupees: '99.00',
        billingIntervalDays: '30',
        tagline: '',
        featuresText: '',
        isFeatured: false,
      });
      setIsCreatePlanOpen(false);
      await loadData({ silent: true });
    } catch (err) {
      setActionError(err?.message || 'Unable to create subscription plan.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleOpenSubscription = async (subscriptionId) => {
    setActionError('');
    try {
      const detail = await getPlatformSubscriptionDetails(subscriptionId);
      setSelectedSubDetail(detail);
      setSubEditDraft({
        planId: detail.subscription?.planId || '',
        extendDays: '',
      });
    } catch (err) {
      setActionError(err?.message || 'Unable to load subscription details.');
    }
  };

  const handleUpdateSubscription = async (event) => {
    event.preventDefault();
    if (!selectedSubDetail?.subscription || isSubmitting) return;
    setIsSubmitting(true);
    setActionError('');
    try {
      const payload = {};
      if (subEditDraft.planId && subEditDraft.planId !== selectedSubDetail.subscription.planId) {
        payload.planId = subEditDraft.planId;
      }
      if (subEditDraft.extendDays) {
        payload.extendDays = Number(subEditDraft.extendDays);
      }
      await updatePlatformSubscription(selectedSubDetail.subscription.id, payload);
      const fresh = await getPlatformSubscriptionDetails(selectedSubDetail.subscription.id);
      setSelectedSubDetail(fresh);
      setSubEditDraft((prev) => ({ ...prev, extendDays: '' }));
      await loadData({ silent: true });
    } catch (err) {
      setActionError(err?.message || 'Unable to update subscription.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleChangeSubStatus = async (subId, nextStatus) => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    setActionError('');
    try {
      await updatePlatformSubscriptionStatus(subId, nextStatus);
      const fresh = await getPlatformSubscriptionDetails(subId);
      setSelectedSubDetail(fresh);
      await loadData({ silent: true });
    } catch (err) {
      setActionError(err?.message || 'Unable to transition subscription status.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAssignSubmit = async (event) => {
    event.preventDefault();
    if (!assignDraft.cafeId || !assignDraft.planId || isSubmitting) return;
    setIsSubmitting(true);
    setActionError('');
    try {
      await assignCafeSubscription(assignDraft.cafeId, {
        planId: assignDraft.planId,
        status: assignDraft.status,
      });
      setIsAssignOpen(false);
      await loadData({ silent: true });
    } catch (err) {
      setActionError(err?.message || 'Unable to assign subscription to cafe.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Subscriptions"
        subtitle="Flexible plans and cafe billing lifecycle."
        actionLabel={isSuperAdmin ? 'Create plan' : 'Refresh plans'}
        feedbackLabel={isSuperAdmin ? null : 'Updated'}
        onAction={() => {
          setActionError('');
          if (isSuperAdmin) {
            setIsCreatePlanOpen(true);
          } else {
            loadData({ silent: false });
          }
        }}
      />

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

      {isLoading ? (
        <div className="w-full grid grid-cols-1 md:grid-cols-3 gap-6">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-[240px] bg-surface rounded-lg animate-pulse" />
          ))}
        </div>
      ) : (
        <section aria-label="Subscription plans" className="w-full grid grid-cols-1 md:grid-cols-3 gap-6">
          {plans.map((plan, index) => (
            <motion.article
              key={plan.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2, delay: index * 0.04 }}
              className={`rounded-lg p-6 flex flex-col items-start gap-3 ${
                plan.isFeatured ? 'bg-secondary' : 'bg-surface'
              } ${!plan.isActive ? 'opacity-70' : ''}`}
            >
              <div className="w-full flex items-center justify-between gap-2">
                <h2 className="font-heading font-semibold text-[18px] leading-[24px] text-text">
                  {plan.name}
                </h2>
                {!plan.isActive && (
                  <span className="px-2 py-0.5 rounded-sm bg-[#F9EAE8] text-danger font-sans text-[11px]">
                    Inactive
                  </span>
                )}
              </div>

              <p className="font-heading font-bold text-[24px] leading-[32px] text-primary">
                {formatPaise(plan.monthlyPricePaise)} / {plan.billingIntervalDays}d
              </p>

              <p className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                {plan.tagline || 'Platform subscription tier'}
              </p>

              <ul className="flex flex-col gap-1 font-sans font-normal text-[13px] leading-[20px] text-text py-1">
                {(plan.features || []).map((feat) => (
                  <li key={feat}>{feat}</li>
                ))}
              </ul>

              <span className="px-3 py-1 rounded-sm bg-background text-primary font-sans font-normal text-[12px] leading-[18px]">
                {planCounts[plan.id] || 0} subscription(s)
              </span>

              {isSuperAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    setActionError('');
                    setEditingPlan({
                      id: plan.id,
                      name: plan.name,
                      priceRupees: paiseToRupeesInput(plan.monthlyPricePaise),
                      billingIntervalDays: String(plan.billingIntervalDays || 30),
                      tagline: plan.tagline || '',
                      featuresText: (plan.features || []).join('\n'),
                      isFeatured: Boolean(plan.isFeatured),
                      isActive: Boolean(plan.isActive),
                    });
                  }}
                  className="mt-auto px-3 py-1.5 rounded-md bg-surface border border-border font-sans font-semibold text-[13px] text-text hover:text-primary"
                >
                  Edit plan
                </button>
              )}
            </motion.article>
          ))}
        </section>
      )}

      <motion.section
        aria-label="Cafe subscriptions"
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, delay: 0.1 }}
        className="w-full bg-surface rounded-lg overflow-hidden"
      >
        <div className="w-full p-5 flex flex-wrap items-center justify-between gap-4">
          <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
            Cafe subscriptions
          </h2>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter subscriptions by status"
              className="bg-background border border-border rounded-sm px-3 py-1 font-sans text-[12px] text-text"
            >
              <option value="">All statuses</option>
              <option value="Active">Active</option>
              <option value="Trial">Trial</option>
              <option value="Past due">Past due</option>
              <option value="Cancelled">Cancelled</option>
              <option value="Expired">Expired</option>
            </select>

            {isSuperAdmin && (
              <button
                type="button"
                onClick={() => {
                  setActionError('');
                  setAssignDraft({
                    cafeId: cafes[0]?.id || '',
                    planId: plans.find((p) => p.isActive)?.id || plans[0]?.id || '',
                    status: 'Active',
                  });
                  setIsAssignOpen(true);
                }}
                className="inline-flex items-center gap-1 px-3 py-1 rounded-sm bg-primary text-surface font-sans font-semibold text-[12px]"
              >
                <Plus className="w-3.5 h-3.5" />
                Assign subscription
              </button>
            )}
          </div>
        </div>

        <div className="w-full overflow-x-auto">
          <div className="min-w-[680px]">
            <div className="bg-background p-3 grid grid-cols-6 gap-4">
              <span className="font-sans text-[12px] text-muted">Cafe</span>
              <span className="font-sans text-[12px] text-muted">Plan</span>
              <span className="font-sans text-[12px] text-muted">Monthly rate</span>
              <span className="font-sans text-[12px] text-muted">Status</span>
              <span className="font-sans text-[12px] text-muted">Renewal date</span>
              <span className="font-sans text-[12px] text-muted">Action</span>
            </div>

            {subscriptions.length === 0 ? (
              <div className="p-8 text-center font-sans text-[14px] text-muted">
                No cafe subscriptions match this filter.
              </div>
            ) : (
              subscriptions.map((sub) => (
                <div
                  key={sub.id}
                  className="p-4 grid grid-cols-6 gap-4 items-center border-b border-border last:border-b-0 font-sans text-[14px] text-text hover:bg-background/40 transition-colors"
                >
                  <span>{sub.cafeName || '—'}</span>
                  <span>{sub.planName || '—'}</span>
                  <span>
                    {sub.monthlyPricePaise != null ? formatPaise(sub.monthlyPricePaise) : '—'}
                  </span>
                  <span
                    className={
                      sub.status === 'Past due' || sub.status === 'Cancelled'
                        ? 'text-danger'
                        : ''
                    }
                  >
                    {sub.status}
                  </span>
                  <span>{formatShortDate(sub.renewalDate)}</span>
                  <div>
                    <button
                      type="button"
                      onClick={() => handleOpenSubscription(sub.id)}
                      className="font-sans text-[13px] text-primary hover:underline"
                    >
                      {isSuperAdmin ? 'Manage & invoices' : 'View invoices'}
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {subPagination.totalPages > 1 && (
          <div className="px-5 py-3 border-t border-border flex items-center justify-between font-sans text-[12px] text-muted">
            <span>
              Page {subPagination.page} of {subPagination.totalPages}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1 rounded-sm bg-background text-text disabled:opacity-40"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={page >= subPagination.totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="px-3 py-1 rounded-sm bg-background text-text disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </motion.section>

      <AnimatePresence>
        {(editingPlan || isCreatePlanOpen) && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center px-4"
            role="dialog"
            aria-modal="true"
            aria-label={editingPlan ? `Edit ${editingPlan.name} plan` : 'Create subscription plan'}
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => {
                setEditingPlan(null);
                setIsCreatePlanOpen(false);
              }}
              className="fixed inset-0 bg-text/40 backdrop-blur-[1px]"
            />
            <motion.form
              onSubmit={editingPlan ? handleSavePlan : handleCreatePlan}
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              className="relative z-10 w-full max-w-[440px] bg-surface rounded-lg p-6 flex flex-col gap-4 border border-border shadow-xl max-h-[90vh] overflow-y-auto"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-heading font-bold text-[20px] text-text">
                  {editingPlan ? `Edit ${editingPlan.name} plan` : 'Create subscription plan'}
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setEditingPlan(null);
                    setIsCreatePlanOpen(false);
                  }}
                  aria-label="Close plan modal"
                  className="p-1.5 rounded-sm bg-background text-text"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {(() => {
                const draft = editingPlan || newPlanDraft;
                const setDraft = editingPlan ? setEditingPlan : setNewPlanDraft;
                return (
                  <>
                    <label className="flex flex-col gap-1">
                      <span className="font-sans text-[12px] text-muted">Plan name</span>
                      <input
                        type="text"
                        required
                        value={draft.name}
                        onChange={(e) => setDraft((p) => ({ ...p, name: e.target.value }))}
                        className="bg-background rounded-md px-3 py-2 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                      />
                    </label>
                    <div className="grid grid-cols-2 gap-3">
                      <label className="flex flex-col gap-1">
                        <span className="font-sans text-[12px] text-muted">Monthly price (₹)</span>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          required
                          value={draft.priceRupees}
                          onChange={(e) =>
                            setDraft((p) => ({ ...p, priceRupees: e.target.value }))
                          }
                          className="bg-background rounded-md px-3 py-2 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="font-sans text-[12px] text-muted">Interval (days)</span>
                        <input
                          type="number"
                          min="1"
                          max="3650"
                          required
                          value={draft.billingIntervalDays}
                          onChange={(e) =>
                            setDraft((p) => ({ ...p, billingIntervalDays: e.target.value }))
                          }
                          className="bg-background rounded-md px-3 py-2 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                        />
                      </label>
                    </div>
                    <label className="flex flex-col gap-1">
                      <span className="font-sans text-[12px] text-muted">Tagline</span>
                      <input
                        type="text"
                        value={draft.tagline}
                        onChange={(e) => setDraft((p) => ({ ...p, tagline: e.target.value }))}
                        className="bg-background rounded-md px-3 py-2 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="font-sans text-[12px] text-muted">
                        Features (one per line)
                      </span>
                      <textarea
                        rows={3}
                        value={draft.featuresText}
                        onChange={(e) =>
                          setDraft((p) => ({ ...p, featuresText: e.target.value }))
                        }
                        className="bg-background rounded-md px-3 py-2 font-sans text-[13px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                      />
                    </label>
                    <label className="inline-flex items-center gap-2 font-sans text-[13px] text-text">
                      <input
                        type="checkbox"
                        checked={Boolean(draft.isFeatured)}
                        onChange={(e) =>
                          setDraft((p) => ({ ...p, isFeatured: e.target.checked }))
                        }
                        className="accent-primary"
                      />
                      Featured tier
                    </label>
                  </>
                );
              })()}

              <div className="flex items-center justify-between gap-2 pt-2">
                {editingPlan ? (
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => handleTogglePlanActive(editingPlan)}
                    className={`px-3 py-2 rounded-md font-sans font-semibold text-[13px] ${
                      editingPlan.isActive
                        ? 'bg-danger/10 text-danger'
                        : 'bg-secondary text-primary'
                    }`}
                  >
                    {editingPlan.isActive ? 'Deactivate plan' : 'Activate plan'}
                  </button>
                ) : (
                  <span />
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingPlan(null);
                      setIsCreatePlanOpen(false);
                    }}
                    className="px-4 py-2 rounded-md bg-background font-sans font-semibold text-[13px] text-text"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="px-4 py-2 rounded-md bg-primary font-sans font-semibold text-[13px] text-surface disabled:opacity-50"
                  >
                    {isSubmitting ? 'Saving...' : 'Save plan'}
                  </button>
                </div>
              </div>
            </motion.form>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {isAssignOpen && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center px-4"
            role="dialog"
            aria-modal="true"
            aria-label="Assign cafe subscription"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsAssignOpen(false)}
              className="fixed inset-0 bg-text/40 backdrop-blur-[1px]"
            />
            <motion.form
              onSubmit={handleAssignSubmit}
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              className="relative z-10 w-full max-w-[420px] bg-surface rounded-lg p-6 flex flex-col gap-4 border border-border shadow-xl"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-heading font-bold text-[18px] text-text">
                  Assign cafe subscription
                </h3>
                <button
                  type="button"
                  onClick={() => setIsAssignOpen(false)}
                  aria-label="Close assign subscription modal"
                  className="p-1.5 rounded-sm bg-background text-text"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <label className="flex flex-col gap-1">
                <span className="font-sans text-[12px] text-muted">Cafe</span>
                <select
                  required
                  value={assignDraft.cafeId}
                  onChange={(e) => setAssignDraft((p) => ({ ...p, cafeId: e.target.value }))}
                  className="bg-background rounded-md px-3 py-2 font-sans text-[14px] text-text"
                >
                  {cafes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.status})
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-sans text-[12px] text-muted">Plan</span>
                <select
                  required
                  value={assignDraft.planId}
                  onChange={(e) => setAssignDraft((p) => ({ ...p, planId: e.target.value }))}
                  className="bg-background rounded-md px-3 py-2 font-sans text-[14px] text-text"
                >
                  {plans
                    .filter((p) => p.isActive)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({formatPaise(p.monthlyPricePaise)})
                      </option>
                    ))}
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-sans text-[12px] text-muted">Initial status</span>
                <select
                  value={assignDraft.status}
                  onChange={(e) => setAssignDraft((p) => ({ ...p, status: e.target.value }))}
                  className="bg-background rounded-md px-3 py-2 font-sans text-[14px] text-text"
                >
                  <option value="Active">Active (issues Pending invoice)</option>
                  <option value="Trial">Trial</option>
                </select>
              </label>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsAssignOpen(false)}
                  className="px-4 py-2 rounded-md bg-background font-sans font-semibold text-[13px] text-text"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-4 py-2 rounded-md bg-primary font-sans font-semibold text-[13px] text-surface disabled:opacity-50"
                >
                  {isSubmitting ? 'Assigning...' : 'Assign plan'}
                </button>
              </div>
            </motion.form>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {selectedSubDetail?.subscription && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center px-4"
            role="dialog"
            aria-modal="true"
            aria-label="Subscription details and invoices"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setSelectedSubDetail(null)}
              className="fixed inset-0 bg-text/40 backdrop-blur-[1px]"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              className="relative z-10 w-full max-w-[480px] bg-surface rounded-lg p-6 flex flex-col gap-4 border border-border shadow-xl max-h-[90vh] overflow-y-auto"
            >
              {(() => {
                const sub = selectedSubDetail.subscription;
                const nextStatuses = NEXT_SUB_STATUSES[sub.status] || [];
                const canModify =
                  isSuperAdmin && !['Cancelled', 'Expired'].includes(sub.status);
                return (
                  <>
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="font-sans text-[12px] text-muted">
                          {sub.status} · Renews {formatShortDate(sub.renewalDate)}
                        </p>
                        <h3 className="font-heading font-bold text-[20px] text-text">
                          {sub.cafeName} — {sub.planName}
                        </h3>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedSubDetail(null)}
                        aria-label="Close subscription modal"
                        className="p-1.5 rounded-sm bg-background text-text"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    {canModify && (
                      <form
                        onSubmit={handleUpdateSubscription}
                        className="bg-background rounded-md p-4 flex flex-col gap-3"
                      >
                        <span className="font-heading font-semibold text-[13px] text-text">
                          Modify plan or extend renewal
                        </span>
                        <div className="grid grid-cols-2 gap-3">
                          <label className="flex flex-col gap-1">
                            <span className="font-sans text-[11px] text-muted">Plan</span>
                            <select
                              value={subEditDraft.planId}
                              onChange={(e) =>
                                setSubEditDraft((p) => ({ ...p, planId: e.target.value }))
                              }
                              className="bg-surface rounded px-2.5 py-1.5 font-sans text-[13px] text-text"
                            >
                              {plans
                                .filter((p) => p.isActive)
                                .map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.name}
                                  </option>
                                ))}
                            </select>
                          </label>
                          <label className="flex flex-col gap-1">
                            <span className="font-sans text-[11px] text-muted">
                              Extend days (1–365)
                            </span>
                            <input
                              type="number"
                              min="1"
                              max="365"
                              placeholder="Optional"
                              value={subEditDraft.extendDays}
                              onChange={(e) =>
                                setSubEditDraft((p) => ({ ...p, extendDays: e.target.value }))
                              }
                              className="bg-surface rounded px-2.5 py-1.5 font-sans text-[13px] text-text"
                            />
                          </label>
                        </div>
                        <button
                          type="submit"
                          disabled={isSubmitting}
                          className="self-end px-3 py-1.5 rounded-sm bg-primary text-surface font-sans font-semibold text-[12px] disabled:opacity-50"
                        >
                          Apply update
                        </button>
                      </form>
                    )}

                    {canModify && nextStatuses.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-sans text-[12px] text-muted mr-1">
                          Transition status:
                        </span>
                        {nextStatuses.map((st) => (
                          <button
                            key={st}
                            type="button"
                            disabled={isSubmitting}
                            onClick={() => handleChangeSubStatus(sub.id, st)}
                            className={`px-3 py-1 rounded-sm font-sans text-[12px] font-semibold ${
                              st === 'Cancelled' || st === 'Expired'
                                ? 'bg-danger/10 text-danger'
                                : 'bg-secondary text-primary'
                            }`}
                          >
                            {st}
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="flex flex-col gap-1.5">
                      <span className="font-sans text-[12px] text-muted">Recent invoices</span>
                      {(selectedSubDetail.invoices || []).length === 0 ? (
                        <p className="font-sans text-[13px] text-muted bg-background rounded-md p-3">
                          No invoices issued yet.
                        </p>
                      ) : (
                        <ul className="bg-background rounded-md p-3 flex flex-col gap-2 font-sans text-[12px]">
                          {selectedSubDetail.invoices.map((inv) => (
                            <li
                              key={inv.id}
                              className="flex items-center justify-between gap-2 border-b border-border last:border-b-0 pb-1.5 last:pb-0"
                            >
                              <div>
                                <span className="font-mono text-text">{inv.invoiceNumber}</span>
                                <span className="block text-muted">
                                  {inv.planNameSnapshot} · {formatShortDate(inv.issuedAt)}
                                </span>
                              </div>
                              <div className="text-right">
                                <span className="font-semibold text-text">
                                  {formatPaise(inv.amountPaise)}
                                </span>
                                <span
                                  className={`block ${
                                    inv.status === 'Failed' ? 'text-danger' : 'text-muted'
                                  }`}
                                >
                                  {inv.status}
                                </span>
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </>
                );
              })()}
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
