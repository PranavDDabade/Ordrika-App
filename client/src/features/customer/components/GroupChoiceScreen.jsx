import { useState } from 'react';
import { ChevronLeft, KeyRound, Users } from 'lucide-react';
import { useCustomerSession } from '../../../context/CustomerSessionContext.jsx';
import { useT } from '../../../i18n/I18nProvider.jsx';
import { formatPaise } from '../../../utils/currency.js';
import { GROUP_CODE_LENGTH, cleanGroupCode, isGroupCode } from '../../../utils/groupCode.js';
import CustomerShell from './CustomerShell.jsx';

const BUTTON =
  'w-full min-h-14 px-6 py-3 rounded-full font-sans font-semibold text-[15px] disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-mocha focus-visible:ring-offset-2';

/**
 * Shown after a scan on a phone that was already in a group, and when an invitation no longer
 * works. While the phone's group cookie lasts it shows the earlier order and one tap continues it.
 * After that it says nothing about the group and asks for the access code.
 */
function EarlierOrder({ orders }) {
  const t = useT();
  const total = orders.reduce((sum, o) => sum + Number(o.totalPaise || 0), 0);
  return (
    <section
      aria-label={t('guest.yourOrder')}
      className="w-full max-w-[340px] rounded-lg bg-surface border border-border p-4 flex flex-col gap-3 text-left"
    >
      <ul className="flex flex-col gap-3 max-h-[240px] overflow-y-auto">
        {orders.map((o) => (
          <li key={o.orderNumber} className="flex flex-col gap-1">
            <div className="flex justify-between gap-3 font-sans font-semibold text-[13px] text-text">
              <span>{t('common.order', { n: o.orderNumber })}</span>
              <span className="tabular">{formatPaise(o.totalPaise)}</span>
            </div>
            {(o.items || []).map((item, idx) => (
              <p key={`${o.orderNumber}-${idx}`} className="font-sans text-[13px] leading-[19px] text-muted">
                {item.quantity}× {item.name}
              </p>
            ))}
          </li>
        ))}
      </ul>
      <div className="flex justify-between gap-3 border-t border-border pt-3 font-sans font-bold text-[14px] text-text">
        <span>{t('bill.total')}</span>
        <span className="tabular">{formatPaise(total)}</span>
      </div>
    </section>
  );
}

export default function GroupChoiceScreen() {
  const {
    table,
    guestCheck,
    inviteError,
    earlierGroup,
    continueEarlierGroup,
    startAsNewGuest,
    recoverGroup,
  } = useCustomerSession();
  const t = useT();
  const [step, setStep] = useState('choose');
  const [code, setCode] = useState('');
  // '' or what is being done: 'new', 'same' or 'code'
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const isInvite = guestCheck === 'invite';
  const entersCode = step === 'code';

  const canContinue = guestCheck === 'ask' && Boolean(earlierGroup);
  const orders = canContinue
    ? earlierGroup.orders.map((entry) => entry.order).filter((o) => o && o.status !== 'cancelled')
    : [];

  const run = async (name, action) => {
    if (busy) return;
    setBusy(name);
    setError('');
    const res = await action();
    // On success this screen is replaced by the page the guest wanted
    if (!res.ok) {
      if (res.needsCode) setStep('code');
      else setError(res.error || t('guest.error'));
      setBusy('');
    }
  };

  const submitCode = (event) => {
    event.preventDefault();
    if (!isGroupCode(code)) {
      setError(t('guest.codeFormat'));
      return;
    }
    run('code', () => recoverGroup(code));
  };

  const goTo = (next) => {
    setStep(next);
    setCode('');
    setError('');
  };

  const Icon = entersCode ? KeyRound : Users;
  const title = entersCode ? 'guest.codeTitle' : isInvite ? 'guest.inviteTitle' : 'guest.title';
  const body = entersCode
    ? 'guest.codeBody'
    : canContinue && orders.length === 0
      ? 'guest.noOrder'
      : 'guest.body';

  return (
    <CustomerShell>
      <main className="flex-1 flex flex-col items-center justify-center text-center gap-6 py-16">
        <div className="w-24 h-24 rounded-xl bg-primary text-surface flex items-center justify-center shadow-lift">
          <Icon className="w-11 h-11" strokeWidth={1.6} aria-hidden="true" />
        </div>
        <div className="flex flex-col gap-2 max-w-[320px]">
          <p className="font-sans font-semibold text-[13px] text-mocha-deep">
            {t('common.table', { n: table?.number || '' })}
          </p>
          <h1 className="font-display font-semibold text-[28px] leading-[34px] text-text">{t(title)}</h1>
          <p className="font-sans text-[14px] leading-[22px] text-muted">
            {!entersCode && isInvite ? inviteError || t('guest.inviteBody') : t(body)}
          </p>
        </div>

        {orders.length > 0 && !entersCode && <EarlierOrder orders={orders} />}

        {entersCode ? (
          <form onSubmit={submitCode} noValidate className="w-full max-w-[340px] flex flex-col gap-3">
            <label htmlFor="group-code" className="font-sans font-semibold text-[13px] text-text text-left">
              {t('guest.codeLabel')}
            </label>
            <input
              id="group-code"
              type="text"
              value={code}
              onChange={(event) => {
                setCode(cleanGroupCode(event.target.value));
                setError('');
              }}
              autoFocus
              autoComplete="off"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              placeholder={'•'.repeat(GROUP_CODE_LENGTH)}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? 'group-code-error' : undefined}
              className="w-full h-14 rounded-lg bg-surface border border-border px-4 text-center font-mono font-bold text-[22px] tracking-[0.2em] text-text placeholder:text-muted/50 focus:outline-none focus:ring-2 focus:ring-primary"
            />
            {error && (
              <p id="group-code-error" role="alert" className="rounded-md bg-warning px-3 py-2 font-sans text-[13px] text-danger text-left">
                {error}
              </p>
            )}
            <button type="submit" disabled={Boolean(busy)} aria-busy={busy === 'code'} className={`${BUTTON} bg-primary text-surface shadow-lift`}>
              {busy ? t('guest.checking') : t('guest.codeSubmit')}
            </button>
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => goTo('choose')}
              className={`${BUTTON} text-primary inline-flex items-center justify-center gap-1`}
            >
              <ChevronLeft className="w-4 h-4" aria-hidden="true" />
              {t('common.back')}
            </button>
          </form>
        ) : (
          <div className="w-full max-w-[340px] flex flex-col gap-3">
            {error && (
              <p role="alert" className="rounded-md bg-warning px-3 py-2 font-sans text-[13px] text-danger text-left">
                {error}
              </p>
            )}
            <button
              type="button"
              disabled={Boolean(busy)}
              aria-busy={busy === 'new'}
              onClick={() => run('new', startAsNewGuest)}
              className={`${BUTTON} bg-primary text-surface shadow-lift`}
            >
              {busy === 'new' ? t('guest.starting') : t('guest.new')}
            </button>
            <button
              type="button"
              disabled={Boolean(busy)}
              aria-busy={busy === 'same'}
              onClick={() => (canContinue ? run('same', continueEarlierGroup) : goTo('code'))}
              className={`${BUTTON} bg-surface text-primary border border-border`}
            >
              {busy === 'same' ? t('guest.opening') : isInvite ? t('guest.useCode') : t('guest.same')}
            </button>
          </div>
        )}
      </main>
    </CustomerShell>
  );
}
