import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Check, Copy, Download, Hourglass, Loader2, QrCode, ReceiptText, Smartphone, Store } from 'lucide-react';
import BottomSheet from './BottomSheet.jsx';
import { resolveServerAssetUrl } from '../../../services/apiClient.js';
import { useT } from '../../../i18n/I18nProvider.jsx';
import { formatPaise } from '../../../utils/currency.js';
import { generateQrDataUrl } from '../../../utils/qrGenerator.js';
import { buildUpiLink } from '../utils/paymentOptions.js';

const REFERENCE_PATTERN = /^\d{12}$/;

/**
 * Pay the cafe's own UPI ID, then hand over the 12-digit UPI reference so staff can find the
 * payment. Nothing confirms UPI payments automatically, so the panel shows the staff's answer:
 * waiting, received or not found.
 *
 * claim: { status: 'none' | 'claimed' | 'confirmed' | 'rejected', reference, rejectReason }
 */
export default function UpiPayPanel(props) {
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [sentAt, setSentAt] = useState(null);
  const submit = async (reference) => {
    await props.onSubmit(reference);
    setSentAt(new Date());
    setReceiptOpen(true);
  };
  return (
    <>
      <PanelContent {...props} onSubmit={submit} onShowReceipt={() => setReceiptOpen(true)} />
      <PaymentReceiptSheet
        open={receiptOpen}
        onClose={() => setReceiptOpen(false)}
        upi={props.upi}
        amountPaise={props.amountPaise}
        note={props.note}
        claim={props.claim}
        sentAt={sentAt}
      />
    </>
  );
}

/**
 * Shown after "I've paid": the guest shows it, with the payment in their UPI app, at the counter
 * when leaving, so staff can match the payment even before they tick it off.
 */
function PaymentReceiptSheet({ open, onClose, upi, amountPaise, note, claim, sentAt }) {
  const t = useT();
  const received = claim?.status === 'confirmed';
  const when = sentAt || (claim?.claimedAt ? new Date(claim.claimedAt) : null);
  const rows = [
    [t('upi.detailAmount'), <span key="a" className="font-display font-semibold text-[20px] tabular">{formatPaise(amountPaise)}</span>],
    [t('upi.detailTo'), <span key="t">{upi.payeeName || upi.vpa}<br /><span className="font-mono text-[12px] text-muted">{upi.vpa}</span></span>],
    [t('upi.detailFor'), note],
    [t('upi.detailRef'), claim?.reference ? <span key="r" className="font-mono tracking-wide">{claim.reference}</span> : <span key="r" className="text-muted">{t('upi.notAdded')}</span>],
    ...(when ? [[t('upi.detailTime'), when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })]] : []),
  ];
  return (
    <BottomSheet open={open} onClose={onClose} labelId="upi-receipt-title" title={t('upi.sheetTitle')}>
      <div className="flex flex-col gap-4 pb-5">
        <div className="flex items-start gap-3 rounded-lg bg-warning p-3.5">
          <Store className="w-5 h-5 shrink-0 text-text mt-0.5" aria-hidden="true" />
          <p className="font-sans font-semibold text-[14px] leading-[20px] text-text">{t('upi.counterNote')}</p>
        </div>
        <dl className="rounded-lg border border-border divide-y divide-border">
          {rows.map(([label, value]) => (
            <div key={label} className="flex items-start justify-between gap-4 px-4 py-2.5">
              <dt className="font-sans text-[12px] text-muted pt-0.5">{label}</dt>
              <dd className="font-sans text-[14px] text-text text-right min-w-0 break-words">{value}</dd>
            </div>
          ))}
          <div className="flex items-center justify-between gap-4 px-4 py-2.5">
            <dt className="font-sans text-[12px] text-muted">{t('upi.detailStatus')}</dt>
            <dd
              className={`px-2.5 py-0.5 rounded-full font-sans font-semibold text-[12px] ${
                received ? 'bg-success/15 text-success' : 'bg-secondary text-primary'
              }`}
            >
              {received ? t('upi.statusReceived') : t('upi.statusWaiting')}
            </dd>
          </div>
        </dl>
        <motion.button
          type="button"
          whileTap={{ scale: 0.98 }}
          onClick={onClose}
          className="w-full h-12 rounded-full bg-primary text-surface font-sans font-semibold text-[14px] focus:outline-none focus-visible:ring-2 focus-visible:ring-mocha focus-visible:ring-offset-2"
        >
          {t('upi.gotIt')}
        </motion.button>
      </div>
    </BottomSheet>
  );
}

const SHOW_RECEIPT_BUTTON =
  'mt-2 h-9 px-4 rounded-full bg-surface border border-border font-sans font-semibold text-[12px] text-primary inline-flex items-center gap-1.5 hover:bg-background focus:outline-none focus-visible:ring-2 focus-visible:ring-primary';

function PanelContent({ upi, amountPaise, note, claim, onSubmit, onShowReceipt }) {
  const t = useT();
  const [reference, setReference] = useState('');
  const [showQr, setShowQr] = useState(false);
  const [qrUrl, setQrUrl] = useState('');
  const [copied, setCopied] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const link = buildUpiLink({ vpa: upi.vpa, payeeName: upi.payeeName, amountPaise, note });
  // UPI apps often refuse a QR or link with a filled-in amount to a personal UPI ID ("limit
  // exceeded"), so the QR leaves the amount out and the guest types it: that always goes through.
  const plainLink = buildUpiLink({ vpa: upi.vpa, payeeName: upi.payeeName, note });
  const cafeQrUrl = upi.qrUrl ? resolveServerAssetUrl(upi.qrUrl) : '';
  const status = claim?.status || 'none';
  const amountText = formatPaise(amountPaise);

  useEffect(() => {
    if (!showQr || cafeQrUrl) return undefined;
    let alive = true;
    generateQrDataUrl(plainLink, { width: 320, colorDark: '#111111' })
      .then((url) => alive && setQrUrl(url))
      .catch(() => alive && setQrUrl(''));
    return () => {
      alive = false;
    };
  }, [showQr, plainLink, cafeQrUrl]);

  const copy = async (what, text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      window.setTimeout(() => setCopied(''), 1500);
    } catch {
      /* clipboard not available: the ID and amount are shown on screen anyway */
    }
  };
  const qrSrc = cafeQrUrl || qrUrl;

  const submit = async (event) => {
    event.preventDefault();
    const clean = reference.replace(/[\s-]+/g, '');
    // The reference is optional; when typed it must be complete
    if (clean && !REFERENCE_PATTERN.test(clean)) {
      setError(t('upi.badRef'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      await onSubmit(clean);
      setReference('');
    } catch (err) {
      setError(err?.message || t('upi.badRef'));
    } finally {
      setBusy(false);
    }
  };

  if (status === 'confirmed') {
    return (
      <section aria-label={t('upi.title')} className="w-full rounded-lg bg-success/15 p-4 flex items-center gap-3">
        <span className="w-9 h-9 shrink-0 rounded-full bg-success text-surface flex items-center justify-center">
          <Check className="w-4 h-4" aria-hidden="true" />
        </span>
        <div className="flex flex-col items-start">
          <p role="status" className="font-sans font-semibold text-[14px] text-text">{t('upi.confirmed')}</p>
          <button type="button" onClick={onShowReceipt} className={SHOW_RECEIPT_BUTTON}>
            <ReceiptText className="w-3.5 h-3.5" aria-hidden="true" /> {t('upi.showDetails')}
          </button>
        </div>
      </section>
    );
  }

  if (status === 'claimed') {
    return (
      <section aria-label={t('upi.title')} className="w-full rounded-lg bg-secondary p-4 flex items-start gap-3">
        <motion.span
          animate={{ rotate: [0, 180, 180, 360] }}
          transition={{ duration: 2.4, repeat: Infinity, ease: 'easeInOut' }}
          className="w-9 h-9 shrink-0 rounded-full bg-primary text-surface flex items-center justify-center"
        >
          <Hourglass className="w-4 h-4" aria-hidden="true" />
        </motion.span>
        <div className="flex flex-col items-start gap-1">
          <p role="status" className="font-sans text-[14px] leading-[20px] text-text">
            {claim.reference ? t('upi.waiting', { ref: claim.reference }) : t('upi.waitingNoRef')}
          </p>
          <p className="font-sans font-semibold text-[13px] leading-[19px] text-text">{t('upi.leaveNote')}</p>
          <button type="button" onClick={onShowReceipt} className={SHOW_RECEIPT_BUTTON}>
            <ReceiptText className="w-3.5 h-3.5" aria-hidden="true" /> {t('upi.showDetails')}
          </button>
        </div>
      </section>
    );
  }

  return (
    <section aria-label={t('upi.title')} className="w-full bg-surface rounded-lg shadow-card p-4 flex flex-col gap-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-0.5 min-w-0">
          <h2 className="font-sans font-semibold text-[15px] text-text">{t('upi.title')}</h2>
          <p className="font-sans text-[12px] text-muted">{t('upi.payTo', { name: upi.payeeName || upi.vpa })}</p>
          <p className="font-mono text-[13px] text-text break-all">{upi.vpa}</p>
        </div>
        <button
          type="button"
          onClick={() => copy('vpa', upi.vpa)}
          className="shrink-0 h-9 px-3 rounded-full border border-border font-sans text-[12px] font-semibold text-primary inline-flex items-center gap-1.5 hover:bg-secondary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          {copied === 'vpa' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
          {copied === 'vpa' ? t('upi.copied') : t('upi.copy')}
        </button>
      </div>

      {status === 'rejected' && (
        <p role="alert" className="rounded-md bg-warning p-3 font-sans text-[13px] leading-[19px] text-text">
          {t('upi.rejected', { reason: claim.rejectReason || '' })}
        </p>
      )}

      <motion.a
        href={link}
        whileTap={{ scale: 0.98 }}
        className="w-full h-12 rounded-full bg-primary text-surface px-5 inline-flex items-center justify-center gap-2 font-sans font-semibold text-[14px] focus:outline-none focus-visible:ring-2 focus-visible:ring-mocha focus-visible:ring-offset-2"
      >
        <Smartphone className="w-4 h-4" aria-hidden="true" />
        {t('upi.open', { amount: formatPaise(amountPaise) })}
      </motion.a>

      <div className="flex flex-col gap-2.5 rounded-md bg-background p-3">
        <p className="font-sans text-[12px] leading-[17px] text-text">{t('upi.otherWay')}</p>
        <div className="grid grid-cols-3 gap-1.5">
          {[
            {
              key: 'qr',
              Icon: QrCode,
              label: t('upi.scanCafeQr'),
              onClick: () => setShowQr((v) => !v),
              active: showQr,
            },
            {
              key: 'vpa',
              Icon: copied === 'vpa' ? Check : Copy,
              label: copied === 'vpa' ? t('upi.copied') : t('upi.copy'),
              onClick: () => copy('vpa', upi.vpa),
            },
            {
              key: 'amount',
              Icon: copied === 'amount' ? Check : Copy,
              label: copied === 'amount' ? t('upi.copied') : t('upi.copyAmount', { amount: amountText }),
              onClick: () => copy('amount', (Math.max(0, amountPaise) / 100).toFixed(2)),
            },
          ].map(({ key, Icon, label, onClick, active }) => (
            <button
              key={key}
              type="button"
              onClick={onClick}
              aria-expanded={key === 'qr' ? Boolean(active) : undefined}
              className={`min-h-[52px] rounded-md px-2 py-1.5 flex flex-col items-center justify-center gap-1 font-sans text-[11px] font-semibold leading-[14px] text-center transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                active ? 'bg-primary text-surface' : 'bg-surface text-primary hover:bg-secondary'
              }`}
            >
              <Icon className="w-4 h-4" aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>
        {showQr && (
          <motion.div
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2 }}
            className="flex flex-col items-center gap-1.5 pt-1"
          >
            {qrSrc ? (
              <img src={qrSrc} alt={t('upi.scan')} className="w-48 h-48 rounded-md bg-white p-2 object-contain" />
            ) : (
              <Loader2 className="w-6 h-6 animate-spin text-muted" />
            )}
            <p className="font-sans text-[12px] font-semibold text-text text-center">
              {t('upi.typeAmount', { amount: amountText })}
            </p>
            {qrSrc && (
              <a
                href={qrSrc}
                download="upi-qr.png"
                className="inline-flex items-center gap-1 font-sans text-[11px] font-semibold text-primary underline underline-offset-2"
              >
                <Download className="w-3 h-3" aria-hidden="true" />
                {t('upi.saveQr')}
              </a>
            )}
          </motion.div>
        )}
        <p className="font-sans text-[11px] leading-[16px] text-muted">{t('upi.manualSteps', { amount: amountText })}</p>
      </div>

      <form onSubmit={submit} className="flex flex-col gap-2 border-t border-border pt-4" noValidate>
        <p className="font-sans text-[13px] leading-[19px] text-text">{t('upi.step2')}</p>
        <label className="w-full bg-background rounded-lg px-4 py-2.5 flex flex-col gap-0.5 focus-within:ring-2 focus-within:ring-primary">
          <span className="font-sans text-[11px] font-semibold text-muted">
            {t('upi.refLabel')} · {t('common.optional')}
          </span>
          <input
            type="text"
            inputMode="numeric"
            autoComplete="off"
            maxLength={16}
            value={reference}
            onChange={(e) => {
              setReference(e.target.value.replace(/[^\d\s-]/g, ''));
              setError('');
            }}
            placeholder="0000 0000 0000"
            className="bg-transparent font-mono text-[16px] tracking-wider text-text placeholder:text-muted/60 focus:outline-none"
          />
        </label>
        <p className="font-sans text-[11px] leading-[16px] text-muted">{t('upi.refHint')}</p>
        {error && (
          <p role="alert" className="font-sans text-[12px] text-danger">{error}</p>
        )}
        <motion.button
          type="submit"
          disabled={busy}
          whileTap={{ scale: busy ? 1 : 0.98 }}
          className="w-full h-12 rounded-full border border-primary text-primary bg-surface px-5 inline-flex items-center justify-center gap-2 font-sans font-semibold text-[14px] disabled:opacity-60 hover:bg-secondary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
          {busy ? t('common.sending') : t('upi.submit')}
        </motion.button>
      </form>
    </section>
  );
}
