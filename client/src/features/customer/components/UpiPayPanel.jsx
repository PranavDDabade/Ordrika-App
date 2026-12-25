import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Check, Copy, Hourglass, Loader2, QrCode, Smartphone } from 'lucide-react';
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
export default function UpiPayPanel({ upi, amountPaise, note, claim, onSubmit }) {
  const t = useT();
  const [reference, setReference] = useState('');
  const [showQr, setShowQr] = useState(false);
  const [qrUrl, setQrUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const link = buildUpiLink({ vpa: upi.vpa, payeeName: upi.payeeName, amountPaise, note });
  const status = claim?.status || 'none';

  useEffect(() => {
    if (!showQr) return undefined;
    let alive = true;
    generateQrDataUrl(link, { width: 320, colorDark: '#111111' })
      .then((url) => alive && setQrUrl(url))
      .catch(() => alive && setQrUrl(''));
    return () => {
      alive = false;
    };
  }, [showQr, link]);

  const copyVpa = async () => {
    try {
      await navigator.clipboard.writeText(upi.vpa);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard not available: the ID is shown on screen anyway */
    }
  };

  const submit = async (event) => {
    event.preventDefault();
    const clean = reference.replace(/[\s-]+/g, '');
    if (!REFERENCE_PATTERN.test(clean)) {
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
        <p role="status" className="font-sans font-semibold text-[14px] text-text">{t('upi.confirmed')}</p>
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
        <p role="status" className="font-sans text-[14px] leading-[20px] text-text">
          {t('upi.waiting', { ref: claim.reference })}
        </p>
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
          onClick={copyVpa}
          className="shrink-0 h-9 px-3 rounded-full border border-border font-sans text-[12px] font-semibold text-primary inline-flex items-center gap-1.5 hover:bg-secondary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
          {copied ? t('upi.copied') : t('upi.copy')}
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

      <div className="flex flex-col items-center gap-2">
        <button
          type="button"
          onClick={() => setShowQr((v) => !v)}
          aria-expanded={showQr}
          className="inline-flex items-center gap-1.5 font-sans text-[12px] font-semibold text-primary underline underline-offset-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded"
        >
          <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
          {showQr ? t('upi.hideQr') : t('upi.showQr')}
        </button>
        {showQr && (
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            className="flex flex-col items-center gap-1"
          >
            {qrUrl ? (
              <img src={qrUrl} alt={t('upi.scan')} className="w-44 h-44 rounded-md bg-white p-2" />
            ) : (
              <Loader2 className="w-6 h-6 animate-spin text-muted" />
            )}
            <p className="font-sans text-[11px] text-muted text-center">{t('upi.scan')}</p>
          </motion.div>
        )}
      </div>

      <form onSubmit={submit} className="flex flex-col gap-2 border-t border-border pt-4" noValidate>
        <p className="font-sans text-[13px] leading-[19px] text-text">{t('upi.step2')}</p>
        <label className="w-full bg-background rounded-lg px-4 py-2.5 flex flex-col gap-0.5 focus-within:ring-2 focus-within:ring-primary">
          <span className="font-sans text-[11px] font-semibold text-muted">{t('upi.refLabel')}</span>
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
