import { useEffect, useState } from 'react';
import { AnimatePresence } from 'framer-motion';
import { Plus, X } from 'lucide-react';
import Alert from '../../../components/ui/Alert';
import Modal from '../../../components/ui/Modal';
import { paiseToRupeesInput, rupeesToPaise } from '../../../services/adminService';
import {
  createPlatformSubscriptionPlan,
  deletePlatformSubscriptionPlan,
  getBillingSettings,
  updatePlatformSubscriptionPlan,
  updatePlatformSubscriptionPlanStatus,
} from '../../../services/platformService';
import SubscriptionPlanCard from '../../subscription/components/SubscriptionPlanCard';

const FIELD =
  'w-full bg-background rounded-md px-3 py-2.5 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary';
const LEVEL_LABELS = { off: 'No', on: 'Yes', basic: 'Basic', advanced: 'Advanced' };
const SMALL_BUTTON =
  'px-3 py-2 rounded-md font-sans font-semibold text-[13px] leading-[18px] disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary';

function draftFrom(plan, catalog) {
  return {
    name: plan?.name || '',
    monthly: plan ? paiseToRupeesInput(plan.monthlyPricePaise) : '',
    yearly: plan?.yearlyPricePaise ? paiseToRupeesInput(plan.yearlyPricePaise) : '',
    description: plan?.description || '',
    isFeatured: Boolean(plan?.isFeatured),
    maxTables: plan?.limits?.maxTables ? String(plan.limits.maxTables) : '',
    maxStaff: plan?.limits?.maxStaff ? String(plan.limits.maxStaff) : '',
    entitlements:
      plan?.entitlements || catalog.map((f) => ({ key: f.key, label: f.label, level: f.defaultLevel })),
  };
}

function PlanForm({ plan, catalog, onClose, onSaved }) {
  const [draft, setDraft] = useState(() => draftFrom(plan, catalog));
  const [newFeature, setNewFeature] = useState('');
  const [error, setError] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const set = (key) => (e) =>
    setDraft((prev) => ({ ...prev, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const setLevel = (key, level) =>
    setDraft((prev) => ({
      ...prev,
      entitlements: prev.entitlements.map((e) => (e.key === key ? { ...e, level } : e)),
    }));
  const levelsOf = (key) => catalog.find((f) => f.key === key)?.levels || ['off', 'on', 'basic', 'advanced'];
  const isCustom = (key) => !catalog.some((f) => f.key === key);

  const addFeature = () => {
    const label = newFeature.trim();
    const key = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
    if (key.length < 2) {
      setError('Enter a feature name using at least 2 letters or numbers.');
      return;
    }
    if (draft.entitlements.some((e) => e.key === key)) {
      setError('This plan already lists that feature.');
      return;
    }
    setError('');
    setNewFeature('');
    setDraft((prev) => ({ ...prev, entitlements: [...prev.entitlements, { key, label, level: 'on' }] }));
  };

  const submit = async (event) => {
    event.preventDefault();
    if (isSaving) return;
    setIsSaving(true);
    setError('');
    const payload = {
      name: draft.name.trim(),
      monthlyPricePaise: rupeesToPaise(draft.monthly),
      yearlyPricePaise: draft.yearly === '' ? null : rupeesToPaise(draft.yearly),
      description: draft.description.trim(),
      isFeatured: draft.isFeatured,
      limits: {
        maxTables: draft.maxTables === '' ? null : Number(draft.maxTables),
        maxStaff: draft.maxStaff === '' ? null : Number(draft.maxStaff),
      },
      entitlements: draft.entitlements.map(({ key, label, level }) => ({ key, label, level })),
    };
    try {
      if (plan) await updatePlatformSubscriptionPlan(plan.id, payload);
      else await createPlatformSubscriptionPlan(payload);
      onSaved(plan ? `${payload.name} saved.` : `${payload.name} created and on sale.`);
    } catch (err) {
      setError(err?.message || 'Unable to save the plan.');
      setIsSaving(false);
    }
  };

  return (
    <Modal title={plan ? `Edit ${plan.name}` : 'Create plan'} onClose={onClose} maxWidth="max-w-[600px]">
      <form onSubmit={submit} className="flex flex-col gap-4">
        {error && <Alert>{error}</Alert>}
        {plan && (
          <p className="font-sans text-[13px] leading-[20px] text-muted">
            A new price applies to new purchases and renewals. Feature changes apply to current subscribers right away.
          </p>
        )}
        <label className="flex flex-col gap-1">
          <span className="font-sans text-[12px] text-muted">Name</span>
          <input type="text" required maxLength={60} value={draft.name} onChange={set('name')} className={FIELD} />
        </label>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="flex flex-col gap-1">
            <span className="font-sans text-[12px] text-muted">Monthly price (₹)</span>
            <input type="number" min="0" step="0.01" required value={draft.monthly} onChange={set('monthly')} className={FIELD} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-sans text-[12px] text-muted">Yearly price (₹), empty if not sold yearly</span>
            <input type="number" min="1" step="0.01" value={draft.yearly} onChange={set('yearly')} className={FIELD} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-sans text-[12px] text-muted">Most tables, empty for no limit</span>
            <input type="number" min="1" step="1" value={draft.maxTables} onChange={set('maxTables')} className={FIELD} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-sans text-[12px] text-muted">Most staff, empty for no limit</span>
            <input type="number" min="1" step="1" value={draft.maxStaff} onChange={set('maxStaff')} className={FIELD} />
          </label>
        </div>
        <label className="flex flex-col gap-1">
          <span className="font-sans text-[12px] text-muted">Description</span>
          <textarea rows={2} maxLength={300} value={draft.description} onChange={set('description')} className={FIELD} />
        </label>

        <fieldset className="flex flex-col gap-2">
          <legend className="font-heading font-semibold text-[14px] text-text pb-1">Features</legend>
          {draft.entitlements.map((feature) => (
            <div key={feature.key} className="flex items-center justify-between gap-3">
              <label htmlFor={`feature-${feature.key}`} className="font-sans text-[14px] text-text">
                {feature.label}
              </label>
              <div className="flex items-center gap-2">
                <select
                  id={`feature-${feature.key}`}
                  value={feature.level}
                  onChange={(e) => setLevel(feature.key, e.target.value)}
                  className="w-[120px] bg-background rounded-md px-3 py-2 font-sans text-[13px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                >
                  {levelsOf(feature.key).map((level) => (
                    <option key={level} value={level}>
                      {LEVEL_LABELS[level]}
                    </option>
                  ))}
                </select>
                {isCustom(feature.key) && (
                  <button
                    type="button"
                    aria-label={`Remove ${feature.label}`}
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        entitlements: prev.entitlements.filter((e) => e.key !== feature.key),
                      }))
                    }
                    className="p-2 rounded-sm bg-background text-danger focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          ))}
          <div className="flex gap-2 pt-1">
            <input
              type="text"
              maxLength={60}
              value={newFeature}
              onChange={(e) => setNewFeature(e.target.value)}
              placeholder="Add another feature"
              aria-label="New feature name"
              className={FIELD}
            />
            <button type="button" onClick={addFeature} className={`${SMALL_BUTTON} bg-secondary text-primary shrink-0`}>
              Add
            </button>
          </div>
          <p className="font-sans text-[12px] leading-[18px] text-muted">
            Features you add are shown on the plan. They don’t lock anything in the app by themselves.
          </p>
        </fieldset>

        <label className="inline-flex items-center gap-2 font-sans text-[14px] text-text">
          <input type="checkbox" checked={draft.isFeatured} onChange={set('isFeatured')} className="accent-primary w-4 h-4" />
          Mark as recommended
        </label>
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" onClick={onClose} className={`${SMALL_BUTTON} bg-background text-text`}>
            Back
          </button>
          <button type="submit" disabled={isSaving} className={`${SMALL_BUTTON} bg-primary text-surface`}>
            {isSaving ? 'Saving…' : 'Save plan'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function DeleteDialog({ plan, onClose, onDeleted }) {
  const [error, setError] = useState('');
  const [isDeleting, setIsDeleting] = useState(false);
  const remove = async () => {
    setIsDeleting(true);
    try {
      await deletePlatformSubscriptionPlan(plan.id);
      onDeleted(`${plan.name} deleted.`);
    } catch (err) {
      setError(err?.message || 'Unable to delete the plan.');
      setIsDeleting(false);
    }
  };
  return (
    <Modal title={`Delete ${plan.name}?`} onClose={onClose}>
      {error && <Alert>{error}</Alert>}
      <p className="font-sans text-[14px] leading-[22px] text-muted">
        Only plans that were never used can be deleted. Deactivate a used plan to stop selling it.
      </p>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} className={`${SMALL_BUTTON} bg-background text-text`}>
          Keep plan
        </button>
        <button type="button" disabled={isDeleting} onClick={remove} className={`${SMALL_BUTTON} bg-danger text-surface`}>
          {isDeleting ? 'Deleting…' : 'Delete plan'}
        </button>
      </div>
    </Modal>
  );
}

export default function PlanManagement({ plans, isSuperAdmin, onChanged }) {
  const [cycle, setCycle] = useState('monthly');
  const [catalog, setCatalog] = useState(null);
  const [form, setForm] = useState(null); // { plan } or { plan: null } for a new one
  const [deleting, setDeleting] = useState(null);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!isSuperAdmin) return;
    getBillingSettings()
      .then((data) => setCatalog(data.featureCatalog))
      .catch((err) => setError(err?.message || 'Unable to load the feature list.'));
  }, [isSuperAdmin]);

  const finish = (message) => {
    setForm(null);
    setDeleting(null);
    setError('');
    setNotice(message);
    onChanged();
  };

  const toggle = async (plan) => {
    setBusyId(plan.id);
    try {
      await updatePlatformSubscriptionPlanStatus(plan.id, !plan.isActive);
      finish(plan.isActive ? `${plan.name} is no longer on sale.` : `${plan.name} is on sale.`);
    } catch (err) {
      setError(err?.message || 'Unable to change the plan.');
    } finally {
      setBusyId('');
    }
  };

  return (
    <>
      {error && <Alert>{error}</Alert>}
      {notice && <Alert tone="success">{notice}</Alert>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="inline-flex items-center gap-2 font-sans text-[13px] text-muted">
          Show prices
          <select
            value={cycle}
            onChange={(e) => setCycle(e.target.value)}
            className="bg-surface border border-border rounded-md px-3 py-2 text-text focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <option value="monthly">Monthly</option>
            <option value="yearly">Yearly</option>
          </select>
        </label>
        {isSuperAdmin && (
          <button
            type="button"
            disabled={!catalog}
            onClick={() => setForm({ plan: null })}
            className={`${SMALL_BUTTON} inline-flex items-center gap-1.5 bg-primary text-surface`}
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            Create plan
          </button>
        )}
      </div>

      {plans.length === 0 ? (
        <p className="bg-surface rounded-lg p-8 text-center font-sans text-[14px] text-muted">No plans yet.</p>
      ) : (
        <section aria-label="Plans" className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-start">
          {plans.map((plan) => (
            <div key={plan.id} className="flex flex-col gap-2">
              <SubscriptionPlanCard plan={plan} billingCycle={cycle} />
              <div className="flex flex-wrap items-center gap-2">
                {!plan.isActive && <span className="font-sans font-semibold text-[13px] text-danger">Not on sale</span>}
                {isSuperAdmin && (
                  <>
                    <button
                      type="button"
                      disabled={!catalog}
                      onClick={() => setForm({ plan })}
                      aria-label={`Edit ${plan.name}`}
                      className={`${SMALL_BUTTON} bg-secondary text-primary`}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      disabled={busyId === plan.id}
                      onClick={() => toggle(plan)}
                      aria-label={`${plan.isActive ? 'Deactivate' : 'Activate'} ${plan.name}`}
                      className={`${SMALL_BUTTON} bg-surface text-text`}
                    >
                      {plan.isActive ? 'Deactivate' : 'Activate'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleting(plan)}
                      aria-label={`Delete ${plan.name}`}
                      className={`${SMALL_BUTTON} bg-surface text-danger`}
                    >
                      Delete
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
        </section>
      )}

      <AnimatePresence>
        {form && catalog && (
          <PlanForm plan={form.plan} catalog={catalog} onClose={() => setForm(null)} onSaved={finish} />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {deleting && <DeleteDialog plan={deleting} onClose={() => setDeleting(null)} onDeleted={finish} />}
      </AnimatePresence>
    </>
  );
}
