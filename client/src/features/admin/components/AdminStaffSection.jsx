import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { RefreshCw, X } from 'lucide-react';
import PageHeader from './PageHeader';
import {
  getAdminStaff,
  inviteAdminStaff,
  updateAdminStaffMember,
  updateAdminStaffStatus,
} from '../../../services/adminService';
import { useAuth } from '../../../context/AuthContext';

const STATUS_OPTIONS = ['Active', 'On shift', 'Off shift', 'Suspended'];

function formatRoleLabel(role) {
  if (!role) return 'Staff';
  return role.charAt(0).toUpperCase() + role.slice(1);
}

export default function AdminStaffSection({ realtimeTick = 0 }) {
  const { user } = useAuth();
  const isOwner = user?.role === 'owner';
  const currentUserId = user?.id;

  const [members, setMembers] = useState([]);
  const [counts, setCounts] = useState({ managers: 0, kitchen: 0, waiters: 0 });
  const [updatedLabel, setUpdatedLabel] = useState('Synced');

  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [managingMember, setManagingMember] = useState(null);
  const [originalMember, setOriginalMember] = useState(null);
  const [isInviteOpen, setIsInviteOpen] = useState(false);
  const [inviteResult, setInviteResult] = useState(null); // transient one-time invite URL display
  const [copiedInvite, setCopiedInvite] = useState(false);

  const [inviteDraft, setInviteDraft] = useState({
    name: '',
    email: '',
    role: 'waiter',
    floor: '',
    shiftHours: '',
  });

  const loadStaff = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setIsLoading(true);
    }
    setError('');
    try {
      const res = await getAdminStaff();
      setMembers(res.staff);
      setCounts(res.counts);
      setUpdatedLabel('Synced with backend');
    } catch (err) {
      setError(err?.message || 'Unable to load staff roster.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStaff();
  }, [loadStaff]);

  useEffect(() => {
    if (realtimeTick > 0) {
      loadStaff({ silent: true });
    }
  }, [realtimeTick, loadStaff]);

  const canManageMember = (member) => {
    if (!member) return false;
    if (member.id === currentUserId) return false;
    if (member.role === 'owner') return false;
    if (!isOwner && member.role === 'manager') return false;
    return true;
  };

  const handleOpenManage = (member) => {
    setActionError('');
    setOriginalMember(member);
    setManagingMember({
      id: member.id,
      name: member.name,
      email: member.email,
      role: member.role,
      status: member.status,
      floor: member.shiftDetails?.floor || '',
      shiftHours: member.shiftDetails?.shiftHours || '',
    });
  };

  const handleSaveManage = async (event) => {
    event.preventDefault();
    if (!managingMember || !originalMember || isSubmitting) return;
    setIsSubmitting(true);
    setActionError('');

    try {
      let latest = await updateAdminStaffMember(managingMember.id, {
        name: managingMember.name.trim(),
        role: managingMember.role,
        shiftDetails: {
          floor: managingMember.floor.trim(),
          shiftHours: managingMember.shiftHours.trim(),
        },
      });

      if (
        managingMember.status !== originalMember.status &&
        managingMember.status !== 'Invite pending'
      ) {
        latest = await updateAdminStaffStatus(managingMember.id, managingMember.status);
      }

      if (latest) {
        await loadStaff({ silent: true });
      }
      setUpdatedLabel('Updated just now');
      setManagingMember(null);
      setOriginalMember(null);
    } catch (err) {
      setActionError(err?.message || 'Unable to update staff member.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleInviteSubmit = async (event) => {
    event.preventDefault();
    if (isSubmitting) return;
    const cleanName = inviteDraft.name.trim();
    const cleanEmail = inviteDraft.email.trim();
    if (!cleanName || !cleanEmail) return;

    setIsSubmitting(true);
    setActionError('');
    try {
      const res = await inviteAdminStaff({
        name: cleanName,
        email: cleanEmail,
        role: inviteDraft.role,
        floor: inviteDraft.floor.trim(),
        shiftHours: inviteDraft.shiftHours.trim(),
      });
      await loadStaff({ silent: true });
      setInviteDraft({ name: '', email: '', role: 'waiter', floor: '', shiftHours: '' });
      setIsInviteOpen(false);
      setUpdatedLabel('Invitation generated');

      if (res?.inviteToken) {
        setInviteResult({
          name: res.staff?.name || cleanName,
          email: res.staff?.email || cleanEmail,
          inviteUrl: `${window.location.origin}/accept-invite?token=${encodeURIComponent(res.inviteToken)}`,
          expiresAt: res.inviteExpiresAt,
        });
      }
    } catch (err) {
      setActionError(err?.message || 'Unable to invite staff member.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCopyInviteUrl = () => {
    if (!inviteResult?.inviteUrl) return;
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(inviteResult.inviteUrl).catch(() => {});
    }
    setCopiedInvite(true);
    window.setTimeout(() => setCopiedInvite(false), 1500);
  };

  const summaryCards = [
    {
      id: 'managers',
      title: 'Owners & managers',
      value: counts.managers,
      subtitle: 'Cafe operations access',
    },
    {
      id: 'kitchen',
      title: 'Kitchen',
      value: counts.kitchen,
      subtitle: 'Orders & prep board',
    },
    {
      id: 'waiters',
      title: 'Waiters',
      value: counts.waiters,
      subtitle: 'Tables & service',
    },
  ];

  return (
    <>
      <PageHeader
        title="Staff"
        subtitle="The right access for everyone on your team."
        actionLabel="Invite staff"
        feedbackLabel={null}
        onAction={() => {
          setActionError('');
          setIsInviteOpen(true);
        }}
      />

      <section
        aria-label="Staff role counts"
        className="w-full grid grid-cols-1 sm:grid-cols-3 gap-4"
      >
        {summaryCards.map((card, index) => (
          <motion.article
            key={card.id}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            whileHover={{ y: -2 }}
            transition={{ duration: 0.2, delay: index * 0.04 }}
            className="bg-surface rounded-lg p-5 min-h-[128px] flex flex-col items-start gap-1"
          >
            <p className="font-heading font-semibold text-[14px] leading-[20px] text-text">
              {card.title}
            </p>
            <p className="font-heading font-bold text-[32px] leading-[40px] text-primary">
              {card.value}
            </p>
            <p className="font-sans font-normal text-[12px] leading-[18px] text-muted">
              {card.subtitle}
            </p>
          </motion.article>
        ))}
      </section>

      {(error || actionError) && (
        <div
          role="alert"
          className="w-full bg-danger/10 border border-danger/30 text-danger rounded-md px-4 py-3 flex items-center justify-between gap-3 font-sans text-[13px]"
        >
          <span>{error || actionError}</span>
          {error && (
            <button
              type="button"
              onClick={() => loadStaff({ silent: false })}
              className="inline-flex items-center gap-1.5 font-semibold underline"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Retry
            </button>
          )}
        </div>
      )}

      <motion.section
        aria-label="Team members"
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, delay: 0.08 }}
        className="w-full bg-surface rounded-lg overflow-hidden"
      >
        <div className="w-full p-5 flex items-start justify-between gap-4">
          <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
            Team members
          </h2>
          <span className="font-sans font-normal text-[12px] leading-[18px] text-muted whitespace-nowrap">
            {updatedLabel}
          </span>
        </div>

        <div className="w-full overflow-x-auto">
          <div className="min-w-[680px]">
            <div className="bg-background p-3 grid grid-cols-5 gap-4">
              <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                Name
              </span>
              <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                Email
              </span>
              <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                Role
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
                Loading team members...
              </div>
            ) : members.length === 0 ? (
              <div className="p-8 text-center font-sans text-[14px] text-muted">
                No staff members found.
              </div>
            ) : (
              members.map((member) => {
                const manageable = canManageMember(member);
                const isSelf = member.id === currentUserId;
                return (
                  <div
                    key={member.id}
                    className="p-4 grid grid-cols-5 gap-4 items-center border-b border-border last:border-b-0 font-sans font-normal text-[14px] leading-[22px] text-text hover:bg-background/40 transition-colors"
                  >
                    <span>
                      {member.name}
                      {isSelf ? ' (You)' : ''}
                    </span>
                    <span className="truncate">{member.email}</span>
                    <span>{formatRoleLabel(member.role)}</span>
                    <span className={member.status === 'Suspended' ? 'text-danger' : ''}>
                      {member.status}
                    </span>
                    <div>
                      {manageable ? (
                        <button
                          type="button"
                          onClick={() => handleOpenManage(member)}
                          className="font-sans font-normal text-[14px] leading-[22px] text-text hover:text-primary hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
                        >
                          Manage
                        </button>
                      ) : (
                        <span className="font-sans text-[12px] text-muted">
                          {member.role === 'owner'
                            ? 'Owner protected'
                            : isSelf
                              ? 'Current session'
                              : 'Owner only'}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </motion.section>

      <section
        aria-label="Role access policy"
        className="w-full bg-secondary rounded-lg p-5 flex flex-col gap-1"
      >
        <h2 className="font-heading font-semibold text-[15px] leading-[22px] text-primary">
          Access that stays in the right hands.
        </h2>
        <p className="font-sans font-normal text-[12px] leading-[18px] text-primary/80">
          Only cafe owners can invite or modify managers and update cafe profile or tax settings.
          Kitchen staff manage prep queues; waiters manage floor service.
        </p>
      </section>

      <AnimatePresence>
        {managingMember && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center px-4"
            role="dialog"
            aria-modal="true"
            aria-label={`Manage ${managingMember.name}`}
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setManagingMember(null)}
              className="fixed inset-0 bg-text/40 backdrop-blur-[1px]"
            />
            <motion.form
              onSubmit={handleSaveManage}
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              className="relative z-10 w-full max-w-[420px] bg-surface rounded-lg p-6 flex flex-col gap-4 border border-border shadow-xl"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-sans text-[12px] text-muted">{managingMember.email}</p>
                  <h3 className="font-heading font-bold text-[20px] leading-[28px] text-text">
                    Manage staff
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setManagingMember(null)}
                  aria-label="Close manage modal"
                  className="p-1.5 rounded-sm bg-background text-text"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <label className="flex flex-col gap-1">
                <span className="font-sans text-[12px] text-muted">Full name</span>
                <input
                  type="text"
                  required
                  value={managingMember.name}
                  onChange={(e) =>
                    setManagingMember((prev) => ({ ...prev, name: e.target.value }))
                  }
                  className="bg-background rounded-md px-3 py-2.5 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </label>

              <div className="grid grid-cols-2 gap-3">
                <label className="flex flex-col gap-1">
                  <span className="font-sans text-[12px] text-muted">Role</span>
                  <select
                    value={managingMember.role}
                    onChange={(e) =>
                      setManagingMember((prev) => ({ ...prev, role: e.target.value }))
                    }
                    className="bg-background rounded-md px-3 py-2.5 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                  >
                    {isOwner && <option value="manager">Manager</option>}
                    <option value="kitchen">Kitchen</option>
                    <option value="waiter">Waiter</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="font-sans text-[12px] text-muted">Status</span>
                  <select
                    value={managingMember.status}
                    onChange={(e) =>
                      setManagingMember((prev) => ({ ...prev, status: e.target.value }))
                    }
                    className="bg-background rounded-md px-3 py-2.5 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                  >
                    {managingMember.status === 'Invite pending' && (
                      <option value="Invite pending" disabled>
                        Invite pending
                      </option>
                    )}
                    {STATUS_OPTIONS.map((status) => (
                      <option key={status} value={status}>
                        {status}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="flex flex-col gap-1">
                  <span className="font-sans text-[12px] text-muted">Floor</span>
                  <input
                    type="text"
                    value={managingMember.floor}
                    placeholder="e.g. Main floor"
                    onChange={(e) =>
                      setManagingMember((prev) => ({ ...prev, floor: e.target.value }))
                    }
                    className="bg-background rounded-md px-3 py-2 font-sans text-[13px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-sans text-[12px] text-muted">Shift hours</span>
                  <input
                    type="text"
                    value={managingMember.shiftHours}
                    placeholder="e.g. 08:00 - 16:00"
                    onChange={(e) =>
                      setManagingMember((prev) => ({ ...prev, shiftHours: e.target.value }))
                    }
                    className="bg-background rounded-md px-3 py-2 font-sans text-[13px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </label>
              </div>

              {managingMember.status === 'Suspended' &&
                originalMember?.status !== 'Suspended' && (
                  <p className="font-sans text-[12px] text-danger">
                    Suspending revokes all active staff sessions immediately.
                  </p>
                )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setManagingMember(null)}
                  className="px-4 py-2.5 rounded-md bg-background font-sans font-semibold text-[14px] text-text"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-5 py-2.5 rounded-md bg-primary font-sans font-semibold text-[14px] text-surface disabled:opacity-50"
                >
                  {isSubmitting ? 'Saving...' : 'Save changes'}
                </button>
              </div>
            </motion.form>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {isInviteOpen && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center px-4"
            role="dialog"
            aria-modal="true"
            aria-label="Invite staff member"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsInviteOpen(false)}
              className="fixed inset-0 bg-text/40 backdrop-blur-[1px]"
            />
            <motion.form
              onSubmit={handleInviteSubmit}
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              className="relative z-10 w-full max-w-[420px] bg-surface rounded-lg p-6 flex flex-col gap-4 border border-border shadow-xl"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-heading font-bold text-[20px] leading-[28px] text-text">
                  Invite staff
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

              <label className="flex flex-col gap-1">
                <span className="font-sans text-[12px] text-muted">Full name</span>
                <input
                  type="text"
                  required
                  placeholder="e.g. Jordan Lee"
                  value={inviteDraft.name}
                  onChange={(e) =>
                    setInviteDraft((prev) => ({ ...prev, name: e.target.value }))
                  }
                  className="bg-background rounded-md px-3 py-2.5 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-sans text-[12px] text-muted">Email</span>
                <input
                  type="email"
                  required
                  placeholder="jordan@willow.co"
                  value={inviteDraft.email}
                  onChange={(e) =>
                    setInviteDraft((prev) => ({ ...prev, email: e.target.value }))
                  }
                  className="bg-background rounded-md px-3 py-2.5 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-sans text-[12px] text-muted">Role</span>
                <select
                  value={inviteDraft.role}
                  onChange={(e) =>
                    setInviteDraft((prev) => ({ ...prev, role: e.target.value }))
                  }
                  className="bg-background rounded-md px-3 py-2.5 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                >
                  {isOwner && <option value="manager">Manager</option>}
                  <option value="kitchen">Kitchen</option>
                  <option value="waiter">Waiter</option>
                </select>
              </label>

              <div className="grid grid-cols-2 gap-3">
                <label className="flex flex-col gap-1">
                  <span className="font-sans text-[12px] text-muted">Floor (optional)</span>
                  <input
                    type="text"
                    placeholder="Main floor"
                    value={inviteDraft.floor}
                    onChange={(e) =>
                      setInviteDraft((prev) => ({ ...prev, floor: e.target.value }))
                    }
                    className="bg-background rounded-md px-3 py-2 font-sans text-[13px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-sans text-[12px] text-muted">Shift hours (optional)</span>
                  <input
                    type="text"
                    placeholder="08:00 - 16:00"
                    value={inviteDraft.shiftHours}
                    onChange={(e) =>
                      setInviteDraft((prev) => ({ ...prev, shiftHours: e.target.value }))
                    }
                    className="bg-background rounded-md px-3 py-2 font-sans text-[13px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </label>
              </div>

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
            aria-label="Staff invitation link"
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
                  Share invitation link with {inviteResult.name}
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
                Automated email delivery is not configured, so copy and share this one-time link
                directly with <strong>{inviteResult.email}</strong>.
              </p>

              <code className="font-mono text-[12px] text-text break-all bg-background rounded-md p-3">
                {inviteResult.inviteUrl}
              </code>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={handleCopyInviteUrl}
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
