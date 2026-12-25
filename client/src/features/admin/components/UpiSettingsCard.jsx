import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Check, Loader2, Smartphone } from 'lucide-react';
import { updateAdminPreferences } from '../../../services/adminService';

const VPA_PATTERN = /^[a-z0-9][a-z0-9._-]{1,255}@[a-z][a-z0-9.-]{1,63}$/i;

/**
 * The cafe's own UPI ID. Guests pay it directly (no gateway, no fee) and staff confirm each
 * payment from the "UPI payments to check" list.
 */
export default function UpiSettingsCard({ upi, paymentMethods, onSaved, onError }) {
  const [draft, setDraft] = useState({ enabled: false, vpa: '', payeeName: '' });
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState(0);
  const [fieldError, setFieldError] = useState('');

  useEffect(() => {
    if (upi) setDraft({ enabled: Boolean(upi.enabled), vpa: upi.vpa || '', payeeName: upi.payeeName || '' });
  }, [upi]);

  const dirty =
    !upi ||
    draft.enabled !== Boolean(upi.enabled) ||
    draft.vpa.trim().toLowerCase() !== (upi.vpa || '') ||
    draft.payeeName.trim() !== (upi.payeeName || '');

  const save = async (event) => {
    event.preventDefault();
    const vpa = draft.vpa.trim().toLowerCase();
    if (vpa && !VPA_PATTERN.test(vpa)) {
      setFieldError('Enter a valid UPI ID, like yourcafe@okaxis.');
      return;
    }
    if (draft.enabled && !vpa) {
      setFieldError('Add your UPI ID before turning on UPI payments.');
      return;
    }
    setFieldError('');
    setSaving(true);
    onError?.('');
    try {
      const settings = await updateAdminPreferences({
        upi: { enabled: draft.enabled, vpa, payeeName: draft.payeeName.trim() },
      });
      onSaved?.(settings);
      setSavedAt(Date.now());
    } catch (err) {
      onError?.(err?.message || 'Unable to save UPI settings.');
    } finally {
      setSaving(false);
    }
  };

  const justSaved = savedAt && Date.now() - savedAt < 4000 && !dirty;

  return (
    <form
      onSubmit={save}
      noValidate
      aria-label="UPI payments"
      className="bg-surface rounded-lg p-6 flex flex-col gap-5 max-w-[880px]"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="flex gap-3">
          <span className="w-9 h-9 shrink-0 rounded-full bg-secondary text-primary flex items-center justify-center">
            <Smartphone className="w-4 h-4" aria-hidden="true" />
          </span>
          <div className="flex flex-col gap-1">
            <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">UPI to your own account</h2>
            <p className="font-sans text-[13px] leading-[19px] text-muted max-w-[560px]">
              Guests pay straight to your UPI ID, so the money lands in your bank at once with no fee. Your staff
              confirm each payment from <span className="font-semibold text-text">UPI payments to check</span> on
              the Live orders and waiter screens.
            </p>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={draft.enabled}
          aria-label="Take UPI payments"
          onClick={() => setDraft((d) => ({ ...d, enabled: !d.enabled }))}
          className={`relative w-11 h-6 shrink-0 rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
            draft.enabled ? 'bg-primary' : 'bg-border'
          }`}
        >
          <motion.span
            layout
            transition={{ type: 'spring', stiffness: 500, damping: 32 }}
            className={`absolute top-0.5 w-5 h-5 rounded-full bg-surface shadow ${draft.enabled ? 'right-0.5' : 'left-0.5'}`}
          />
        </button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5">
          <span className="font-sans font-semibold text-[12px] text-text">UPI ID</span>
          <input
            type="text"
            autoComplete="off"
            spellCheck={false}
            placeholder="yourcafe@okaxis"
            value={draft.vpa}
            onChange={(e) => {
              setDraft((d) => ({ ...d, vpa: e.target.value }));
              setFieldError('');
            }}
            aria-invalid={Boolean(fieldError)}
            className="h-11 rounded-md bg-background px-3 font-mono text-[14px] text-text placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-primary"
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="font-sans font-semibold text-[12px] text-text">Name guests see</span>
          <input
            type="text"
            maxLength={60}
            placeholder="Your cafe name"
            value={draft.payeeName}
            onChange={(e) => setDraft((d) => ({ ...d, payeeName: e.target.value }))}
            className="h-11 rounded-md bg-background px-3 font-sans text-[14px] text-text placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-primary"
          />
        </label>
      </div>
      {fieldError && <p role="alert" className="font-sans text-[12px] text-danger -mt-2">{fieldError}</p>}

      <ul className="flex flex-col gap-1.5 font-sans text-[12px] leading-[18px] text-muted list-disc pl-5">
        <li>Use a business UPI ID (PhonePe Business, Paytm for Business, Google Pay for Business). Some UPI apps limit payments to personal UPI IDs.</li>
        <li>When this is on, guests pay online by UPI instead of the card checkout.</li>
        <li>UPI orders go to the kitchen straight away, like counter orders. Guests give the 12-digit UPI reference so your staff can match the payment.</li>
        {paymentMethods === 'counter' && (
          <li className="text-text font-semibold">“Counter only” is selected above, so guests will not see UPI until you allow online payment.</li>
        )}
      </ul>

      <div className="flex items-center gap-3">
        <motion.button
          type="submit"
          disabled={saving || !dirty}
          whileTap={{ scale: saving || !dirty ? 1 : 0.98 }}
          className="h-10 px-5 rounded-full bg-primary text-surface font-sans font-semibold text-[13px] inline-flex items-center gap-2 disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
        >
          {saving && <Loader2 className="w-4 h-4 animate-spin" />}
          Save UPI settings
        </motion.button>
        {justSaved ? (
          <span role="status" className="inline-flex items-center gap-1 font-sans text-[12px] text-success">
            <Check className="w-3.5 h-3.5" /> Saved
          </span>
        ) : null}
      </div>
    </form>
  );
}
