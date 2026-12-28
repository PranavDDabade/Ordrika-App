import { Link, Navigate, useLocation } from 'react-router-dom';
import { ShieldAlert } from 'lucide-react';
import SessionCheckScreen from './SessionCheckScreen.jsx';
import { useAuth } from '../../context/AuthContext';
import { formatRoleLabel, getDefaultRouteForRole } from '../../utils/roleRouting';

export default function ProtectedRoute({ allowedRoles = [], children }) {
  const location = useLocation();
  const {
    user,
    token,
    isAuthenticated,
    isLoading,
    sessionError,
    logout,
  } = useAuth();

  if (isLoading || (!isAuthenticated && token && sessionError?.type === 'network')) {
    return <SessionCheckScreen />;
  }

  if (!isAuthenticated || !user) {
    return (
      <Navigate
        to="/login"
        replace
        state={{
          from: location,
          authNotice: sessionError?.type === 'auth' ? sessionError.message : null,
        }}
      />
    );
  }

  if (allowedRoles.length > 0 && !allowedRoles.includes(user.role)) {
    const ownDashboard = getDefaultRouteForRole(user.role);

    return (
      <div className="min-h-dvh w-full bg-background flex items-center justify-center p-6">
        <div className="w-full max-w-[440px] bg-surface rounded-lg border border-border p-6 sm:p-8 flex flex-col gap-4">
          <div className="w-11 h-11 rounded-md bg-warning flex items-center justify-center text-danger">
            <ShieldAlert className="w-5 h-5" />
          </div>

          <div className="flex flex-col gap-1">
            <h1 className="font-heading font-bold text-[22px] leading-[28px] text-text">
              Access restricted
            </h1>
            <p className="font-sans text-[14px] leading-[22px] text-muted">
              You are signed in as <span className="font-semibold text-text">{user.name}</span> (
              {formatRoleLabel(user.role)}), which does not have permission to view this workspace.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <Link
              to={ownDashboard}
              className="bg-primary text-surface rounded-md px-4 py-2.5 font-sans font-semibold text-[14px] leading-[20px] hover:opacity-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              Go to my dashboard
            </Link>
            <button
              type="button"
              onClick={() => logout()}
              className="bg-background text-text border border-border rounded-md px-4 py-2.5 font-sans font-semibold text-[14px] leading-[20px] hover:bg-secondary/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              Sign out
            </button>
          </div>
        </div>
      </div>
    );
  }

  return children;
}
