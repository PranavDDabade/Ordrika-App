import { guestError, guestLabel } from '../../../i18n/guestText.js';
import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import QRCode from 'qrcode';
import { Check, Copy, Link2, PlusCircle, RefreshCw, Users, X } from 'lucide-react';
import { useCustomerSession } from '../../../context/CustomerSessionContext.jsx';
import { useT } from '../../../i18n/I18nProvider.jsx';
import { cleanGroupCode } from '../../../utils/groupCode.js';

export default function BillingPartyModal({ open, onClose, initialTab = 'current' }) {
  const { cafe, table, qrCredentials, tableSession, participantToken, switchBillingParty, createGroupInvite } =
    useCustomerSession();
  const t = useT();
  const [tab, setTab] = useState(initialTab);
  const [joinCode, setJoinCode] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [partyKind, setPartyKind] = useState('group');
  const [partyName, setPartyName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState('');
  // { partyId, inviteToken, expiresAt } of the link on screen
  const [invite, setInvite] = useState(null);
  const [inviteState, setInviteState] = useState('idle');

  const party = tableSession?.billingParty || null;
  const code = party?.joinCode || '';
  const canInvite = Boolean(code && participantToken && !party?.isPaidLocked);
  const activeInvite =
    invite && invite.partyId === party?.id && new Date(invite.expiresAt).getTime() > Date.now()
      ? invite
      : null;
  const shareUrl =
    qrCredentials?.cafeSlug && qrCredentials?.qrToken && activeInvite && typeof window !== 'undefined'
      ? `${window.location.origin}/customer/menu?cafe=${encodeURIComponent(qrCredentials.cafeSlug)}&table=${encodeURIComponent(table?.number || qrCredentials.tableNumber || '')}&token=${encodeURIComponent(qrCredentials.qrToken)}&invite=${encodeURIComponent(activeInvite.inviteToken)}`
      : '';

  const makeInvite = async ({ replace = false } = {}) => {
    if (inviteState === 'busy') return;
    setInviteState('busy');
    try {
      const next = await createGroupInvite({ replace });
      setInvite({ ...next, partyId: party.id });
      setInviteState('idle');
    } catch {
      setInviteState('error');
    }
  };

  useEffect(() => {
    if (open && tab === 'current' && canInvite && !activeInvite) void makeInvite();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, tab, canInvite, party?.id]);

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
      joinCode,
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
          aria-label={t('party.dialog')}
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
                  {t('party.title', { n: table?.number || qrCredentials?.tableNumber || '' })}
                </h2>
                <p className="font-sans text-[12px] text-muted">
                  {t('party.subtitle', { cafe: cafe?.name || t('common.yourTable') })}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label={t('common.close')}
                className="w-8 h-8 rounded-full bg-background text-text flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div role="tablist" className="grid grid-cols-3 gap-1.5 bg-background p-1 rounded-lg">
              {[
                { id: 'current', label: t('party.tabCurrent') },
                { id: 'join', label: t('party.tabJoin') },
                { id: 'new', label: t('party.tabNew') },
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
                {guestError(error, t)}
              </p>
            )}

            {tab === 'current' && (
              <div className="flex flex-col gap-3">
                <div className="rounded-lg bg-background p-4 flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-sans font-semibold text-[15px] text-text">
                      {guestLabel(party?.name, t) || t('party.tabCurrent')}
                    </span>
                    <span
                      className={`px-2.5 py-0.5 rounded-full font-sans text-[11px] font-semibold ${
                        party?.isPaidLocked
                          ? 'bg-success/15 text-success'
                          : 'bg-secondary text-primary'
                      }`}
                    >
                      {party?.isPaidLocked
                        ? t('party.paid')
                        : party?.kind === 'individual'
                          ? t('party.individual')
                          : t('party.groupBill')}
                    </span>
                  </div>
                  {party?.participants?.length > 0 && (
                    <p className="font-sans text-[12px] text-muted flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {t('party.members', {
                          names: party.participants.map((p) => guestLabel(p.label, t)).join(', '),
                        })}
                      </span>
                    </p>
                  )}
                </div>

                {code && (
                  <div className="rounded-lg border border-border p-4 flex flex-col items-center gap-2 text-center">
                    <span className="font-sans text-[12px] text-muted">{t('group.code')}</span>
                    <span
                      data-testid="billing-party-join-code"
                      className="font-mono font-bold text-[22px] tracking-[0.16em] text-primary"
                    >
                      {code}
                    </span>
                    <p className="font-sans text-[12px] leading-[18px] text-muted">{t('group.codeHint')}</p>
                    <button
                      type="button"
                      onClick={() => copyText('code', code)}
                      className="w-full h-11 rounded-full bg-secondary text-primary font-sans font-semibold text-[13px] inline-flex items-center justify-center gap-1.5"
                    >
                      {copied === 'code' ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                      {copied === 'code' ? t('group.copied') : t('group.copy')}
                    </button>
                  </div>
                )}

                {canInvite && (
                  <div className="rounded-lg border border-border p-4 flex flex-col items-center gap-3 text-center">
                    <h3 className="font-sans font-semibold text-[14px] text-text">{t('group.invite')}</h3>
                    {inviteState === 'error' && (
                      <p role="alert" className="font-sans text-[12px] text-danger">{t('group.inviteError')}</p>
                    )}
                    {qrDataUrl && shareUrl ? (
                      <img
                        src={qrDataUrl}
                        alt={t('party.qrAlt', { name: guestLabel(party?.name, t) || t('party.groupBill') })}
                        className="w-[152px] h-[152px] rounded-md border border-border bg-surface p-1.5"
                      />
                    ) : (
                      inviteState === 'busy' && <div className="w-[152px] h-[152px] rounded-md skeleton" aria-hidden="true" />
                    )}
                    {activeInvite && (
                      <p className="font-sans text-[12px] leading-[18px] text-muted">
                        {t('group.inviteHint', {
                          time: new Date(activeInvite.expiresAt).toLocaleTimeString([], {
                            hour: 'numeric',
                            minute: '2-digit',
                          }),
                        })}
                      </p>
                    )}
                    <div className="w-full grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={!shareUrl}
                        onClick={() => copyText('link', shareUrl)}
                        className="h-11 rounded-full bg-primary text-surface font-sans font-semibold text-[13px] inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                      >
                        {copied === 'link' ? <Check className="w-4 h-4" /> : <Link2 className="w-4 h-4" />}
                        {copied === 'link' ? t('group.copied') : t('group.copyLink')}
                      </button>
                      <button
                        type="button"
                        disabled={inviteState === 'busy'}
                        onClick={() => makeInvite({ replace: true })}
                        className="h-11 rounded-full bg-secondary text-primary font-sans font-semibold text-[13px] inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                      >
                        <RefreshCw className="w-4 h-4" />
                        {t('group.newLink')}
                      </button>
                    </div>
                    <p className="font-sans text-[11px] text-muted">{t('group.newLinkHint')}</p>
                  </div>
                )}

                {party?.isPaidLocked && (
                  <button
                    type="button"
                    onClick={() => setTab('new')}
                    className="h-11 rounded-full bg-primary text-surface font-sans font-semibold text-[13px] inline-flex items-center justify-center gap-2"
                  >
                    <PlusCircle className="w-4 h-4" />
                    {t('party.startNewToOrder')}
                  </button>
                )}
              </div>
            )}

            {tab === 'join' && (
              <form onSubmit={handleJoinGroup} className="flex flex-col gap-3">
                <label className="flex flex-col gap-1">
                  <span className="font-sans text-[12px] text-muted">{t('group.code')}</span>
                  <input
                    type="text"
                    required
                    value={joinCode}
                    onChange={(e) => setJoinCode(cleanGroupCode(e.target.value))}
                    placeholder={t('party.codeExample')}
                    className="h-11 rounded-md bg-background border border-border px-3 font-mono text-[15px] tracking-wider uppercase text-text focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-sans text-[12px] text-muted">{t('party.yourName')}</span>
                  <input
                    type="text"
                    maxLength={40}
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder={t('party.nameExample')}
                    className="h-11 rounded-md bg-background border border-border px-3 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </label>
                <button
                  type="submit"
                  disabled={busy}
                  className="h-11 rounded-full bg-primary text-surface font-sans font-semibold text-[14px] disabled:opacity-50"
                >
                  {busy ? t('party.joining') : t('party.join')}
                </button>
              </form>
            )}

            {tab === 'new' && (
              <form onSubmit={handleCreateParty} className="flex flex-col gap-3">
                <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={t('party.type')}>
                  {[
                    { id: 'group', label: t('party.groupBill'), desc: t('party.groupDesc') },
                    { id: 'individual', label: t('party.individualBill'), desc: t('party.individualDesc') },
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
                  <span className="font-sans text-[12px] text-muted">{t('party.label')}</span>
                  <input
                    type="text"
                    maxLength={40}
                    value={partyName}
                    onChange={(e) => setPartyName(e.target.value)}
                    placeholder={partyKind === 'individual' ? t('party.nameExample') : t('party.labelExample')}
                    className="h-11 rounded-md bg-background border border-border px-3 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-sans text-[12px] text-muted">{t('party.yourName')}</span>
                  <input
                    type="text"
                    maxLength={40}
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder={t('party.nameExample')}
                    className="h-11 rounded-md bg-background border border-border px-3 font-sans text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </label>
                <button
                  type="submit"
                  disabled={busy}
                  className="h-11 rounded-full bg-primary text-surface font-sans font-semibold text-[14px] disabled:opacity-50"
                >
                  {busy ? t('party.creating') : t('party.start')}
                </button>
              </form>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
