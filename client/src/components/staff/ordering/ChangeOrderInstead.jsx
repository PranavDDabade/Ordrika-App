import { useState } from 'react';
import { SECONDARY_BUTTON } from './orderButtons.js';

/**
 * The way out when nobody knows whether an order arrived: change it anyway, after `warning` has
 * been read, because the changed order is a new one.
 */
export default function ChangeOrderInstead({ warning, onConfirm }) {
  const [isAsking, setIsAsking] = useState(false);
  if (!isAsking) {
    return (
      <button
        type="button"
        onClick={() => setIsAsking(true)}
        className="self-center font-sans text-[13px] text-muted underline"
      >
        Change the order instead
      </button>
    );
  }
  return (
    <div className="w-full bg-surface rounded-lg p-4 flex flex-col gap-3 font-sans text-[13px] leading-[19px] text-text">
      <p>{warning}</p>
      <button type="button" onClick={onConfirm} className={SECONDARY_BUTTON}>
        I checked, change the order
      </button>
    </div>
  );
}
