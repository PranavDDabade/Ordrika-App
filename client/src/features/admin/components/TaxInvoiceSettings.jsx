import { useState } from 'react';
import Alert from '../../../components/ui/Alert.jsx';
import { updateAdminInvoiceSettings } from '../../../services/adminService.js';

const MODES = [
  ['off', 'Off', 'Guests get a bill and a payment receipt. Neither is a tax invoice.'],
  ['on_payment', 'When an order is paid', 'Each paid order gets its own numbered tax invoice.'],
  ['on_completion', 'When a paid order is completed', 'The invoice waits until the order is served and closed.'],
];

/** Numbered GST invoices. Off until the owner says their accountant agreed. */
export default function TaxInvoiceSettings({ mode, hasGstin, isOwner, onSaved }) {
  const [choice, setChoice] = useState(mode);
  const [confirmed, setConfirmed] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');
  const turnsOn = mode === 'off' && choice !== 'off';

  const save = async () => {
    setIsSaving(true);
    setError('');
    try {
      onSaved(await updateAdminInvoiceSettings({ mode: choice, accountantConfirmed: confirmed }));
    } catch (err) {
      setError(err?.message || 'Could not save this setting.');
      setIsSaving(false);
    }
  };

  return (
    <section className="w-full bg-surface rounded-lg p-6 flex flex-col gap-4 max-w-[680px]">
      <div className="flex flex-col gap-1">
        <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">GST tax invoices</h2>
        <p className="font-sans text-[13px] leading-[20px] text-muted">
          Numbers run in order for each financial year. Refunds and cancellations of an invoiced order get a
          credit note. Orders from before you turn this on get no invoice.
        </p>
      </div>
      {error && <Alert>{error}</Alert>}
      <fieldset disabled={!isOwner || isSaving} className="flex flex-col gap-2">
        <legend className="sr-only">When to issue tax invoices</legend>
        {MODES.map(([id, label, hint]) => (
          <label key={id} className="flex items-start gap-3 rounded-md bg-background p-3 cursor-pointer">
            <input
              type="radio"
              name="invoice-mode"
              value={id}
              checked={choice === id}
              onChange={() => setChoice(id)}
              className="mt-1 accent-primary"
            />
            <span className="flex flex-col font-sans">
              <span className="font-semibold text-[14px] leading-[20px] text-text">{label}</span>
              <span className="text-[12px] leading-[18px] text-muted">{hint}</span>
            </span>
          </label>
        ))}
        {turnsOn && (
          <label className="flex items-start gap-3 p-1 font-sans text-[13px] leading-[20px] text-text cursor-pointer">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              className="mt-1 accent-primary"
            />
            My accountant has checked my GSTIN, tax rate, address and this choice.
          </label>
        )}
      </fieldset>
      {turnsOn && !hasGstin && (
        <p className="font-sans text-[13px] leading-[20px] text-danger">Add and save your GSTIN first.</p>
      )}
      {isOwner && choice !== mode && (
        <button
          type="button"
          disabled={isSaving || (turnsOn && (!confirmed || !hasGstin))}
          onClick={save}
          className="self-start px-4 py-2.5 rounded-md bg-primary text-surface font-sans font-semibold text-[14px] disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
        >
          {isSaving ? 'Saving…' : 'Save invoice setting'}
        </button>
      )}
    </section>
  );
}
