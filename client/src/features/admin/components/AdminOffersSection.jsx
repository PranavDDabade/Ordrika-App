import { LIMITS, amountProblem } from '../../../utils/limits';
import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Eye, EyeOff, Pencil, Plus, RefreshCw, TicketPercent, Trash2, X } from 'lucide-react';
import PageHeader from './PageHeader';
import {
  createAdminCoupon,
  deleteAdminCoupon,
  getAdminCoupons,
  paiseToRupeesInput,
  rupeesToPaise,
  updateAdminCoupon,
} from '../../../services/adminService';
import { formatPaise } from '../../../utils/currency';

const EMPTY_DRAFT = {
  code: '',
  description: '',
  type: 'percent',
  value: '10',
  maxDiscountRupees: '',
  minOrderRupees: '',
  usageLimit: '',
  startsAt: '',
  endsAt: '',
  active: true,
  showToGuests: true,
};

function toDateInput(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function describe(c) {
  const base = c.type === 'percent' ? `${(c.value / 100).toFixed(c.value % 100 ? 1 : 0)}% off` : `${formatPaise(c.value)} off`;
  const cap = c.type === 'percent' && c.maxDiscountPaise ? ` (up to ${formatPaise(c.maxDiscountPaise)})` : '';
  return base + cap;
}

function couponState(c) {
  const now = Date.now();
  if (!c.active) return { label: 'Paused', tone: 'bg-background text-muted' };
  if (c.startsAt && new Date(c.startsAt).getTime() > now) return { label: 'Scheduled', tone: 'bg-warning text-text' };
  if (c.endsAt && new Date(c.endsAt).getTime() < now) return { label: 'Expired', tone: 'bg-danger/10 text-danger' };
  if (c.usageLimit && c.usedCount >= c.usageLimit) return { label: 'Used up', tone: 'bg-danger/10 text-danger' };
  return { label: 'Live', tone: 'bg-secondary text-primary' };
}

export default function AdminOffersSection({ realtimeTick = 0 }) {
  const [coupons, setCoupons] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null); // { id?, ...draft }
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [busyId, setBusyId] = useState('');

  const load = useCallback(async () => {
    try {
      setCoupons(await getAdminCoupons());
      setError('');
    } catch (err) {
      setError(err?.message || 'Unable to load offers.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, realtimeTick]);

  const openEdit = (c) => {
    setFormError('');
    setEditing(
      c
        ? {
            id: c.id,
            code: c.code,
            description: c.description,
            type: c.type,
            value: c.type === 'percent' ? String(c.value / 100) : paiseToRupeesInput(c.value),
            maxDiscountRupees: c.maxDiscountPaise ? paiseToRupeesInput(c.maxDiscountPaise) : '',
            minOrderRupees: c.minOrderPaise ? paiseToRupeesInput(c.minOrderPaise) : '',
            usageLimit: c.usageLimit ? String(c.usageLimit) : '',
            startsAt: toDateInput(c.startsAt),
            endsAt: toDateInput(c.endsAt),
            active: c.active,
            showToGuests: c.showToGuests,
          }
        : { ...EMPTY_DRAFT }
    );
  };

  const save = async (e) => {
    e.preventDefault();
    if (saving) return;
    setFormError('');
    const d = editing;
    const valueNum = Number(d.value);
    if (!Number.isFinite(valueNum) || valueNum <= 0) {
      setFormError('Enter a discount above zero.');
      return;
    }
    if (d.type === 'percent' && valueNum > 100) {
      setFormError('A percentage discount can’t be more than 100%.');
      return;
    }
    const payload = {
      code: d.code.trim().toUpperCase(),
      description: d.description.trim(),
      type: d.type,
      value: d.type === 'percent' ? Math.round(valueNum * 100) : rupeesToPaise(valueNum),
      maxDiscountPaise:
        d.type === 'percent' && d.maxDiscountRupees !== '' ? rupeesToPaise(d.maxDiscountRupees) : null,
      minOrderPaise: d.minOrderRupees !== '' ? rupeesToPaise(d.minOrderRupees) : null,
      usageLimit: d.usageLimit !== '' ? Number(d.usageLimit) : null,
      // Dates are whole days in the cafe owner's local time
      startsAt: d.startsAt ? new Date(`${d.startsAt}T00:00:00`).toISOString() : null,
      endsAt: d.endsAt ? new Date(`${d.endsAt}T23:59:59`).toISOString() : null,
      active: d.active,
      showToGuests: d.showToGuests,
    };
    const problem =
      (d.type === 'flat' && amountProblem(payload.value, LIMITS.couponAmountPaise, 'The discount')) ||
      (payload.maxDiscountPaise !== null &&
        amountProblem(payload.maxDiscountPaise, LIMITS.couponAmountPaise, 'The largest discount')) ||
      (d.minOrderRupees !== '' &&
        amountProblem(payload.minOrderPaise, LIMITS.couponMinOrderPaise, 'The smallest order'));
    if (problem) {
      setFormError(problem);
      return;
    }
    setSaving(true);
    try {
      if (d.id) {
        const updated = await updateAdminCoupon(d.id, payload);
        setCoupons((prev) => prev.map((c) => (c.id === d.id ? updated : c)));
      } else {
        const created = await createAdminCoupon(payload);
        setCoupons((prev) => [created, ...prev]);
      }
      setEditing(null);
    } catch (err) {
      setFormError(err?.message || 'Unable to save this offer.');
    } finally {
      setSaving(false);
    }
  };

  const quickUpdate = async (c, patch) => {
    setBusyId(c.id);
    try {
      const updated = await updateAdminCoupon(c.id, patch);
      setCoupons((prev) => prev.map((x) => (x.id === c.id ? updated : x)));
    } catch (err) {
      setError(err?.message || 'Unable to update this offer.');
    } finally {
      setBusyId('');
    }
  };

  const remove = async (c) => {
    if (!window.confirm(`Delete coupon ${c.code}? Past orders keep their discount.`)) return;
    setBusyId(c.id);
    try {
      await deleteAdminCoupon(c.id);
      setCoupons((prev) => prev.filter((x) => x.id !== c.id));
    } catch (err) {
      setError(err?.message || 'Unable to delete this offer.');
    } finally {
      setBusyId('');
    }
  };

  const field = 'bg-background rounded-md px-3 py-2.5 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary';

  return (
    <>
      <PageHeader
        title="Offers & coupons"
        subtitle="Discount codes guests can enter at checkout. Offers marked visible also show on the guest menu."
        actionLabel="New coupon"
        feedbackLabel=""
        onAction={() => openEdit(null)}
      />

      {error && (
        <div role="alert" className="w-full bg-danger/10 border border-danger/30 text-danger rounded-md px-4 py-3 font-sans text-[13px] flex justify-between gap-3">
          <span>{error}</span>
          <button type="button" onClick={load} className="inline-flex items-center gap-1.5 font-semibold underline">
            <RefreshCw className="w-3.5 h-3.5" /> Retry
          </button>
        </div>
      )}

      {isLoading ? (
        <div className="w-full grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-[150px] rounded-lg bg-surface/70 animate-pulse" />
          ))}
        </div>
      ) : coupons.length === 0 ? (
        <div className="w-full bg-surface rounded-lg p-10 flex flex-col items-center gap-3 text-center">
          <span className="w-14 h-14 rounded-full bg-secondary text-primary flex items-center justify-center">
            <TicketPercent className="w-7 h-7" />
          </span>
          <h2 className="font-heading font-semibold text-[18px] text-text">No coupons yet</h2>
          <p className="font-sans text-[13px] text-muted max-w-[380px]">
            Try a welcome offer like <strong>WELCOME10</strong> — 10% off up to ₹100 — or a flat discount for slow afternoons.
          </p>
          <button type="button" onClick={() => openEdit(null)} className="mt-1 h-10 px-5 rounded-md bg-primary text-surface font-sans font-semibold text-[13px] inline-flex items-center gap-2">
            <Plus className="w-4 h-4" /> Create a coupon
          </button>
        </div>
      ) : (
        <motion.div layout className="w-full grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {coupons.map((c, i) => {
            const state = couponState(c);
            return (
              <motion.article
                key={c.id}
                layout
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: Math.min(i, 8) * 0.03 }}
                className="relative bg-surface rounded-lg p-5 flex flex-col gap-3 overflow-hidden"
              >
                <span aria-hidden="true" className="absolute -left-2.5 top-1/2 w-5 h-5 rounded-full bg-background" />
                <span aria-hidden="true" className="absolute -right-2.5 top-1/2 w-5 h-5 rounded-full bg-background" />
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-mono font-semibold text-[17px] tracking-[0.08em] text-primary">{c.code}</p>
                    <p className="font-sans font-semibold text-[14px] text-text">{describe(c)}</p>
                  </div>
                  <span className={`px-2 py-0.5 rounded-sm font-sans text-[11px] font-semibold shrink-0 ${state.tone}`}>{state.label}</span>
                </div>
                {c.description && <p className="font-sans text-[12px] text-muted">{c.description}</p>}
                <div className="border-t border-dashed border-border pt-3 grid grid-cols-2 gap-y-1 font-sans text-[12px]">
                  <span className="text-muted">Min. order</span>
                  <span className="text-right text-text">{c.minOrderPaise ? formatPaise(c.minOrderPaise) : '—'}</span>
                  <span className="text-muted">Used</span>
                  <span className="text-right text-text tabular">
                    {c.usedCount}
                    {c.usageLimit ? ` / ${c.usageLimit}` : ''}
                  </span>
                  <span className="text-muted">Valid</span>
                  <span className="text-right text-text">
                    {c.startsAt || c.endsAt
                      ? `${c.startsAt ? new Date(c.startsAt).toLocaleDateString() : 'now'} – ${c.endsAt ? new Date(c.endsAt).toLocaleDateString() : 'no end'}`
                      : 'Always'}
                  </span>
                </div>
                <div className="flex items-center gap-1 -ml-2 mt-auto">
                  <button type="button" onClick={() => openEdit(c)} className="px-2 py-1.5 rounded-sm font-sans font-semibold text-[12px] text-text hover:bg-background inline-flex items-center gap-1">
                    <Pencil className="w-3.5 h-3.5" /> Edit
                  </button>
                  <button
                    type="button"
                    disabled={busyId === c.id}
                    onClick={() => quickUpdate(c, { active: !c.active })}
                    className="px-2 py-1.5 rounded-sm font-sans font-semibold text-[12px] text-text hover:bg-background disabled:opacity-50"
                  >
                    {c.active ? 'Pause' : 'Resume'}
                  </button>
                  <button
                    type="button"
                    disabled={busyId === c.id}
                    onClick={() => quickUpdate(c, { showToGuests: !c.showToGuests })}
                    title={c.showToGuests ? 'Shown on the guest menu' : 'Hidden — guests need the code'}
                    className="px-2 py-1.5 rounded-sm font-sans font-semibold text-[12px] text-text hover:bg-background inline-flex items-center gap-1 disabled:opacity-50"
                  >
                    {c.showToGuests ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                    {c.showToGuests ? 'Visible' : 'Hidden'}
                  </button>
                  <button
                    type="button"
                    disabled={busyId === c.id}
                    onClick={() => remove(c)}
                    aria-label={`Delete ${c.code}`}
                    className="ml-auto p-1.5 rounded-sm text-danger hover:bg-danger/10 disabled:opacity-50"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </motion.article>
            );
          })}
        </motion.div>
      )}

      <AnimatePresence>
        {editing && (
          <div className="fixed inset-0 z-50 flex items-center justify-center px-4" role="dialog" aria-modal="true" aria-label="Coupon">
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setEditing(null)} className="fixed inset-0 bg-text/40 backdrop-blur-[1px]" />
            <motion.form
              onSubmit={save}
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              className="relative z-10 w-full max-w-[520px] max-h-[90vh] overflow-y-auto bg-surface rounded-lg p-6 flex flex-col gap-4 border border-border shadow-xl"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-heading font-bold text-[20px] text-text">{editing.id ? 'Edit coupon' : 'New coupon'}</h3>
                <button type="button" onClick={() => setEditing(null)} aria-label="Close" className="p-1.5 rounded-sm bg-background text-text">
                  <X className="w-4 h-4" />
                </button>
              </div>

              {formError && <p role="alert" className="rounded-md bg-danger/10 text-danger px-3 py-2 font-sans text-[13px]">{formError}</p>}

              <div className="grid grid-cols-2 gap-3">
                <label className="flex flex-col gap-1">
                  <span className="font-sans text-[12px] text-muted">Code</span>
                  <input
                    required
                    value={editing.code}
                    maxLength={24}
                    onChange={(e) => setEditing((d) => ({ ...d, code: e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '') }))}
                    placeholder="WELCOME10"
                    className={`${field} font-mono tracking-[0.06em]`}
                  />
                </label>
                <div className="flex flex-col gap-1">
                  <span className="font-sans text-[12px] text-muted">Type</span>
                  <div className="flex p-1 rounded-md bg-background">
                    {[
                      ['percent', '% off'],
                      ['flat', '₹ off'],
                    ].map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setEditing((d) => ({ ...d, type: id }))}
                        className={`flex-1 h-9 rounded-sm font-sans font-semibold text-[13px] ${editing.type === id ? 'bg-surface text-primary shadow-card' : 'text-muted'}`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <label className="flex flex-col gap-1">
                  <span className="font-sans text-[12px] text-muted">{editing.type === 'percent' ? 'Discount (%)' : 'Discount (₹)'}</span>
                  <input required type="number" min="0.01" step="0.01" value={editing.value} onChange={(e) => setEditing((d) => ({ ...d, value: e.target.value }))} className={field} />
                </label>
                {editing.type === 'percent' ? (
                  <label className="flex flex-col gap-1">
                    <span className="font-sans text-[12px] text-muted">Max discount (₹, optional)</span>
                    <input type="number" min="0" step="1" value={editing.maxDiscountRupees} onChange={(e) => setEditing((d) => ({ ...d, maxDiscountRupees: e.target.value }))} placeholder="No cap" className={field} />
                  </label>
                ) : (
                  <span />
                )}
                <label className="flex flex-col gap-1">
                  <span className="font-sans text-[12px] text-muted">Minimum order (₹)</span>
                  <input type="number" min="0" step="1" value={editing.minOrderRupees} onChange={(e) => setEditing((d) => ({ ...d, minOrderRupees: e.target.value }))} placeholder="None" className={field} />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-sans text-[12px] text-muted">Total uses allowed</span>
                  <input type="number" min="1" step="1" value={editing.usageLimit} onChange={(e) => setEditing((d) => ({ ...d, usageLimit: e.target.value }))} placeholder="Unlimited" className={field} />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-sans text-[12px] text-muted">Starts</span>
                  <input type="date" value={editing.startsAt} onChange={(e) => setEditing((d) => ({ ...d, startsAt: e.target.value }))} className={field} />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-sans text-[12px] text-muted">Ends</span>
                  <input type="date" value={editing.endsAt} onChange={(e) => setEditing((d) => ({ ...d, endsAt: e.target.value }))} className={field} />
                </label>
              </div>

              <label className="flex flex-col gap-1">
                <span className="font-sans text-[12px] text-muted">Short note for guests (optional)</span>
                <input value={editing.description} maxLength={140} onChange={(e) => setEditing((d) => ({ ...d, description: e.target.value }))} placeholder="Weekday afternoons only" className={field} />
              </label>

              <div className="flex flex-col gap-2">
                {[
                  ['active', 'Active', 'Guests can use this code'],
                  ['showToGuests', 'Show on guest menu', 'Appears as an offer card on the menu and at checkout'],
                ].map(([key, label, hint]) => (
                  <label key={key} className="flex items-start gap-2.5 font-sans text-[13px] text-text cursor-pointer">
                    <input type="checkbox" checked={Boolean(editing[key])} onChange={(e) => setEditing((d) => ({ ...d, [key]: e.target.checked }))} className="mt-0.5 w-4 h-4 accent-[rgb(var(--c-primary))]" />
                    <span>
                      <span className="font-semibold">{label}</span>
                      <span className="block text-[12px] text-muted">{hint}</span>
                    </span>
                  </label>
                ))}
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button type="button" onClick={() => setEditing(null)} className="px-4 py-2.5 rounded-md bg-background font-sans font-semibold text-[14px] text-text">
                  Cancel
                </button>
                <button type="submit" disabled={saving} className="px-5 py-2.5 rounded-md bg-primary font-sans font-semibold text-[14px] text-surface disabled:opacity-50">
                  {saving ? 'Saving...' : editing.id ? 'Save coupon' : 'Create coupon'}
                </button>
              </div>
            </motion.form>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
