import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useOrderActions } from '../hooks/useOrderActions.js';
import { useT } from '../../../i18n/I18nProvider.jsx';
import { useCustomerSession } from '../../../context/CustomerSessionContext.jsx';
import { paymentMethodsSetting } from '../utils/paymentOptions.js';

const BUTTON =
  'w-full h-12 bg-surface border border-border rounded-full px-5 font-sans font-semibold text-[14px] leading-[20px] text-center transition-colors hover:bg-secondary disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-mocha';

/** Cancel, edit, switch to counter and payment check. Shown only while they are possible. */
export default function OrderActions({ orderSession, onChanged }) {
  const navigate = useNavigate();
  const t = useT();
  const { cafe } = useCustomerSession();
  const counterAllowed = paymentMethodsSetting(cafe) !== 'online';
  const [confirming, setConfirming] = useState('');
  const [notice, setNotice] = useState('');
  const { busyAction, actionError, cancelOrder, editOrder, switchToCounter, refreshPayment } =
    useOrderActions(orderSession);

  const order = orderSession?.order;
  if (!order || order.status !== 'new') return null;
  if (order.source === 'staff') {
    return (
      <p className="w-full rounded-md bg-surface p-3 font-sans text-[13px] leading-[19px] text-muted">
        {t('actions.staffOrder')}
      </p>
    );
  }
  const isPaid = order.paymentStatus === 'Paid';
  const isUnpaidOnline = order.paymentMethod === 'razorpay' && !isPaid;
  const busy = Boolean(busyAction);

  const handleRefresh = async () => {
    setNotice('');
    const result = await refreshPayment();
    if (!result) return;
    if (result.paymentState === 'paid') onChanged?.(result.order);
    else if (result.paymentState === 'processing') {
      setNotice(t('actions.stillConfirming'));
    } else if (result.paymentState === 'unknown') {
      setNotice(t('actions.gatewayDown'));
    } else setNotice(t('actions.noPayment'));
  };

  const handleCounter = async () => {
    setNotice('');
    const result = await switchToCounter();
    if (result) onChanged?.(result.order);
  };

  const handleConfirm = async () => {
    if (confirming === 'edit') {
      if (await editOrder()) navigate('/customer/cart');
    } else {
      const result = await cancelOrder();
      if (result) onChanged?.(result.order);
    }
    setConfirming('');
  };

  return (
    <section aria-label={t('actions.aria')} className="w-full flex flex-col gap-2">
      {(actionError || notice) && (
        <p
          role={actionError ? 'alert' : 'status'}
          className="w-full rounded-md bg-warning p-3 font-sans text-[13px] leading-[19px] text-text"
        >
          {actionError || notice}
        </p>
      )}

      {confirming ? (
        <div className="w-full bg-surface rounded-lg p-4 flex flex-col gap-3">
          <p className="font-sans text-[14px] leading-[20px] text-text">
            {confirming === 'edit'
              ? t('actions.editConfirm')
              : t('actions.cancelConfirm', { n: order.orderNumber })}
            {isPaid &&
              ` ${t(order.paymentMethod === 'pay_at_counter' ? 'refund.counterPending' : 'actions.refundNote')}`}
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirming('')}
              className={BUTTON}
            >
              {t('actions.keep')}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleConfirm}
              className={`${BUTTON} text-danger`}
            >
              {busy ? t('actions.wait') : confirming === 'edit' ? t('actions.edit') : t('actions.yesCancel')}
            </button>
          </div>
        </div>
      ) : (
        <>
          {isUnpaidOnline && (
            <>
              <button type="button" disabled={busy} onClick={handleRefresh} className={BUTTON}>
                {busyAction === 'refresh' ? t('actions.checking') : t('actions.alreadyPaid')}
              </button>
              {counterAllowed && (
                <button type="button" disabled={busy} onClick={handleCounter} className={BUTTON}>
                  {busyAction === 'counter' ? t('actions.switching') : t('actions.payCounterInstead')}
                </button>
              )}
            </>
          )}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirming('edit')}
              className={BUTTON}
            >
              {t('actions.edit')}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirming('cancel')}
              className={`${BUTTON} text-danger`}
            >
              {t('actions.cancel')}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
