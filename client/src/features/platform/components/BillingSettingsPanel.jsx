import { useCallback, useEffect, useState } from 'react';
import Alert from '../../../components/ui/Alert';
import { getBillingSettings, updateBillingSettings } from '../../../services/platformService';

const FIELD =
  'bg-background rounded-md px-3 py-2.5 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary';

export default function BillingSettingsPanel() {
  const [draft, setDraft] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const { settings } = await getBillingSettings();
      setDraft({ trialDays: String(settings.trialDays), supportEmail: settings.supportEmail || '' });
      setLoadError('');
    } catch (err) {
      setLoadError(err?.message || 'Unable to load billing settings.');
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const submit = async (event) => {
    event.preventDefault();
    if (isSaving) return;
    setIsSaving(true);
    setError('');
    setNotice('');
    try {
      await updateBillingSettings({ trialDays: Number(draft.trialDays), supportEmail: draft.supportEmail.trim() });
      setNotice('Settings saved.');
    } catch (err) {
      setError(err?.message || 'Unable to save settings.');
    } finally {
      setIsSaving(false);
    }
  };

  if (loadError) {
    return (
      <Alert actionLabel="Retry" onAction={load}>
        {loadError}
      </Alert>
    );
  }
  if (!draft) return <div className="h-[220px] rounded-lg bg-surface animate-pulse" role="status" aria-label="Loading" />;

  return (
    <form onSubmit={submit} className="w-full max-w-[520px] bg-surface rounded-lg p-5 sm:p-6 flex flex-col gap-4">
      {error && <Alert>{error}</Alert>}
      {notice && <Alert tone="success">{notice}</Alert>}
      <label className="flex flex-col gap-1">
        <span className="font-sans font-semibold text-[14px] text-text">Free trial length (days)</span>
        <input
          type="number"
          min="1"
          max="90"
          required
          value={draft.trialDays}
          onChange={(e) => setDraft((prev) => ({ ...prev, trialDays: e.target.value }))}
          className={FIELD}
        />
        <span className="font-sans text-[12px] leading-[18px] text-muted">
          Applies to cafes that sign up from now on. Running trials keep their end date.
        </span>
      </label>
      <label className="flex flex-col gap-1">
        <span className="font-sans font-semibold text-[14px] text-text">Support email</span>
        <input
          type="email"
          value={draft.supportEmail}
          onChange={(e) => setDraft((prev) => ({ ...prev, supportEmail: e.target.value }))}
          placeholder="support@example.com"
          className={FIELD}
        />
        <span className="font-sans text-[12px] leading-[18px] text-muted">
          Shown to owners on the subscription and expired pages.
        </span>
      </label>
      <button
        type="submit"
        disabled={isSaving}
        className="self-start px-4 py-2.5 rounded-md bg-primary text-surface font-sans font-semibold text-[14px] disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
      >
        {isSaving ? 'Saving…' : 'Save settings'}
      </button>
    </form>
  );
}
