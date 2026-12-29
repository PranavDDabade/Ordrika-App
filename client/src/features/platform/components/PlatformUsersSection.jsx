import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { RefreshCw, Search, Shield, X } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import {
  formatPlatformRoleLabel,
  getPlatformAuditLogDetails,
  getPlatformAuditLogs,
  getPlatformUserDetails,
  getPlatformUsers,
  invitePlatformUser,
  updatePlatformUserStatus,
} from '../../../services/platformService';
import PageHeader from '../../admin/components/PageHeader';

function formatTimestamp(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

const STANDARD_AUDIT_ACTIONS = [
  'admin.order.status_updated',
  'kitchen.order.status_updated',
  'waiter.order.served',
  'waiter.assistance.acknowledged',
  'admin.menu.created',
  'admin.menu.updated',
  'admin.staff.invited',
];

const SENSITIVE_AUDIT_ACTIONS = [
  'platform.cafe.status_updated',
  'platform.user.invited',
  'platform.user.status_updated',
  'platform.plan.created',
  'platform.plan.updated',
  'platform.subscription.assigned',
];

export default function PlatformUsersSection({ realtimeTick = 0 }) {
  const { user: currentUser } = useAuth();
  const isSuperAdmin = currentUser?.role === 'super_admin';
  const currentUserId = currentUser?.id;

  // Users directory state
  const [users, setUsers] = useState([]);
  const [userPagination, setUserPagination] = useState({ page: 1, limit: 15, total: 0, totalPages: 1 });
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [usersPage, setUsersPage] = useState(1);

  // Audit logs state
  const [logs, setLogs] = useState([]);
  const [logPagination, setLogPagination] = useState({ page: 1, limit: 15, total: 0, totalPages: 1 });
  const [actionFilter, setActionFilter] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [logsPage, setLogsPage] = useState(1);

  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [selectedUser, setSelectedUser] = useState(null);
  const [userConfirm, setUserConfirm] = useState(null); // { user, targetStatus }
  const [selectedLog, setSelectedLog] = useState(null);

  const [isInviteOpen, setIsInviteOpen] = useState(false);
  const [inviteName, setInviteName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteResult, setInviteResult] = useState(null);
  const [copiedInvite, setCopiedInvite] = useState(false);

  const loadAll = useCallback(
    async ({ silent = false } = {}) => {
      if (!silent) {
        setIsLoading(true);
      }
      setError('');
      try {
        const [usersRes, logsRes] = await Promise.all([
          getPlatformUsers({
            role: roleFilter || undefined,
            status: statusFilter || undefined,
            search: searchInput.trim() || undefined,
            page: usersPage,
            limit: 15,
          }),
          getPlatformAuditLogs({
            startDate: startDate || undefined,
            endDate: endDate || undefined,
            action: actionFilter || undefined,
            page: logsPage,
            limit: 15,
          }),
        ]);
        setUsers(usersRes.users);
        setUserPagination(usersRes.pagination);
        setLogs(logsRes.logs);
        setLogPagination(logsRes.pagination);
      } catch (err) {
        setError(err?.message || 'Unable to load directory or audit logs.');
      } finally {
        setIsLoading(false);
      }
    },
    [roleFilter, statusFilter, searchInput, usersPage, startDate, endDate, actionFilter, logsPage]
  );

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (realtimeTick > 0) {
      loadAll({ silent: true });
    }
  }, [realtimeTick, loadAll]);

  const handleOpenUser = async (userId) => {
    setActionError('');
    try {
      const detail = await getPlatformUserDetails(userId);
      setSelectedUser(detail);
    } catch (err) {
      setActionError(err?.message || 'Unable to load user details.');
    }
  };

  const handleConfirmUserStatus = async () => {
    if (!userConfirm || isSubmitting) return;
    setIsSubmitting(true);
    setActionError('');
    try {
      const updated = await updatePlatformUserStatus(userConfirm.user.id, userConfirm.targetStatus);
      setUserConfirm(null);
      if (updated) {
        setSelectedUser(updated);
      }
      await loadAll({ silent: true });
    } catch (err) {
      setActionError(err?.message || 'Unable to update user status.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleInviteAdmin = async (event) => {
    event.preventDefault();
    if (!isSuperAdmin || isSubmitting) return;
    const cleanName = inviteName.trim();
    const cleanEmail = inviteEmail.trim();
    if (!cleanName || !cleanEmail) return;

    setIsSubmitting(true);
    setActionError('');
    try {
      const res = await invitePlatformUser({
        name: cleanName,
        email: cleanEmail,
        role: 'support_admin',
      });
      setInviteName('');
      setInviteEmail('');
      setIsInviteOpen(false);
      await loadAll({ silent: true });

      if (res?.inviteToken) {
        setInviteResult({
          name: res.user?.name || cleanName,
          email: res.user?.email || cleanEmail,
          inviteUrl: `${window.location.origin}/accept-invite?token=${encodeURIComponent(res.inviteToken)}`,
          deliveryStatus: res.deliveryStatus || 'pending_manual_delivery',
        });
      }
    } catch (err) {
      setActionError(err?.message || 'Unable to invite platform support administrator.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleInspectLog = async (eventId) => {
    setActionError('');
    try {
      const detail = await getPlatformAuditLogDetails(eventId);
      setSelectedLog(detail);
    } catch (err) {
      setActionError(err?.message || 'Unable to load security event details.');
    }
  };

  const auditActionOptions = isSuperAdmin
    ? [...SENSITIVE_AUDIT_ACTIONS, ...STANDARD_AUDIT_ACTIONS]
    : STANDARD_AUDIT_ACTIONS;

  return (
    <>
      <PageHeader
        title="Users & security"
        subtitle="Secure access and immutable audit activity across every cafe."
        actionLabel={isSuperAdmin ? 'Invite support admin' : 'Refresh directory'}
        feedbackLabel={isSuperAdmin ? null : 'Updated'}
        onAction={() => {
          setActionError('');
          if (isSuperAdmin) {
            setIsInviteOpen(true);
          } else {
            loadAll({ silent: false });
          }
        }}
      />

      <div className="w-full flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[200px] max-w-[280px]">
          <Search className="w-3.5 h-3.5 text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => {
              setSearchInput(e.target.value);
              setUsersPage(1);
            }}
            placeholder="Search name or email…"
            aria-label="Search users"
            className="w-full bg-surface border border-border rounded-md pl-8 pr-3 py-1.5 font-sans text-[13px] text-text placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-primary"
          />
        </div>

        <select
          value={roleFilter}
          onChange={(e) => {
            setRoleFilter(e.target.value);
            setUsersPage(1);
          }}
          aria-label="Filter users by role"
          className="bg-surface border border-border rounded-md px-3 py-1.5 font-sans text-[13px] text-text"
        >
          <option value="">All roles</option>
          <option value="owner">Cafe owner</option>
          <option value="manager">Manager</option>
          <option value="kitchen">Kitchen</option>
          <option value="waiter">Waiter</option>
          <option value="support_admin">Support admin</option>
          {isSuperAdmin && <option value="super_admin">Super admin</option>}
        </select>

        <select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setUsersPage(1);
          }}
          aria-label="Filter users by status"
          className="bg-surface border border-border rounded-md px-3 py-1.5 font-sans text-[13px] text-text"
        >
          <option value="">All statuses</option>
          <option value="Active">Active</option>
          <option value="On shift">On shift</option>
          <option value="Off shift">Off shift</option>
          <option value="Invite pending">Invite pending</option>
          <option value="Suspended">Suspended</option>
        </select>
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
              onClick={() => loadAll({ silent: false })}
              className="inline-flex items-center gap-1.5 font-semibold underline"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Retry
            </button>
          )}
        </div>
      )}

      <motion.section
        aria-label="User directory"
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24 }}
        className="w-full bg-surface rounded-lg overflow-hidden"
      >
        <div className="w-full p-5 flex items-start justify-between gap-4">
          <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
            User directory
          </h2>
          <span className="font-sans text-[12px] text-muted">
            {userPagination.total} matching account(s)
          </span>
        </div>

        <div className="w-full overflow-x-auto">
          <div className="min-w-[740px]">
            <div className="bg-background p-3 grid grid-cols-6 gap-4">
              <span className="font-sans text-[12px] text-muted">Name</span>
              <span className="font-sans text-[12px] text-muted">Email</span>
              <span className="font-sans text-[12px] text-muted">Role</span>
              <span className="font-sans text-[12px] text-muted">Workspace</span>
              <span className="font-sans text-[12px] text-muted">Status</span>
              <span className="font-sans text-[12px] text-muted">Action</span>
            </div>

            {isLoading ? (
              <div className="p-8 text-center font-sans text-[14px] text-muted">
                Loading user directory...
              </div>
            ) : users.length === 0 ? (
              <div className="p-8 text-center font-sans text-[14px] text-muted">
                No users match the current filters.
              </div>
            ) : (
              users.map((u) => (
                <div
                  key={u.id}
                  className="p-4 grid grid-cols-6 gap-4 items-center border-b border-border last:border-b-0 font-sans text-[14px] text-text hover:bg-background/40 transition-colors"
                >
                  <span>
                    {u.name}
                    {u.id === currentUserId ? ' (You)' : ''}
                  </span>
                  <span className="truncate">{u.email}</span>
                  <span>{formatPlatformRoleLabel(u.role)}</span>
                  <span>{u.workspaceName}</span>
                  <span className={u.status === 'Suspended' ? 'text-danger' : ''}>
                    {u.status}
                  </span>
                  <div>
                    <button
                      type="button"
                      onClick={() => handleOpenUser(u.id)}
                      className="font-sans text-[14px] text-text hover:text-primary hover:underline"
                    >
                      View user
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {userPagination.totalPages > 1 && (
          <div className="px-5 py-3 border-t border-border flex items-center justify-between font-sans text-[12px] text-muted">
            <span>
              Page {userPagination.page} of {userPagination.totalPages}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={usersPage <= 1}
                onClick={() => setUsersPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1 rounded-sm bg-background text-text disabled:opacity-40"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={usersPage >= userPagination.totalPages}
                onClick={() => setUsersPage((p) => p + 1)}
                className="px-3 py-1 rounded-sm bg-background text-text disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </motion.section>

      <motion.section
        aria-label="Security activity"
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, delay: 0.06 }}
        className="w-full bg-surface rounded-lg overflow-hidden"
      >
        <div className="w-full p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-primary" />
            <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
              Security &amp; audit activity
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2 font-sans text-[12px]">
            <select
              value={actionFilter}
              onChange={(e) => {
                setActionFilter(e.target.value);
                setLogsPage(1);
              }}
              aria-label="Filter audit logs by event type"
              className="bg-background border border-border rounded-sm px-2.5 py-1 text-text"
            >
              <option value="">All event types</option>
              {auditActionOptions.map((act) => (
                <option key={act} value={act}>
                  {act}
                </option>
              ))}
            </select>

            <input
              type="date"
              value={startDate}
              max={endDate || undefined}
              aria-label="Audit log start date"
              onChange={(e) => {
                setStartDate(e.target.value);
                setLogsPage(1);
              }}
              className="bg-background border border-border rounded-sm px-2 py-1 text-text"
            />
            <span className="text-muted">to</span>
            <input
              type="date"
              value={endDate}
              min={startDate || undefined}
              aria-label="Audit log end date"
              onChange={(e) => {
                setEndDate(e.target.value);
                setLogsPage(1);
              }}
              className="bg-background border border-border rounded-sm px-2 py-1 text-text"
            />
          </div>
        </div>

        <div className="w-full overflow-x-auto">
          <div className="min-w-[700px]">
            <div className="bg-background p-3 grid grid-cols-5 gap-4">
              <span className="font-sans text-[12px] text-muted">Event</span>
              <span className="font-sans text-[12px] text-muted">Action</span>
              <span className="font-sans text-[12px] text-muted">User</span>
              <span className="font-sans text-[12px] text-muted">Workspace</span>
              <span className="font-sans text-[12px] text-muted">Time &amp; details</span>
            </div>

            {isLoading ? (
              <div className="p-8 text-center font-sans text-[14px] text-muted">
                Loading security logs...
              </div>
            ) : logs.length === 0 ? (
              <div className="p-8 text-center font-sans text-[14px] text-muted">
                No security events match the current filter.
              </div>
            ) : (
              logs.map((item) => (
                <div
                  key={item.id}
                  className="p-4 grid grid-cols-5 gap-4 items-center border-b border-border last:border-b-0 font-sans text-[13px] text-text hover:bg-background/40 transition-colors"
                >
                  <span>{item.event}</span>
                  <span className="font-mono text-[11px] text-muted truncate">
                    {item.action || '—'}
                  </span>
                  <span>{item.userName}</span>
                  <span>{item.workspaceName}</span>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted">{formatTimestamp(item.occurredAt)}</span>
                    <button
                      type="button"
                      onClick={() => handleInspectLog(item.id)}
                      className="text-primary hover:underline text-[12px] font-semibold"
                    >
                      Inspect
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {logPagination.totalPages > 1 && (
          <div className="px-5 py-3 border-t border-border flex items-center justify-between font-sans text-[12px] text-muted">
            <span>
              Page {logPagination.page} of {logPagination.totalPages} · {logPagination.total} events
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={logsPage <= 1}
                onClick={() => setLogsPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1 rounded-sm bg-background text-text disabled:opacity-40"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={logsPage >= logPagination.totalPages}
                onClick={() => setLogsPage((p) => p + 1)}
                className="px-3 py-1 rounded-sm bg-background text-text disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </motion.section>

      <AnimatePresence>
        {selectedUser && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center px-4"
            role="dialog"
            aria-modal="true"
            aria-label={`User ${selectedUser.name} details`}
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setSelectedUser(null)}
              className="fixed inset-0 bg-text/40 backdrop-blur-[1px]"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              className="relative z-10 w-full max-w-[420px] bg-surface rounded-lg p-6 flex flex-col gap-4 border border-border shadow-xl"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-sans text-[12px] text-muted">
                    {selectedUser.email} · {selectedUser.workspaceName}
                  </p>
                  <h3 className="font-heading font-bold text-[20px] text-text">
                    {selectedUser.name}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedUser(null)}
                  aria-label="Close user modal"
                  className="p-1.5 rounded-sm bg-background text-text"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3 font-sans text-[13px]">
                <div className="bg-background rounded-md p-3">
                  <span className="text-[11px] text-muted block">Role</span>
                  <span className="font-semibold text-text">
                    {formatPlatformRoleLabel(selectedUser.role)}
                  </span>
                </div>
                <div className="bg-background rounded-md p-3">
                  <span className="text-[11px] text-muted block">Status</span>
                  <span className="font-semibold text-text">{selectedUser.status}</span>
                </div>
                <div className="bg-background rounded-md p-3">
                  <span className="text-[11px] text-muted block">Created</span>
                  <span className="text-text">{formatTimestamp(selectedUser.createdAt)}</span>
                </div>
                {selectedUser.lastLoginAt !== undefined && (
                  <div className="bg-background rounded-md p-3">
                    <span className="text-[11px] text-muted block">Last login</span>
                    <span className="text-text">{formatTimestamp(selectedUser.lastLoginAt)}</span>
                  </div>
                )}
              </div>

              {(() => {
                const isSelf = selectedUser.id === currentUserId;
                const isProtectedSuper = selectedUser.role === 'super_admin';
                const isPendingInvite = selectedUser.status === 'Invite pending';
                const canChangeStatus =
                  isSuperAdmin && !isSelf && !isProtectedSuper && !isPendingInvite;

                return (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border">
                    {!isSuperAdmin ? (
                      <span className="font-sans text-[12px] text-muted">
                        Status changes require Super admin permissions.
                      </span>
                    ) : isSelf || isProtectedSuper || isPendingInvite ? (
                      <span className="font-sans text-[12px] text-muted">
                        {isProtectedSuper
                          ? 'Protected super_admin account'
                          : isSelf
                            ? 'Cannot modify current session'
                            : 'Invitation pending acceptance'}
                      </span>
                    ) : (
                      <div className="flex items-center gap-2">
                        {selectedUser.status !== 'Suspended' ? (
                          <button
                            type="button"
                            onClick={() =>
                              setUserConfirm({ user: selectedUser, targetStatus: 'Suspended' })
                            }
                            className="px-4 py-2 rounded-md bg-danger text-surface font-sans font-semibold text-[13px]"
                          >
                            Suspend user
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              setUserConfirm({ user: selectedUser, targetStatus: 'Active' })
                            }
                            className="px-4 py-2 rounded-md bg-primary text-surface font-sans font-semibold text-[13px]"
                          >
                            Activate user
                          </button>
                        )}
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => setSelectedUser(null)}
                      className="px-4 py-2 rounded-md bg-background font-sans font-semibold text-[13px] text-text"
                    >
                      Close
                    </button>
                  </div>
                );
              })()}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {userConfirm && (
          <div
            className="fixed inset-0 z-[60] flex items-center justify-center px-4"
            role="dialog"
            aria-modal="true"
            aria-label="Confirm user status change"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setUserConfirm(null)}
              className="fixed inset-0 bg-text/50 backdrop-blur-[1px]"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              className="relative z-10 w-full max-w-[380px] bg-surface rounded-lg p-6 flex flex-col gap-4 border border-border shadow-xl"
            >
              <h3 className="font-heading font-bold text-[18px] text-text">
                {userConfirm.targetStatus === 'Suspended'
                  ? `Suspend ${userConfirm.user.name}?`
                  : `Activate ${userConfirm.user.name}?`}
              </h3>
              <p className="font-sans text-[13px] text-muted">
                {userConfirm.targetStatus === 'Suspended'
                  ? 'Suspending revokes all active JWT sessions for this account immediately.'
                  : 'Activating permits this user to sign in again.'}
              </p>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setUserConfirm(null)}
                  className="px-4 py-2 rounded-md bg-background font-sans font-semibold text-[13px] text-text"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={handleConfirmUserStatus}
                  className={`px-4 py-2 rounded-md font-sans font-semibold text-[13px] text-surface disabled:opacity-50 ${
                    userConfirm.targetStatus === 'Suspended' ? 'bg-danger' : 'bg-primary'
                  }`}
                >
                  {isSubmitting ? 'Updating...' : `Confirm ${userConfirm.targetStatus}`}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {selectedLog && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center px-4"
            role="dialog"
            aria-modal="true"
            aria-label="Security event details"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setSelectedLog(null)}
              className="fixed inset-0 bg-text/40 backdrop-blur-[1px]"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              className="relative z-10 w-full max-w-[440px] bg-surface rounded-lg p-6 flex flex-col gap-3 border border-border shadow-xl"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span className="font-mono text-[11px] text-primary">
                    {selectedLog.action || 'audit.event'}
                  </span>
                  <h3 className="font-heading font-bold text-[18px] text-text">
                    {selectedLog.event}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedLog(null)}
                  aria-label="Close audit log modal"
                  className="p-1.5 rounded-sm bg-background text-text"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="bg-background rounded-md p-4 flex flex-col gap-1.5 font-sans text-[13px]">
                <div>
                  <span className="text-muted">Actor: </span>
                  <span className="text-text">{selectedLog.userName}</span>
                </div>
                <div>
                  <span className="text-muted">Workspace: </span>
                  <span className="text-text">{selectedLog.workspaceName}</span>
                </div>
                <div>
                  <span className="text-muted">Occurred: </span>
                  <span className="text-text">{formatTimestamp(selectedLog.occurredAt)}</span>
                </div>
                {(selectedLog.previousStatus || selectedLog.newStatus) && (
                  <div>
                    <span className="text-muted">Transition: </span>
                    <span className="text-text">
                      {selectedLog.previousStatus || '—'} → {selectedLog.newStatus || '—'}
                    </span>
                  </div>
                )}
                {selectedLog.orderNumber != null && (
                  <div>
                    <span className="text-muted">Order: </span>
                    <span className="text-text">#{selectedLog.orderNumber}</span>
                  </div>
                )}
                {selectedLog.tableNumber && (
                  <div>
                    <span className="text-muted">Table: </span>
                    <span className="text-text">{selectedLog.tableNumber}</span>
                  </div>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {isInviteOpen && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center px-4"
            role="dialog"
            aria-modal="true"
            aria-label="Invite support administrator"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsInviteOpen(false)}
              className="fixed inset-0 bg-text/40 backdrop-blur-[1px]"
            />
            <motion.form
              onSubmit={handleInviteAdmin}
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              className="relative z-10 w-full max-w-[420px] bg-surface rounded-lg p-6 flex flex-col gap-4 border border-border shadow-xl"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-heading font-bold text-[20px] text-text">
                  Invite support administrator
                </h3>
                <button
                  type="button"
                  onClick={() => setIsInviteOpen(false)}
                  aria-label="Close invite modal"
                  className="p-1.5 rounded-sm bg-background text-text"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="font-sans text-[12px] text-muted">
                Platform invitations provision <strong>Support admin</strong> access only.
                Super admin promotion cannot be issued from UI invitations.
              </p>
              <label className="flex flex-col gap-1">
                <span className="font-sans text-[12px] text-muted">Full name</span>
                <input
                  type="text"
                  required
                  placeholder="e.g. Jordan Lee"
                  value={inviteName}
                  onChange={(e) => setInviteName(e.target.value)}
                  className="bg-background rounded-md px-3 py-2.5 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-sans text-[12px] text-muted">Email</span>
                <input
                  type="email"
                  required
                  placeholder="jordan@ordrika.com"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  className="bg-background rounded-md px-3 py-2.5 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </label>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsInviteOpen(false)}
                  className="px-4 py-2.5 rounded-md bg-background font-sans font-semibold text-[14px] text-text"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-5 py-2.5 rounded-md bg-primary font-sans font-semibold text-[14px] text-surface disabled:opacity-50"
                >
                  {isSubmitting ? 'Creating...' : 'Create invite'}
                </button>
              </div>
            </motion.form>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {inviteResult && (
          <div
            className="fixed inset-0 z-[60] flex items-center justify-center px-4"
            role="dialog"
            aria-modal="true"
            aria-label="Platform invitation link"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setInviteResult(null)}
              className="fixed inset-0 bg-text/50 backdrop-blur-[1px]"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              className="relative z-10 w-full max-w-[460px] bg-surface rounded-lg p-6 flex flex-col gap-4 border border-border shadow-xl"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-heading font-bold text-[18px] text-text">
                  Invitation created for {inviteResult.name}
                </h3>
                <button
                  type="button"
                  onClick={() => setInviteResult(null)}
                  className="p-1.5 rounded-sm bg-background text-text"
                  aria-label="Close invitation link modal"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="font-sans text-[13px] text-muted">
                {inviteResult.deliveryStatus === 'sent' ? (
                  <>
                    We emailed the invitation to <strong>{inviteResult.email}</strong>. If it doesn't
                    arrive, share this one-time link yourself.
                  </>
                ) : (
                  <>
                    {inviteResult.deliveryStatus === 'failed'
                      ? "The invitation email couldn't be sent."
                      : "Email isn't set up on this server."}{' '}
                    Share this one-time acceptance link directly with <strong>{inviteResult.email}</strong>.
                  </>
                )}
              </p>
              <code className="font-mono text-[12px] text-text break-all bg-background rounded-md p-3">
                {inviteResult.inviteUrl}
              </code>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (navigator.clipboard?.writeText) {
                      navigator.clipboard.writeText(inviteResult.inviteUrl).catch(() => {});
                    }
                    setCopiedInvite(true);
                    window.setTimeout(() => setCopiedInvite(false), 1500);
                  }}
                  className="px-4 py-2 rounded-md bg-primary font-sans font-semibold text-[13px] text-surface"
                >
                  {copiedInvite ? 'Copied!' : 'Copy invite link'}
                </button>
                <button
                  type="button"
                  onClick={() => setInviteResult(null)}
                  className="px-4 py-2 rounded-md bg-background font-sans font-semibold text-[13px] text-text"
                >
                  Done
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
