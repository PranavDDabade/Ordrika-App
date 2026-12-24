import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import Alert from '../../../components/ui/Alert';
import { useAuth } from '../../../context/AuthContext';
import { getPlatformSubscriptionPlans } from '../../../services/platformService';
import PageHeader from '../../admin/components/PageHeader';
import BillingSettingsPanel from './BillingSettingsPanel';
import CafeSubscriptionTable from './CafeSubscriptionTable';
import PaymentManagement from './PaymentManagement';
import PlanManagement from './PlanManagement';
import SubscriptionAuditLog from './SubscriptionAuditLog';
import SubscriptionOverview from './SubscriptionOverview';

// Support admins may look at cafes and plans; the server refuses them everything else
const TABS = [
  { id: 'overview', label: 'Overview', superOnly: true },
  { id: 'cafes', label: 'Cafes' },
  { id: 'plans', label: 'Plans' },
  { id: 'payments', label: 'Payments', superOnly: true },
  { id: 'audit', label: 'Audit log', superOnly: true },
  { id: 'settings', label: 'Settings', superOnly: true },
];

export default function PlatformSubscriptionsSection({ realtimeTick = 0 }) {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'super_admin';
  const tabs = TABS.filter((t) => isSuperAdmin || !t.superOnly);
  const [params, setParams] = useSearchParams();
  const tab = tabs.find((t) => t.id === params.get('tab'))?.id || tabs[0].id;

  const [plans, setPlans] = useState(null);
  const [error, setError] = useState('');
  const loadPlans = useCallback(async () => {
    try {
      setPlans(await getPlatformSubscriptionPlans({ includeInactive: true }));
      setError('');
    } catch (err) {
      setError(err?.message || 'Unable to load plans.');
    }
  }, []);
  useEffect(() => {
    loadPlans();
  }, [loadPlans, realtimeTick]);

  return (
    <>
      <PageHeader title="Subscriptions" subtitle="Plans, cafe subscriptions and payments." actionLabel={null} />
      <nav aria-label="Subscription sections" className="w-full flex gap-2 overflow-x-auto pb-1">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-current={tab === item.id ? 'page' : undefined}
            onClick={() => setParams(item.id === tabs[0].id ? {} : { tab: item.id }, { replace: true })}
            className={`px-4 py-2 rounded-md font-sans font-semibold text-[13px] leading-[20px] whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary ${
              tab === item.id ? 'bg-primary text-surface' : 'bg-surface text-text'
            }`}
          >
            {item.label}
          </button>
        ))}
      </nav>
      {error && (
        <Alert actionLabel="Retry" onAction={loadPlans}>
          {error}
        </Alert>
      )}

      {tab === 'overview' && <SubscriptionOverview realtimeTick={realtimeTick} />}
      {tab === 'cafes' && (
        <CafeSubscriptionTable plans={plans || []} isSuperAdmin={isSuperAdmin} realtimeTick={realtimeTick} />
      )}
      {tab === 'plans' &&
        (plans ? (
          <PlanManagement plans={plans} isSuperAdmin={isSuperAdmin} onChanged={loadPlans} />
        ) : (
          !error && <div className="h-[320px] rounded-lg bg-surface animate-pulse" role="status" aria-label="Loading plans" />
        ))}
      {tab === 'payments' && <PaymentManagement realtimeTick={realtimeTick} />}
      {tab === 'audit' && <SubscriptionAuditLog realtimeTick={realtimeTick} />}
      {tab === 'settings' && <BillingSettingsPanel />}
    </>
  );
}
