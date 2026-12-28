import { useEffect, useState } from 'react';
import { useAuth } from '../../../context/AuthContext';
import { acceptPolicies, getPendingPolicies } from '../../../services/authService';
import PolicyConsent from './PolicyConsent';

/** Asks the owner to read policies that are new or changed. The cafe keeps running meanwhile. */
export default function PolicyUpdateNotice() {
  const { user } = useAuth();
  const isOwner = user?.role === 'owner';
  const [pending, setPending] = useState([]);
  const [checked, setChecked] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOwner) return undefined;
    let active = true;
    getPendingPolicies()
      .then((policies) => active && setPending(policies))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isOwner]);

  if (!isOwner || pending.length === 0) return null;

  const accept = async () => {
    setIsSaving(true);
    setError('');
    try {
      await acceptPolicies(Object.fromEntries(pending.map((policy) => [policy.id, policy.version])));
      setPending([]);
    } catch (err) {
      setError(err?.message || 'Could not save your answer. Please try again.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <section
      aria-label="Policies to accept"
      className="w-full rounded-md bg-surface border border-border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
    >
      <div className="flex flex-col gap-1.5">
        <h2 className="font-sans font-semibold text-[14px] leading-[20px] text-text">Please read CafeFlow’s policies</h2>
        <PolicyConsent policies={pending} checked={checked} disabled={isSaving} onChange={setChecked} />
        {error && (
          <p role="alert" className="font-sans text-[13px] leading-[20px] text-danger">
            {error}
          </p>
        )}
      </div>
      <button
        type="button"
        disabled={!checked || isSaving}
        onClick={accept}
        className="shrink-0 px-4 py-2.5 rounded-md bg-primary text-surface font-sans font-semibold text-[14px] disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
      >
        {isSaving ? 'Saving…' : 'Accept'}
      </button>
    </section>
  );
}
