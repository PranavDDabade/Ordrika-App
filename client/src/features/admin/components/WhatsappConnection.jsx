import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import {
  checkAdminWhatsapp,
  connectAdminWhatsapp,
  disconnectAdminWhatsapp,
  getAdminWhatsapp,
} from '../../../services/adminService';

const EMPTY = { businessAccountId: '', phoneNumberId: '', accessToken: '', pin: '' };

const MESSAGES = {
  order_received: 'Order received',
  order_ready: 'Order ready',
  order_rejected: 'Order could not be prepared',
  order_cancelled: 'Order cancelled',
  loyalty_code: 'Loyalty code',
};

function stateLabel(status) {
  if (status === 'APPROVED') return ['Approved', 'text-success'];
  if (status === 'PENDING' || status === 'IN_APPEAL') return ['Waiting for WhatsApp', 'text-muted'];
  if (status === 'MISSING') return ['Not submitted', 'text-danger'];
  return ['Stopped by WhatsApp', 'text-danger'];
}

const inputClass =
  'w-full bg-surface border border-border rounded-md px-3 py-2.5 font-sans text-[14px] text-text focus:outline-none focus-visible:ring-2 focus-visible:ring-primary';
const primaryButton =
  'bg-primary text-surface rounded-md px-4 py-2.5 font-sans font-semibold text-[14px] disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary';
const plainButton =
  'bg-surface border border-border text-text rounded-md px-4 py-2.5 font-sans font-semibold text-[14px] disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary';

function Field({ label, hint, ...props }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="font-sans font-semibold text-[13px] text-text">{label}</span>
      <input className={inputClass} autoComplete="off" spellCheck={false} {...props} />
      {hint && <span className="font-sans text-[12px] leading-[18px] text-muted">{hint}</span>}
    </label>
  );
}

/** Connects the cafe's own WhatsApp Business number. The saved access token is never shown again. */
export default function WhatsappConnection({ connection, isOwner, onChange }) {
  const [form, setForm] = useState(EMPTY);
  const [editing, setEditing] = useState(false);
  const [needsPin, setNeedsPin] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const [loadFailed, setLoadFailed] = useState(false);

  const load = useCallback(async () => {
    setLoadFailed(false);
    setError('');
    try {
      onChange(await getAdminWhatsapp());
    } catch (err) {
      setLoadFailed(true);
      setError(`The WhatsApp settings could not be loaded. ${err?.message || ''}`.trim());
    }
  }, [onChange]);

  useEffect(() => {
    load();
  }, [load]);

  const run = async (name, action) => {
    setBusy(name);
    setError('');
    try {
      onChange(await action());
      return true;
    } catch (err) {
      if (err?.data?.error?.code === 'WHATSAPP_PIN_REQUIRED') setNeedsPin(true);
      setError(err?.message || 'That did not work. Please try again.');
      return false;
    } finally {
      setBusy('');
    }
  };

  const closeForm = () => {
    setForm(EMPTY);
    setEditing(false);
    setNeedsPin(false);
    setError('');
  };

  const submit = async (event) => {
    event.preventDefault();
    if (await run('connect', () => connectAdminWhatsapp(form))) closeForm();
  };

  const disconnect = () => {
    if (!window.confirm('Disconnect this WhatsApp number? Guests stop getting WhatsApp messages.')) return;
    run('disconnect', disconnectAdminWhatsapp);
  };

  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));

  if (!isOwner && !connection?.connected) return null;
  const showForm = isOwner && connection && (editing || !connection.connected);

  return (
    <section aria-label="WhatsApp number" className="border-t border-border pt-4 flex flex-col gap-3">
      <h3 className="font-sans font-semibold text-[14px] text-text">Your WhatsApp number</h3>
      {error && (
        <p role="alert" className="font-sans text-[13px] leading-[19px] text-danger">
          {error}
        </p>
      )}

      {connection?.connected && (
        <div className="bg-background rounded-md p-4 flex flex-col gap-3">
          <p className="font-sans text-[14px] text-text">
            <strong>{connection.displayPhone || 'Connected'}</strong>
            {connection.verifiedName && <span className="text-muted"> · guests see “{connection.verifiedName}”</span>}
          </p>
          {connection.problem && (
            <p className="font-sans text-[13px] leading-[19px] text-danger">
              WhatsApp no longer accepts the access token, so nothing is sent. Create a new token and connect again.
            </p>
          )}
          <ul className="flex flex-col gap-1.5">
            {connection.templates.map(({ key, status }) => {
              const [text, color] = stateLabel(status);
              return (
                <li key={key} className="flex justify-between gap-3 font-sans text-[13px]">
                  <span className="text-text">{MESSAGES[key] || key}</span>
                  <span className={color}>{text}</span>
                </li>
              );
            })}
          </ul>
          {!connection.ready && !connection.problem && (
            <p className="font-sans text-[12px] leading-[18px] text-muted">
              WhatsApp checks each message text before it can be sent. Guests are offered WhatsApp once the four
              order messages are approved.
            </p>
          )}
          {isOwner && !editing && (
            <div className="flex flex-wrap gap-2">
              <button type="button" className={plainButton} disabled={Boolean(busy)} onClick={() => run('check', checkAdminWhatsapp)}>
                <RefreshCw className={`inline w-4 h-4 mr-1.5 ${busy === 'check' ? 'animate-spin' : ''}`} aria-hidden="true" />
                Check again
              </button>
              <button type="button" className={plainButton} disabled={Boolean(busy)} onClick={() => setEditing(true)}>
                Change
              </button>
              <button type="button" className={`${plainButton} text-danger`} disabled={Boolean(busy)} onClick={disconnect}>
                Disconnect
              </button>
            </div>
          )}
        </div>
      )}

      {loadFailed && (
        <button type="button" className={`${plainButton} self-start`} onClick={load}>
          Try again
        </button>
      )}

      {showForm && (
        <form onSubmit={submit} className="flex flex-col gap-3">
          {!connection.connected && (
            <p className="font-sans text-[13px] leading-[19px] text-muted">
              Messages come from your own number and show your cafe’s name. You need a WhatsApp Business account
              at Meta; Meta bills you directly for the messages.
            </p>
          )}
          <p className="font-sans text-[13px] leading-[19px] text-muted">
            You find these three details at developers.facebook.com, in your app under WhatsApp → API setup.
          </p>
          <Field label="WhatsApp Business Account ID" inputMode="numeric" required value={form.businessAccountId} onChange={set('businessAccountId')} />
          <Field
            label="Phone number ID"
            hint="A long number from Meta, not the phone number itself."
            inputMode="numeric"
            required
            value={form.phoneNumberId}
            onChange={set('phoneNumberId')}
          />
          <Field
            label="Access token"
            hint="Kept encrypted and never shown again."
            type="password"
            autoComplete="new-password"
            required
            value={form.accessToken}
            onChange={set('accessToken')}
          />
          {needsPin && (
            <Field label="6-digit PIN" inputMode="numeric" maxLength={6} required value={form.pin} onChange={set('pin')} />
          )}
          <div className="flex gap-2">
            <button type="submit" className={primaryButton} disabled={Boolean(busy)}>
              {busy === 'connect' ? 'Checking with WhatsApp…' : 'Connect WhatsApp'}
            </button>
            {connection.connected && (
              <button type="button" className={plainButton} disabled={Boolean(busy)} onClick={closeForm}>
                Cancel
              </button>
            )}
          </div>
        </form>
      )}
    </section>
  );
}
