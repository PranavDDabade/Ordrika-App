import { motion } from 'framer-motion';
import { ChefHat, ConciergeBell, ShieldCheck, UserPlus } from 'lucide-react';

const GROUPS = [
  {
    id: 'managers',
    title: 'Managers',
    subtitle: 'Owner and managers · run the cafe',
    roles: ['owner', 'manager'],
    inviteRole: 'manager',
    Icon: ShieldCheck,
  },
  {
    id: 'kitchen',
    title: 'Kitchen',
    subtitle: 'Prep board, stock and tickets',
    roles: ['kitchen'],
    inviteRole: 'kitchen',
    Icon: ChefHat,
  },
  {
    id: 'waiters',
    title: 'Waiters',
    subtitle: 'Tables, serving and bills',
    roles: ['waiter'],
    inviteRole: 'waiter',
    Icon: ConciergeBell,
  },
];

const STATUS_STYLE = {
  'On shift': 'bg-secondary text-primary',
  Active: 'bg-secondary text-primary',
  'Off shift': 'bg-background text-muted',
  Suspended: 'bg-danger/10 text-danger',
  'Invite pending': 'bg-warning text-text',
};

function initials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  return (parts.length === 1 ? parts[0].slice(0, 2) : parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

const byTableNumber = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true });

/**
 * Staff grouped into one card per role. Waiters list the tables assigned to them
 * (assign tables in Tables → Edit table).
 */
export default function StaffRoleBoards({
  members,
  tablesByWaiter = {},
  isLoading,
  currentUserId,
  canManage,
  canInvite,
  onManage,
  onInvite,
}) {
  return (
    <section aria-label="Team members by role" className="w-full grid gap-4 lg:grid-cols-3">
      {GROUPS.map((group, groupIndex) => {
        const people = members
          .filter((m) => group.roles.includes(m.role))
          .sort((a, b) => (a.role === 'owner' ? -1 : b.role === 'owner' ? 1 : a.name.localeCompare(b.name)));
        const onShift = people.filter((m) => m.status === 'On shift' || m.status === 'Active').length;
        return (
          <motion.article
            key={group.id}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, delay: groupIndex * 0.05 }}
            className="bg-surface rounded-lg p-5 flex flex-col gap-4"
            aria-label={`${group.title}: ${people.length}`}
          >
            <header className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="w-11 h-11 rounded-md bg-primary text-surface flex items-center justify-center">
                  <group.Icon className="w-5 h-5" aria-hidden="true" />
                </span>
                <div className="flex flex-col">
                  <h2 className="font-heading font-semibold text-[16px] leading-[22px] text-text">
                    {group.title}{' '}
                    <span className="font-sans font-normal text-[13px] text-muted tabular">· {people.length}</span>
                  </h2>
                  <p className="font-sans text-[12px] text-muted">{group.subtitle}</p>
                </div>
              </div>
              {canInvite(group.inviteRole) && (
                <button
                  type="button"
                  onClick={() => onInvite(group.inviteRole)}
                  aria-label={`Invite ${group.title.toLowerCase()}`}
                  title={`Invite to ${group.title}`}
                  className="w-9 h-9 shrink-0 rounded-full bg-background text-primary flex items-center justify-center hover:bg-secondary transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <UserPlus className="w-4 h-4" />
                </button>
              )}
            </header>

            {people.length > 0 && (
              <p className="font-sans text-[11px] text-muted -mt-2">
                {onShift} of {people.length} available
              </p>
            )}

            {isLoading ? (
              <div className="flex flex-col gap-2" aria-hidden="true">
                {[0, 1].map((n) => (
                  <div key={n} className="h-16 rounded-md skeleton" />
                ))}
              </div>
            ) : people.length === 0 ? (
              <p className="rounded-md bg-background p-4 font-sans text-[13px] text-muted">
                Nobody here yet.
              </p>
            ) : (
              <ul className="flex flex-col gap-2">
                {people.map((member) => {
                  const isSelf = member.id === currentUserId;
                  const manageable = canManage(member);
                  const tables = (tablesByWaiter[member.id] || []).sort(byTableNumber);
                  const shift = [member.shiftDetails?.floor, member.shiftDetails?.shiftHours]
                    .filter(Boolean)
                    .join(' · ');
                  return (
                    <li key={member.id} className="bg-background rounded-md p-3 flex items-start gap-3">
                      <span className="w-9 h-9 shrink-0 rounded-full bg-secondary text-primary flex items-center justify-center font-sans font-semibold text-[12px]">
                        {initials(member.name)}
                      </span>
                      <div className="min-w-0 flex-1 flex flex-col gap-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-sans font-semibold text-[13px] text-text truncate">
                            {member.name}
                            {isSelf ? ' (You)' : ''}
                            {member.role === 'owner' && (
                              <span className="font-normal text-muted"> · Owner</span>
                            )}
                          </span>
                          <span
                            className={`shrink-0 px-2 py-0.5 rounded-full font-sans font-semibold text-[10px] ${STATUS_STYLE[member.status] || 'bg-background text-muted'}`}
                          >
                            {member.status}
                          </span>
                        </div>
                        <span className="font-sans text-[12px] text-muted truncate">{member.email}</span>
                        {shift && <span className="font-sans text-[11px] text-muted">{shift}</span>}
                        {member.role === 'waiter' && (
                          <span className="font-sans text-[11px] text-text">
                            {tables.length > 0 ? (
                              <>
                                Tables:{' '}
                                <span className="font-semibold tabular">{tables.join(', ')}</span>
                              </>
                            ) : (
                              <span className="text-muted">No tables assigned · covers unassigned tables</span>
                            )}
                          </span>
                        )}
                        <div className="pt-1">
                          {manageable ? (
                            <button
                              type="button"
                              onClick={() => onManage(member)}
                              className="font-sans font-semibold text-[12px] text-primary hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
                            >
                              Manage
                            </button>
                          ) : (
                            <span className="font-sans text-[11px] text-muted">
                              {member.role === 'owner'
                                ? 'Owner protected'
                                : isSelf
                                  ? 'Current session'
                                  : 'Owner only'}
                            </span>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </motion.article>
        );
      })}
    </section>
  );
}
