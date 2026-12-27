import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import QRCode from 'qrcode';
import { Check, Copy, PlusCircle, QrCode, Users, X } from 'lucide-react';
import { useCustomerSession } from '../../../context/CustomerSessionContext.jsx';

export default function BillingPartyModal({ open, onClose, initialTab = 'current' }) {
  const { cafe, table, qrCredentials, tableSession, switchBillingParty } = useCustomerSession();
  const [tab, setTab] = useState(initialTab);
  const [joinCode, setJoinCode] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [partyKind, setPartyKind] = useState('group');
  const [partyName, setPartyName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState('');

  const party = tableSession?.billingParty || null;
  const code = party?.joinCode || '';
  const shareUrl =
    qrCredentials?.cafeSlug && qrCredentials?.qrToken && code && typeof window !== 'undefined'
      ? `${window.location.origin}/customer/menu?cafe=${encodeURIComponent(qrCredentials.cafeSlug)}&table=${encodeURIComponent(table?.number || qrCredentials.tableNumber || '')}&token=${encodeURIComponent(qrCredentials.qrToken)}&group=${encodeURIComponent(code)}`
      : '';

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setError('');
  }, [open, initialTab]);

  useEffect(() => {
    if (!open || !shareUrl) {
      setQrDataUrl('');
      return;
    }
    let active = true;
    QRCode.toDataURL(shareUrl, { width: 180, margin: 1 })
      .then((url) => active && setQrDataUrl(url))
      .catch(() => active && setQrDataUrl(''));
    return () => {
      active = false;
    };
  }, [open, shareUrl]);

  const copyText = (kind, value) => {
    if (!value) return;
    navigator.clipboard?.writeText?.(value).catch(() => {});
    setCopied(kind);
    window.setTimeout(() => setCopied(''), 1800);
  };

  const handleJoinGroup = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    const res = await switchBillingParty({
      mode: 'join_group',
      joinCode: joinCode.trim().toUpperCase(),
      displayName: displayName.trim(),
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setJoinCode('');
    setTab('current');
  };

  const handleCreateParty = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    const res = await switchBillingParty({
      mode: 'new_bill',
      kind: partyKind,
      partyName: partyName.trim(),
      displayName: displayName.trim(),
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setPartyName('');
    setTab('current');
  };

  return (
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Table billing groups"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-text/45 backdrop-blur-[1px]"
          />
          <motion.div
            initial={{ y: 24, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 24, opacity: 0 }}
            className="relative z-10 w-full max-w-[440px] max-h-[90dvh] overflow-y-auto bg-surface rounded-t-xl sm:rounded-xl p-5 flex flex-col gap-4 shadow-xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-display font-semibold text-[22px] leading-[28px] text-text">
                  Table {table?.number || qrCredentials?.tableNumber} · Bills &amp; Groups
                </h2>
                <p className="font-sans text-[12px] text-muted">
                  Share one bill with friends or keep separate bills at {cafe?.name || 'your table'}.
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="w-8 h-8 rounded-full bg-background text-text flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div role="tablist" className="grid grid-cols-3 gap-1.5 bg-background p-1 rounded-lg">
              {[
                { id: 'current', label: 'Your bill' },
                { id: 'join', label: 'Join group' },
                { id: 'new', label: 'New bill' },
              ].map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === item.id}
                  onClick={() => {
                    setTab(item.id);
                    setError('');
                  }}
                  className={`py-2 px-2 rounded-md font-sans font-semibold text-[12px] transition-colors ${
                    tab === item.id ? 'bg-primary text-surface' : 'text-muted hover:text-text'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {error && (
              <p role="alert" className="rounded-md bg-warning px-3 py-2 font-sans text-[13px] text-danger">
                {error}
              </p>
            )}

            {tab === 'current' && (
              <div className="flex flex-col gap-3">
                <div className="rounded-lg bg-background p-4 flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-sans font-semibold text-[15px] text-text">
                      {party?.name || 'Your Bill'}
                    </span>
                    <span
                      className={`px-2.5 py-0.5 rounded-full font-sans text-[11px] font-semibold ${
                        party?.isPaidLocked
                          ? 'bg-success/15 text-success'
                          : 'bg-secondary text-primary'
                      }`}
                    >
                      {party?.isPaidLocked ? 'Paid' : party?.kind === 'individual' ? 'Individual' : 'Group bill'}
                    </span>
                  </div>
                  {party?.participants?.length > 0 && (
                    <p className="font-sans text-[12px] text-muted flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        In this bill: {party.participants.map((p) => p.label).join(', ')}
                      </span>
                    </p>
                  )}
                </div>

                {code && !party?.isPaidLocked && (
                  <div className="rounded-lg border border-border p-4 flex flex-col items-center gap-3 text-center">
                    <div className="flex flex-col gap-0.5">
                      <span className="font-sans text-[11px] uppercase tracking-wider text-muted">
                        Group joining code
                      </span>
                      <span
                        data-testid="billing-party-join-code"
                        className="font-mono font-bold text-[22px] tracking-[0.16em] text-primary"
                      >
                        {code}
                      </span>
                    </div>

                    {qrDataUrl && (
                      <img
                        src={qrDataUrl}
                        alt={`QR code to join ${party?.name || 'this bill'}`}
                        className="w-[152px] h-[152px] rounded-md border border-border bg-surface p-1.5"
                      />
                    )}

                    <div className="w-full grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => copyText('code', code)}
                        className="h-10 rounded-full bg-secondary text-primary font-sans font-semibold text-[12px] inline-flex items-center justify-center gap-1.5"
                      >
                        {copied === 'code' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        {copied === 'code' ? 'Copied code' : 'Copy code'}
                      </button>
                      <button
                        type="button"
                        disabled={!shareUrl}
                        onClick={() => copyText('link', shareUrl)}
                        className="h-10 rounded-full bg-primary text-surface font-sans font-semibold text-[12px] inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                      >
                        {copied === 'link' ? <Check className="w-3.5 h-3.5" /> : <QrCode className="w-3.5 h-3.5" />}
                        {copied === 'link' ? 'Copied link' : 'Share link'}
                      </button>
                    </div>
                  </div>
                )}

                {party?.isPaidLocked && (
                  <button
                    type="button"
                    onClick={() => setTab('new')}
                    className="h-11 rounded-full bg-primary text-surface font-sans font-semibold text-[13px] inline-flex items-center justify-center gap-2"
                  >
                    <PlusCircle className="w-4 h-4" />
                    Start a new bill to order more
                  </button>
                )}
              </div>
            )}

            {tab === 'join' && (
              <form onSubmit={handleJoinGroup} className="flex flex-col gap-3">
                <label className="flex flex-col gap-1">
                  <span className="font-sans text-[12px] text-muted">Group joining code</span>
                  <input
                    type="text"
                    required
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                    placeholder="e.g. K7M9P2WX"
                    className="h-11 rounded-md bg-background border border-border px-3 font-mono text-[15px] tracking-wider uppercase text-text focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-sans text-[12px] text-muted">Your name (optional)</span>
                  <input
                    type="text"
                    maxLength={40}
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="e.g. Priya"
                    className="h-11 rounded-md bg-background border border-border px-3 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </label>
                <button
                  type="submit"
                  disabled={busy}
                  className="h-11 rounded-full bg-primary text-surface font-sans font-semibold text-[14px] disabled:opacity-50"
                >
                  {busy ? 'Joining…' : 'Join existing group'}
                </button>
              </form>
            )}

            {tab === 'new' && (
              <form onSubmit={handleCreateParty} className="flex flex-col gap-3">
                <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Bill type">
                  {[
                    { id: 'group', label: 'Group bill', desc: 'Get a code for friends' },
                    { id: 'individual', label: 'Individual bill', desc: 'Just for you' },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setPartyKind(opt.id)}
                      className={`p-3 rounded-lg border text-left transition-colors ${
                        partyKind === opt.id
                          ? 'border-primary bg-secondary/60'
                          : 'border-border bg-background'
                      }`}
                    >
                      <span className="block font-sans font-semibold text-[13px] text-text">{opt.label}</span>
                      <span className="block font-sans text-[11px] text-muted">{opt.desc}</span>
                    </button>
                  ))}
                </div>
                <label className="flex flex-col gap-1">
                  <span className="font-sans text-[12px] text-muted">Bill or group label (optional)</span>
                  <input
                    type="text"
                    maxLength={40}
                    value={partyName}
                    onChange={(e) => setPartyName(e.target.value)}
                    placeholder={partyKind === 'individual' ? 'e.g. Alex' : 'e.g. Office Team'}
                    className="h-11 rounded-md bg-background border border-border px-3 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-sans text-[12px] text-muted">Your name (optional)</span>
                  <input
                    type="text"
                    maxLength={40}
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="e.g. Alex"
                    className="h-11 rounded-md bg-background border border-border px-3 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </label>
                <button
                  type="submit"
                  disabled={busy}
                  className="h-11 rounded-full bg-primary text-surface font-sans font-semibold text-[14px] disabled:opacity-50"
                >
                  {busy ? 'Creating…' : 'Start new bill'}
                </button>
              </form>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
