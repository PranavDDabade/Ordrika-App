import { useState } from 'react';
import Alert from '../../../components/ui/Alert';
import Modal from '../../../components/ui/Modal';
import { runSubscriptionAction } from '../../../services/platformService';
import { formatDate, formatPlanPrice } from '../../../utils/subscriptionFormat';

const FIELD =
  'bg-background rounded-md px-3 py-2.5 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary';

/** Which manual actions fit the current state. The server checks each one again. */
export function availableActions(sub) {
  if (sub.status === 'Suspended') return ['reactivate', 'extend'];
  const isTrial = sub.source === 'trial';
  return [
    'activate',
    ...(sub.terminatedAt ? [] : ['extend']),
    ...(sub.hasAccess && !isTrial ? ['change-plan'] : []),
    'complimentary',
    ...(sub.hasAccess ? ['cancel'] : []),
    'suspend',
  ];
}

export const ACTIONS = {
  activate: {
    label: 'Activate',
    help: 'Starts a new period today without an online payment, for example after a bank transfer.',
    fields: ['plan', 'cycle'],
  },
  extend: { label: 'Extend', help: 'Adds days to the end date.', fields: ['days'] },
  'change-plan': {
    label: 'Change plan',
    help: 'Switches the plan now. The end date stays the same and nothing is charged.',
    fields: ['plan'],
  },
  complimentary: {
    label: 'Complimentary',
    help: 'Gives free access to a plan. Days are added after any time the cafe still has.',
    fields: ['plan', 'days'],
  },
  cancel: { label: 'Cancel', help: '', fields: ['immediate'], danger: true },
  suspend: {
    label: 'Suspend',
    help: 'Blocks the cafe now. It cannot pay to get back in until you reactivate it.',
    fields: [],
    danger: true,
  },
  reactivate: { label: 'Reactivate', help: 'Lifts the suspension. The end date does not move.', fields: [] },
};

export default function SubscriptionActionDialog({ action, subscription, plans, onClose, onDone }) {
  const config = ACTIONS[action];
  const activePlans = plans.filter((p) => p.isActive);
  const [draft, setDraft] = useState({
    planId: activePlans.some((p) => p.id === subscription.planId) ? subscription.planId : activePlans[0]?.id || '',
    billingCycle: subscription.billingCycle || 'monthly',
    days: '7',
    immediate: false,
    reason: '',
  });
  const [error, setError] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const set = (key) => (e) =>
    setDraft((prev) => ({ ...prev, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  const submit = async (event) => {
    event.preventDefault();
    if (isSaving) return;
    setIsSaving(true);
    setError('');
    const has = (field) => config.fields.includes(field);
    try {
      await runSubscriptionAction(subscription.id, action, {
        reason: draft.reason.trim(),
        ...(has('plan') ? { planId: draft.planId } : {}),
        ...(has('cycle') ? { billingCycle: draft.billingCycle } : {}),
        ...(has('days') ? { days: Number(draft.days) } : {}),
        ...(has('immediate') ? { immediate: draft.immediate } : {}),
      });
      onDone(`${config.label} saved for ${subscription.cafeName}.`);
    } catch (err) {
      setError(err?.message || 'Unable to save this change.');
      setIsSaving(false);
    }
  };

  return (
    <Modal title={`${config.label}: ${subscription.cafeName}`} onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        {error && <Alert>{error}</Alert>}
        <p className="font-sans text-[13px] leading-[20px] text-muted">
          {action === 'cancel'
            ? `The cafe keeps access until ${formatDate(subscription.renewalDate)} unless you end it now.`
            : config.help}
        </p>
        {config.fields.includes('plan') && (
          <label className="flex flex-col gap-1">
            <span className="font-sans text-[12px] text-muted">Plan</span>
            <select required value={draft.planId} onChange={set('planId')} className={FIELD}>
              {activePlans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({formatPlanPrice(p.monthlyPricePaise)} / month)
                </option>
              ))}
            </select>
          </label>
        )}
        {config.fields.includes('cycle') && (
          <label className="flex flex-col gap-1">
            <span className="font-sans text-[12px] text-muted">Period</span>
            <select value={draft.billingCycle} onChange={set('billingCycle')} className={FIELD}>
              <option value="monthly">One month</option>
              <option value="yearly">One year</option>
            </select>
          </label>
        )}
        {config.fields.includes('days') && (
          <label className="flex flex-col gap-1">
            <span className="font-sans text-[12px] text-muted">Days</span>
            <input type="number" min="1" max="3650" required value={draft.days} onChange={set('days')} className={FIELD} />
          </label>
        )}
        {config.fields.includes('immediate') && (
          <label className="inline-flex items-center gap-2 font-sans text-[14px] text-text">
            <input type="checkbox" checked={draft.immediate} onChange={set('immediate')} className="accent-primary w-4 h-4" />
            End access now
          </label>
        )}
        <label className="flex flex-col gap-1">
          <span className="font-sans text-[12px] text-muted">Reason (saved in the audit log)</span>
          <textarea
            rows={2}
            required
            minLength={3}
            maxLength={300}
            value={draft.reason}
            onChange={set('reason')}
            className={FIELD}
          />
        </label>
        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 rounded-md bg-background text-text font-sans font-semibold text-[14px] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            Back
          </button>
          <button
            type="submit"
            disabled={isSaving}
            className={`px-4 py-2.5 rounded-md text-surface font-sans font-semibold text-[14px] disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 ${
              config.danger ? 'bg-danger' : 'bg-primary'
            }`}
          >
            {isSaving ? 'Saving…' : config.label}
          </button>
        </div>
      </form>
    </Modal>
  );
}
