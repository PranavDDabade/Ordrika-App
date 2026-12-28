import { guestError } from '../../../i18n/guestText.js';
import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { BadgeCheck, Gift, RefreshCw, TicketPercent, X } from 'lucide-react';
import * as customerService from '../../../services/customerService.js';
import { formatPaise } from '../../../utils/currency.js';
import { useT } from '../../../i18n/I18nProvider.jsx';

const boxClass = 'w-full bg-surface rounded-lg p-4 flex flex-col gap-3 shadow-card';
const inputClass =
  'flex-1 min-w-0 h-11 bg-background rounded-md px-3 font-sans text-[15px] text-text placeholder:text-muted/70 focus:outline-none focus:ring-2 focus:ring-primary';
const smallBtn =
  'h-11 px-4 rounded-md bg-primary text-surface font-sans font-semibold text-[13px] inline-flex items-center gap-1.5 disabled:opacity-50';

/** Indian mobile numbers: 10 digits, optionally with +91 / 0 in front. */
export function isValidMobile(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  return /^(?:91|0)?[6-9]\d{9}$/.test(digits) || /^\d{11,15}$/.test(digits);
}

/** Coupon entry with a live preview of the saving (the server re-checks on order). */
export function CouponBox({ cafeSlug, subtotalPaise, applied, onApply, onRemove, disabled, offers = [] }) {
  const t = useT();
  const [code, setCode] = useState('');
  const [status, setStatus] = useState('idle');
  const [error, setError] = useState('');

  const apply = async (rawCode) => {
    const value = String(rawCode || code).trim();
    if (!value || status === 'checking') return;
    setStatus('checking');
    setError('');
    try {
      const res = await customerService.validateCoupon({ cafeSlug, code: value, subtotalPaise });
      onApply(res);
      setCode('');
    } catch (err) {
      setError(guestError(err, t, t('error.couponInvalid')));
    } finally {
      setStatus('idle');
    }
  };

  return (
    <section className={boxClass} aria-label={t('coupon.title')}>
      <div className="flex items-center gap-2">
        <TicketPercent className="w-[18px] h-[18px] text-mocha-deep" />
        <h2 className="font-display font-semibold text-[17px] text-text">{t('coupon.title')}</h2>
      </div>
      <AnimatePresence mode="wait" initial={false}>
        {applied ? (
          <motion.div
            key="applied"
            initial={{ opacity: 0, scale: 0.97 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }}
            className="rounded-md bg-secondary px-3 py-2.5 flex items-center gap-2"
          >
            <BadgeCheck className="w-5 h-5 text-success shrink-0" />
            <span className="flex-1 font-sans text-[13px] leading-[18px] text-primary">
              {t('coupon.applied', { code: applied.code, amount: formatPaise(applied.discountPaise) })}
            </span>
            <button
              type="button"
              onClick={onRemove}
              disabled={disabled}
              aria-label={t('common.remove')}
              className="p-1.5 rounded-full text-muted hover:bg-surface hover:text-text"
            >
              <X className="w-4 h-4" />
            </button>
          </motion.div>
        ) : (
          <motion.div key="entry" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex flex-col gap-2">
            <div className="flex gap-2">
              <input
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    apply();
                  }
                }}
                placeholder={t('coupon.placeholder')}
                aria-label={t('coupon.placeholder')}
                maxLength={24}
                autoCapitalize="characters"
                disabled={disabled}
                className={`${inputClass} uppercase tracking-[0.06em]`}
              />
              <button type="button" onClick={() => apply()} disabled={disabled || !code.trim() || status === 'checking'} className={smallBtn}>
                {status === 'checking' && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                {t('common.apply')}
              </button>
            </div>
            {offers.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {offers.map((o) => (
                  <button
                    key={o.code}
                    type="button"
                    disabled={disabled}
                    onClick={() => apply(o.code)}
                    className="px-2.5 py-1 rounded-full border border-dashed border-mocha/60 font-sans text-[12px] font-semibold text-mocha-deep hover:bg-secondary"
                  >
                    {o.code} · {o.label}
                  </button>
                ))}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
      {error && (
        <p role="alert" className="font-sans text-[12px] text-danger">
          {error}
        </p>
      )}
    </section>
  );
}

/**
 * Loyalty: shows what this order will earn, and lets a returning guest prove their number
 * with a one-time code before spending points (1 point = ₹1).
 */
export function LoyaltyBox({ cafeSlug, loyalty, phone, onPhoneChange, payablePaise, earnPoints, redemption, onRedeem, onClearRedeem, messaging, disabled }) {
  const t = useT();
  const [step, setStep] = useState('idle'); // idle | phone | code | verified
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [devCode, setDevCode] = useState('');
  const [verified, setVerified] = useState(null);

  const channel = messaging?.whatsapp ? 'whatsapp' : 'sms';

  const sendCode = async () => {
    if (!isValidMobile(phone)) {
      setError(t('checkout.errPhone'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await customerService.requestLoyaltyCode({ cafeSlug, phone, channel });
      setDevCode(res?.devCode || '');
      setStep('code');
    } catch (err) {
      setError(err?.message || 'Could not send a code right now.');
    } finally {
      setBusy(false);
    }
  };

  const verify = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await customerService.verifyLoyaltyCode({ cafeSlug, phone, code, payablePaise });
      setVerified(res);
      setStep('verified');
      setCode('');
    } catch (err) {
      setError(err?.message || 'That code is not right.');
    } finally {
      setBusy(false);
    }
  };

  const maxPoints = verified
    ? Math.min(verified.pointsBalance, Math.floor((payablePaise * (loyalty.maxRedeemPercent || 0)) / 100 / 100))
    : 0;
  const canUse = verified && maxPoints >= (loyalty.minRedeemPoints || 1);

  return (
    <section className={boxClass} aria-label={t('loyalty.title')}>
      <div className="flex items-center gap-2">
        <Gift className="w-[18px] h-[18px] text-mocha-deep" />
        <h2 className="font-display font-semibold text-[17px] text-text">{t('loyalty.title')}</h2>
      </div>
      <p className="font-sans text-[13px] leading-[19px] text-muted">
        {isValidMobile(phone) ? t('loyalty.willEarn', { n: earnPoints }) : t('loyalty.earnHint', { n: earnPoints })}
      </p>

      {redemption ? (
        <div className="rounded-md bg-secondary px-3 py-2.5 flex items-center gap-2">
          <BadgeCheck className="w-5 h-5 text-success shrink-0" />
          <span className="flex-1 font-sans text-[13px] text-primary">
            {t('loyalty.using', { n: redemption.points, amount: formatPaise(redemption.points * 100) })}
          </span>
          <button type="button" onClick={onClearRedeem} disabled={disabled} aria-label={t('common.remove')} className="p-1.5 rounded-full text-muted hover:bg-surface">
            <X className="w-4 h-4" />
          </button>
        </div>
      ) : step === 'idle' ? (
        <button
          type="button"
          onClick={() => setStep('phone')}
          disabled={disabled}
          className="self-start font-sans font-semibold text-[13px] text-primary underline underline-offset-2"
        >
          {t('loyalty.haveAccount')}
        </button>
      ) : step === 'phone' ? (
        <div className="flex gap-2">
          <input
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            value={phone}
            onChange={(e) => onPhoneChange(e.target.value)}
            placeholder="98765 43210"
            aria-label={t('checkout.mobile')}
            className={inputClass}
          />
          <button type="button" onClick={sendCode} disabled={busy || disabled} className={smallBtn}>
            {busy && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
            {t('loyalty.sendCode')}
          </button>
        </div>
      ) : step === 'code' ? (
        <div className="flex flex-col gap-2">
          <p className="font-sans text-[12px] text-muted">{t('loyalty.codeSent')}</p>
          {devCode && <p className="font-sans text-[12px] font-semibold text-mocha-deep">{t('loyalty.devCode', { code: devCode })}</p>}
          <div className="flex gap-2">
            <input
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              placeholder={t('loyalty.enterCode')}
              aria-label={t('loyalty.enterCode')}
              className={`${inputClass} tracking-[0.3em] tabular`}
            />
            <button type="button" onClick={verify} disabled={busy || code.length !== 6 || disabled} className={smallBtn}>
              {busy && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
              {t('loyalty.verify')}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <p className="font-sans text-[13px] font-semibold text-text">{t('loyalty.balance', { n: verified.pointsBalance })}</p>
          {canUse ? (
            <button
              type="button"
              disabled={disabled}
              onClick={() => onRedeem({ points: maxPoints, token: verified.loyaltyToken })}
              className="self-start h-10 px-4 rounded-full bg-primary text-surface font-sans font-semibold text-[13px]"
            >
              {t('loyalty.use', { n: maxPoints })} · −{formatPaise(maxPoints * 100)}
            </button>
          ) : (
            <p className="font-sans text-[12px] text-muted">
              {verified.pointsBalance >= (loyalty.minRedeemPoints || 1)
                ? t('loyalty.billTooSmall', { pct: loyalty.maxRedeemPercent, n: loyalty.minRedeemPoints })
                : t('loyalty.notEnough', { n: loyalty.minRedeemPoints })}
            </p>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="font-sans text-[12px] text-danger">
          {error}
        </p>
      )}
    </section>
  );
}
