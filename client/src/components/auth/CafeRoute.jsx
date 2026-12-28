import { Navigate } from 'react-router-dom';
import { Lock } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useSubscription } from '../../context/SubscriptionContext';
import { hasFeature } from '../../utils/subscriptionFormat';
import ProtectedRoute from './ProtectedRoute';

function StaffBlockedPanel({ title, message, onRetry }) {
  const { logout } = useAuth();
  return (
    <div className="min-h-dvh w-full bg-background flex items-center justify-center p-6">
      <div className="w-full max-w-[440px] bg-surface rounded-lg border border-border p-6 sm:p-8 flex flex-col gap-4">
        <div className="w-11 h-11 rounded-md bg-warning flex items-center justify-center text-danger">
          <Lock className="w-5 h-5" aria-hidden="true" />
        </div>
        <div className="flex flex-col gap-1">
          <h1 className="font-heading font-bold text-[22px] leading-[28px] text-text">{title}</h1>
          <p className="font-sans text-[14px] leading-[22px] text-muted">{message}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3 pt-2">
          <button
            type="button"
            onClick={onRetry}
            className="bg-primary text-surface rounded-md px-4 py-2.5 font-sans font-semibold text-[14px] leading-[20px] hover:opacity-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            Check again
          </button>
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

function SubscriptionGate({ feature, featureLabel, children }) {
  const { user } = useAuth();
  const { access, isLoading, refresh } = useSubscription();

  if (isLoading) {
    return (
      <div
        className="min-h-dvh w-full bg-background flex items-center justify-center"
        role="status"
        aria-label="Checking subscription"
      >
        <span className="w-9 h-9 rounded-full border-[3px] border-secondary border-t-primary animate-spin" />
      </div>
    );
  }
  // If the check itself failed, show the page: the server still blocks its requests when needed
  // With orders still to finish, every screen stays open; the server refuses anything new
  if (access && access.accessLevel === 'none') {
    if (['owner', 'manager'].includes(user.role)) return <Navigate to="/subscription/expired" replace />;
    return (
      <StaffBlockedPanel
        title="This workspace is paused"
        message="The cafe’s CafeFlow subscription is not active. Ask the cafe owner to renew it. This screen opens again as soon as they do."
        onRetry={refresh}
      />
    );
  }
  if (feature && access && !hasFeature(access, feature)) {
    return (
      <StaffBlockedPanel
        title={`${featureLabel} is not in this plan`}
        message="Ask the cafe owner to choose a CafeFlow plan that includes it."
        onRetry={refresh}
      />
    );
  }
  return children;
}

/** A cafe workspace route: needs the right role and a running trial or subscription. */
export default function CafeRoute({ allowedRoles, feature, featureLabel, children }) {
  return (
    <ProtectedRoute allowedRoles={allowedRoles}>
      <SubscriptionGate feature={feature} featureLabel={featureLabel}>
        {children}
      </SubscriptionGate>
    </ProtectedRoute>
  );
}
