import { useEffect, useState } from 'react';
import { formatPaise } from '../../../utils/currency.js';
import BottomSheet from '../../../features/customer/components/BottomSheet.jsx';
import QuantityStepper from '../../../features/customer/components/QuantityStepper.jsx';

/** Add-ons, a note for the kitchen and the quantity of one dish. Open while `item` is set. */
export default function OrderDishSheet({ item, quantityInCart, onClose, onAdd }) {
  const [addOnIds, setAddOnIds] = useState([]);
  const [note, setNote] = useState('');
  const [quantity, setQuantity] = useState(1);

  useEffect(() => {
    setAddOnIds([]);
    setNote('');
    setQuantity(1);
  }, [item?.id]);

  const addOns = item?.addOns || [];
  const left = Number.isInteger(item?.lowStock) ? Math.max(0, item.lowStock - quantityInCart) : 50;
  const unitPaise =
    (item?.pricePaise || 0) +
    addOns.filter((a) => addOnIds.includes(a.id)).reduce((sum, a) => sum + a.pricePaise, 0);
  const isSoldOut = Boolean(item) && (item.availability !== 'Available' || left === 0);

  return (
    <BottomSheet
      open={Boolean(item)}
      onClose={onClose}
      title={item?.name || ''}
      subtitle={item ? formatPaise(item.pricePaise) : ''}
      labelId="order-dish-title"
    >
      <div className="flex flex-col gap-4 pb-4">
        {addOns.length > 0 && (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 font-sans font-semibold text-[13px] text-text">Add-ons</legend>
            {addOns.map((addOn) => (
              <label
                key={addOn.id}
                className="flex items-center gap-3 rounded-md bg-background px-3 py-3 font-sans text-[14px] text-text cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={addOnIds.includes(addOn.id)}
                  onChange={(e) =>
                    setAddOnIds((ids) =>
                      e.target.checked ? [...ids, addOn.id] : ids.filter((id) => id !== addOn.id)
                    )
                  }
                  className="w-5 h-5 accent-primary shrink-0"
                />
                <span className="flex-1">{addOn.label}</span>
                <span className="text-muted tabular">+{formatPaise(addOn.pricePaise)}</span>
              </label>
            ))}
          </fieldset>
        )}

        <label className="flex flex-col gap-1.5">
          <span className="font-sans font-semibold text-[13px] text-text">Note for this dish</span>
          <input
            type="text"
            maxLength={250}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Less spicy, no onion…"
            className="w-full rounded-md bg-background px-3 py-3 font-sans text-[14px] text-text placeholder:text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          />
        </label>

        <div className="flex items-center gap-3">
          <QuantityStepper
            tone="soft"
            min={1}
            max={Math.max(1, Math.min(50, left))}
            value={quantity}
            label={item?.name}
            onIncrement={() => setQuantity((q) => q + 1)}
            onDecrement={() => setQuantity((q) => q - 1)}
          />
          <button
            type="button"
            disabled={isSoldOut}
            onClick={() => {
              onAdd(item, { quantity, selectedAddOns: addOnIds, specialInstructions: note });
              onClose();
            }}
            className="flex-1 h-12 rounded-full bg-primary text-surface font-sans font-semibold text-[14px] disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
          >
            {isSoldOut ? 'None left' : `Add ${formatPaise(unitPaise * quantity)}`}
          </button>
        </div>
      </div>
    </BottomSheet>
  );
}
