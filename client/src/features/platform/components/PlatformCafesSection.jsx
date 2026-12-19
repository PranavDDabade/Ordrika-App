import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { RefreshCw, X } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import {
  getPlatformCafeDetails,
  getPlatformCafes,
  getPlatformOverview,
  updatePlatformCafeStatus,
} from '../../../services/platformService';
import { formatPaise } from '../../../utils/currency';
import PageHeader from '../../admin/components/PageHeader';
import MetricCard from '../../admin/components/MetricCard';

function formatDateLabel(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export default function PlatformCafesSection({ realtimeTick = 0 }) {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'super_admin';

  const [cafes, setCafes] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 15, total: 0, totalPages: 1 });
  const [overviewCounts, setOverviewCounts] = useState({
    totalCafes: 0,
    activeCafes: 0,
    trialCafes: 0,
    pastDueCafes: 0,
    suspendedCafes: 0,
  });

  const [statusFilter, setStatusFilter] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);

  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');

  const [selectedCafe, setSelectedCafe] = useState(null);
  const [isLoadingDetails, setIsLoadingDetails] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Confirmation modal state: { cafe, targetStatus: 'Active' | 'Suspended', reason: '' }
  const [statusConfirm, setStatusConfirm] = useState(null);

  const loadDirectory = useCallback(
    async ({ silent = false } = {}) => {
      if (!silent) {
        setIsLoading(true);
      }
      setError('');
      try {
        const [dirRes, ovRes] = await Promise.all([
          getPlatformCafes({
            status: statusFilter || undefined,
            search: searchQuery.trim() || undefined,
            page,
            limit: 15,
          }),
          getPlatformOverview(),
        ]);
        setCafes(dirRes.cafes);
        setPagination(dirRes.pagination);
        if (ovRes) {
          setOverviewCounts({
            totalCafes: ovRes.totalCafes || 0,
            activeCafes: ovRes.activeCafes || 0,
            trialCafes: ovRes.trialCafes || 0,
            pastDueCafes: ovRes.pastDueCafes || 0,
            suspendedCafes: ovRes.suspendedCafes || 0,
          });
        }
      } catch (err) {
        setError(err?.message || 'Unable to load cafe directory.');
      } finally {
        setIsLoading(false);
      }
    },
    [statusFilter, searchQuery, page]
  );

  useEffect(() => {
    loadDirectory();
  }, [loadDirectory]);

  useEffect(() => {
    if (realtimeTick > 0) {
      loadDirectory({ silent: true });
    }
  }, [realtimeTick, loadDirectory]);

  const handleOpenCafe = async (cafeId) => {
    setIsLoadingDetails(true);
    setActionError('');
    try {
      const detail = await getPlatformCafeDetails(cafeId);
      setSelectedCafe(detail);
    } catch (err) {
      setActionError(err?.message || 'Unable to load cafe details.');
    } finally {
      setIsLoadingDetails(false);
    }
  };

  const handleConfirmStatusChange = async (event) => {
    event.preventDefault();
    if (!statusConfirm || isSubmitting) return;
    const { cafe, targetStatus, reason } = statusConfirm;
    if (targetStatus === 'Suspended' && !String(reason || '').trim()) {
      setActionError('A reason is required when suspending a cafe.');
      return;
    }

    setIsSubmitting(true);
    setActionError('');
    try {
      const updated = await updatePlatformCafeStatus(cafe.id, {
        status: targetStatus,
        reason,
      });
      setStatusConfirm(null);
      if (updated) {
        setSelectedCafe(updated);
      }
      await loadDirectory({ silent: true });
    } catch (err) {
      setActionError(err?.message || 'Unable to update cafe status.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const activationRate = (
    (overviewCounts.activeCafes / Math.max(1, overviewCounts.totalCafes)) *
    100
  ).toFixed(1);

  return (
    <>
      <PageHeader
        title="Cafes"
        subtitle="Support and manage the businesses growing with CafeFlow."
        actionLabel="Refresh directory"
        feedbackLabel="Updated"
        disabled={isLoading}
        onAction={() => loadDirectory({ silent: false })}
      />

      <section
        aria-label="Cafes summary"
        className="w-full grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
      >
        <MetricCard
          label="Total cafes"
          value={isLoading ? '...' : String(overviewCounts.totalCafes)}
          trend="Registered workspaces"
          index={0}
        />
        <MetricCard
          label="Active cafes"
          value={isLoading ? '...' : String(overviewCounts.activeCafes)}
          trend={`${activationRate}% activation rate`}
          index={1}
        />
        <MetricCard
          label="On trial"
          value={isLoading ? '...' : String(overviewCounts.trialCafes)}
          trend={`${overviewCounts.pastDueCafes} past due`}
          index={2}
        />
        <MetricCard
          label="Suspended"
          value={isLoading ? '...' : String(overviewCounts.suspendedCafes)}
          trend="Staff sessions revoked"
          index={3}
        />
      </section>

      <div className="w-full flex flex-wrap items-center gap-2 sm:gap-3">
        {[
          { id: '', label: `All cafes ${overviewCounts.totalCafes}`, tone: 'bg-secondary/70 text-primary' },
          { id: 'Active', label: `Active ${overviewCounts.activeCafes}`, tone: 'bg-secondary text-primary' },
          { id: 'Trial', label: `Trial ${overviewCounts.trialCafes}`, tone: 'bg-warning text-text' },
          { id: 'Past due', label: `Past due ${overviewCounts.pastDueCafes}`, tone: 'bg-[#F9EAE8] text-danger' },
          { id: 'Suspended', label: `Suspended ${overviewCounts.suspendedCafes}`, tone: 'bg-[#F9EAE8] text-danger' },
        ].map((tab) => {
          const active = statusFilter === tab.id;
          return (
            <motion.button
              key={tab.id || 'all'}
              type="button"
              onClick={() => {
                setStatusFilter(tab.id);
                setPage(1);
              }}
              whileHover={{ scale: 1.03 }}
              whileTap={{ scale: 0.96 }}
              aria-pressed={active}
              className={`px-3 py-1 rounded-sm font-sans font-normal text-[12px] leading-[18px] whitespace-nowrap transition-colors ${tab.tone} ${
                active ? 'font-semibold ring-1 ring-primary/40' : ''
              }`}
            >
              {tab.label}
            </motion.button>
          );
        })}

        <input
          type="search"
          value={searchQuery}
          onChange={(e) => {
            setSearchQuery(e.target.value);
            setPage(1);
          }}
          placeholder="Search cafe name or slug…"
          aria-label="Search cafe name or slug"
          className="bg-surface border border-border px-3 py-1 font-sans font-normal text-[12px] leading-[18px] text-text placeholder:text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm min-w-[210px]"
        />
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
              onClick={() => loadDirectory({ silent: false })}
              className="inline-flex items-center gap-1.5 font-semibold underline"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Retry
            </button>
          )}
        </div>
      )}

      <motion.section
        aria-label="Cafe directory"
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, delay: 0.08 }}
        className="w-full bg-surface rounded-lg overflow-hidden"
      >
        <div className="w-full p-5 flex items-start justify-between gap-4">
          <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
            Cafe directory
          </h2>
          <button
            type="button"
            onClick={() => {
              setStatusFilter('');
              setSearchQuery('');
              setPage(1);
            }}
            className="font-sans font-normal text-[12px] leading-[18px] text-primary hover:underline whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
          >
            View all records
          </button>
        </div>

        <div className="w-full overflow-x-auto">
          <div className="min-w-[740px]">
            <div className="bg-background p-3 grid grid-cols-6 gap-4">
              <span className="font-sans text-[12px] text-muted">Cafe</span>
              <span className="font-sans text-[12px] text-muted">Location</span>
              <span className="font-sans text-[12px] text-muted">Plan</span>
              <span className="font-sans text-[12px] text-muted">Orders / Staff</span>
              <span className="font-sans text-[12px] text-muted">Status</span>
              <span className="font-sans text-[12px] text-muted">Action</span>
            </div>

            {isLoading ? (
              <div className="p-8 text-center font-sans text-[14px] text-muted">
                Loading cafe directory...
              </div>
            ) : cafes.length === 0 ? (
              <div className="p-8 text-center font-sans text-[14px] text-muted">
                No cafes match the current filter.
              </div>
            ) : (
              cafes.map((cafe) => (
                <div
                  key={cafe.id}
                  className="p-4 grid grid-cols-6 gap-4 items-center border-b border-border last:border-b-0 font-sans font-normal text-[14px] leading-[22px] text-text hover:bg-background/40 transition-colors"
                >
                  <div>
                    <span className="block">{cafe.name}</span>
                    <span className="block font-mono text-[11px] text-muted">{cafe.slug}</span>
                  </div>
                  <span>{cafe.location || '—'}</span>
                  <span>
                    {cafe.subscription?.planName
                      ? `${cafe.subscription.planName} (${cafe.subscription.status})`
                      : 'No plan'}
                  </span>
                  <span>
                    {cafe.orderCount} · {cafe.userCount}
                  </span>
                  <span className={cafe.status === 'Suspended' ? 'text-danger font-medium' : ''}>
                    {cafe.status}
                  </span>
                  <div>
                    <button
                      type="button"
                      disabled={isLoadingDetails}
                      onClick={() => handleOpenCafe(cafe.id)}
                      className="font-sans font-normal text-[14px] leading-[22px] text-text hover:text-primary hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
                    >
                      {isSuperAdmin ? 'Manage' : 'View details'}
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {pagination.totalPages > 1 && (
          <div className="px-5 py-3 border-t border-border flex items-center justify-between font-sans text-[12px] text-muted">
            <span>
              Page {pagination.page} of {pagination.totalPages} · {pagination.total} cafes
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={pagination.page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1 rounded-sm bg-background text-text disabled:opacity-40"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={pagination.page >= pagination.totalPages}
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
        {selectedCafe && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center px-4"
            role="dialog"
            aria-modal="true"
            aria-label={`Manage ${selectedCafe.name}`}
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setSelectedCafe(null)}
              className="fixed inset-0 bg-text/40 backdrop-blur-[1px]"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              className="relative z-10 w-full max-w-[480px] bg-surface rounded-lg p-6 flex flex-col gap-4 border border-border shadow-xl max-h-[90vh] overflow-y-auto"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-sans text-[12px] text-muted">
                    {selectedCafe.slug} · {selectedCafe.location || 'No location'}
                  </p>
                  <h3 className="font-heading font-bold text-[20px] leading-[28px] text-text">
                    {selectedCafe.name}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedCafe(null)}
                  aria-label="Close cafe modal"
                  className="p-1.5 rounded-sm bg-background text-text"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3 font-sans text-[13px]">
                <div className="bg-background rounded-md p-3">
                  <span className="text-[11px] text-muted block">Status</span>
                  <span className="font-semibold text-text">{selectedCafe.status}</span>
                </div>
                <div className="bg-background rounded-md p-3">
                  <span className="text-[11px] text-muted block">Activity</span>
                  <span className="font-semibold text-text">
                    {selectedCafe.orderCount} orders · {selectedCafe.staffCount} staff
                  </span>
                </div>
                <div className="bg-background rounded-md p-3">
                  <span className="text-[11px] text-muted block">Contact</span>
                  <span className="text-text break-all">{selectedCafe.contactEmail}</span>
                </div>
                <div className="bg-background rounded-md p-3">
                  <span className="text-[11px] text-muted block">Subscription</span>
                  <span className="text-text">
                    {selectedCafe.subscription
                      ? `${selectedCafe.subscription.planName || 'Plan'} (${formatPaise(selectedCafe.subscription.monthlyPricePaise || 0)}/mo) · ${selectedCafe.subscription.status}`
                      : 'None assigned'}
                  </span>
                </div>
              </div>

              {selectedCafe.suspensionReason && (
                <div className="bg-danger/10 border border-danger/25 rounded-md p-3 font-sans text-[12px] text-danger">
                  Suspension reason: {selectedCafe.suspensionReason}
                </div>
              )}

              {selectedCafe.recentActivity?.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <span className="font-sans text-[12px] text-muted">Recent cafe events</span>
                  <ul className="bg-background rounded-md p-3 flex flex-col gap-1.5 font-sans text-[12px] text-text">
                    {selectedCafe.recentActivity.slice(0, 5).map((evt) => (
                      <li key={evt.id} className="flex items-center justify-between gap-2">
                        <span>{evt.event}</span>
                        <span className="text-muted shrink-0">
                          {formatDateLabel(evt.occurredAt)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border">
                {!isSuperAdmin ? (
                  <span className="font-sans text-[12px] text-muted">
                    Cafe activation &amp; suspension require Super admin permissions.
                  </span>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    {selectedCafe.status !== 'Suspended' && (
                      <button
                        type="button"
                        disabled={isSubmitting}
                        onClick={() =>
                          setStatusConfirm({
                            cafe: selectedCafe,
                            targetStatus: 'Suspended',
                            reason: '',
                          })
                        }
                        className="px-4 py-2 rounded-md bg-danger text-surface font-sans font-semibold text-[13px] disabled:opacity-50"
                      >
                        Suspend cafe
                      </button>
                    )}
                    {selectedCafe.status !== 'Active' && (
                      <button
                        type="button"
                        disabled={isSubmitting}
                        onClick={() =>
                          setStatusConfirm({
                            cafe: selectedCafe,
                            targetStatus: 'Active',
                            reason: '',
                          })
                        }
                        className="px-4 py-2 rounded-md bg-primary text-surface font-sans font-semibold text-[13px] disabled:opacity-50"
                      >
                        Activate cafe
                      </button>
                    )}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setSelectedCafe(null)}
                  className="px-4 py-2 rounded-md bg-background font-sans font-semibold text-[13px] text-text"
                >
                  Close
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {statusConfirm && (
          <div
            className="fixed inset-0 z-[60] flex items-center justify-center px-4"
            role="dialog"
            aria-modal="true"
            aria-label="Confirm cafe status transition"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setStatusConfirm(null)}
              className="fixed inset-0 bg-text/50 backdrop-blur-[1px]"
            />
            <motion.form
              onSubmit={handleConfirmStatusChange}
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              className="relative z-10 w-full max-w-[400px] bg-surface rounded-lg p-6 flex flex-col gap-4 border border-border shadow-xl"
            >
              <h3 className="font-heading font-bold text-[18px] text-text">
                {statusConfirm.targetStatus === 'Suspended'
                  ? `Suspend "${statusConfirm.cafe.name}"?`
                  : `Activate "${statusConfirm.cafe.name}"?`}
              </h3>
              <p className="font-sans text-[13px] text-muted">
                {statusConfirm.targetStatus === 'Suspended'
                  ? 'Suspending immediately revokes all active staff sessions for this cafe without deleting historical records.'
                  : 'Activating restores cafe operations and allows staff login again.'}
              </p>

              {statusConfirm.targetStatus === 'Suspended' && (
                <label className="flex flex-col gap-1">
                  <span className="font-sans text-[12px] text-muted">
                    Suspension reason (required)
                  </span>
                  <input
                    type="text"
                    required
                    maxLength={300}
                    value={statusConfirm.reason}
                    onChange={(e) =>
                      setStatusConfirm((prev) =>
                        prev ? { ...prev, reason: e.target.value } : null
                      )
                    }
                    placeholder="e.g. Policy violation or billing dispute"
                    className="bg-background rounded-md px-3 py-2.5 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </label>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setStatusConfirm(null)}
                  className="px-4 py-2 rounded-md bg-background font-sans font-semibold text-[13px] text-text"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className={`px-4 py-2 rounded-md font-sans font-semibold text-[13px] text-surface disabled:opacity-50 ${
                    statusConfirm.targetStatus === 'Suspended' ? 'bg-danger' : 'bg-primary'
                  }`}
                >
                  {isSubmitting ? 'Updating...' : `Confirm ${statusConfirm.targetStatus}`}
                </button>
              </div>
            </motion.form>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
