import { useEffect, useState } from 'react';
import { useNavigate, useOutletContext } from 'react-router-dom';
import { useAuth } from '../../../context/AuthContext';
import { getCurrentUser } from '../../../services/authService';
import { formatRoleLabel } from '../../../utils/roleRouting';
import WaiterHeader from '../components/WaiterHeader';

export default function WaiterProfilePage() {
  const navigate = useNavigate();
  const { user, token, logout } = useAuth();
  const [profileUser, setProfileUser] = useState(user);
  const {
    tables,
    readyOrders,
    stats,
    isRefreshing,
    connectionState,
    refreshWorkspace,
  } = useOutletContext();

  useEffect(() => {
    setProfileUser(user);
  }, [user]);

  useEffect(() => {
    if (!token) return undefined;
    let active = true;
    getCurrentUser(token)
      .then((fresh) => {
        if (active && fresh) setProfileUser(fresh);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [token]);

  const handleSignOut = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const activeUser = profileUser || user;
  const displayName = activeUser?.name || 'Floor Team';
  const firstName = displayName.split(' ')[0];
  const floorLabel = activeUser?.shiftDetails?.floor || 'Main floor';
  const shiftHours = activeUser?.shiftDetails?.shiftHours || 'Assigned shift';
  const shiftStatus = activeUser?.status || 'On shift';

  return (
    <>
      <WaiterHeader
        title={`${firstName}’s shift.`}
        subtitle={`${floorLabel} · ${shiftStatus}`}
        connectionState={connectionState}
        isRefreshing={isRefreshing}
        onRefresh={refreshWorkspace}
      />

      <main className="flex-1 px-6 py-5 flex flex-col gap-4">
        <section className="w-full bg-surface rounded-lg p-5 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
              Shift overview
            </h2>
            <span className="px-3 py-1 rounded-sm bg-secondary text-primary font-sans font-normal text-[12px] leading-[18px]">
              {shiftStatus}
            </span>
          </div>

          <div className="flex flex-col gap-2 font-sans text-[14px] leading-[22px]">
            <div className="flex justify-between gap-3">
              <span className="text-muted">Staff member</span>
              <span className="text-text font-semibold text-right">{displayName}</span>
            </div>
            {activeUser?.email && (
              <div className="flex justify-between gap-3">
                <span className="text-muted">Email</span>
                <span className="text-text font-semibold text-right truncate">{activeUser.email}</span>
              </div>
            )}
            <div className="flex justify-between gap-3">
              <span className="text-muted">Role</span>
              <span className="text-text font-semibold">{formatRoleLabel(activeUser?.role)}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-muted">Section</span>
              <span className="text-text font-semibold">{floorLabel}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-muted">Shift hours</span>
              <span className="text-text font-semibold">{shiftHours}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-muted">Floor tables</span>
              <span className="text-text font-semibold">
                {stats.totalTables ?? tables.length} ({stats.occupiedTables ?? 0} occupied)
              </span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-muted">Waiting at pass</span>
              <span className="text-text font-semibold">
                {stats.readyOrdersCount ?? readyOrders.length}
              </span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-muted">Served today</span>
              <span className="text-text font-semibold">
                {stats.ordersServedTodayCount ?? 0}
              </span>
            </div>
          </div>
        </section>

        <button
          type="button"
          onClick={handleSignOut}
          className="w-full bg-surface text-danger border border-border rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px] text-center hover:bg-warning/40 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          Sign out
        </button>
      </main>
    </>
  );
}
