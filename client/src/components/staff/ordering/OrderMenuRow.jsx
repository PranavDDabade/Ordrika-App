import { Plus } from 'lucide-react';
import { formatPaise } from '../../../utils/currency.js';
import DietMark from '../../../features/customer/components/DietMark.jsx';
import QuantityStepper from '../../../features/customer/components/QuantityStepper.jsx';

/**
 * One dish on a staff order screen. "Add" puts a plain dish straight in the order; a dish
 * with add-ons, or a tap on its name, opens the choices.
 */
export default function OrderMenuRow({ item, plainQuantity, totalQuantity, onAdd, onRemove, onOpen }) {
  const isSoldOut = item.availability !== 'Available';
  const noneLeft = item.lowStock !== null && totalQuantity >= item.lowStock;
  const hasChoices = item.addOns.length > 0;

  return (
    <li
      className={`w-full bg-surface rounded-lg px-3.5 py-3 flex items-center gap-3 ${isSoldOut ? 'opacity-60' : ''}`}
    >
      <button
        type="button"
        disabled={isSoldOut}
        onClick={() => onOpen(item)}
        aria-label={`Choose options for ${item.name}`}
        className="flex-1 min-w-0 text-left flex flex-col gap-0.5 rounded-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        <span className="flex items-start gap-1.5">
          <DietMark type={item.dietType} className="mt-[4px]" />
          <span className="font-sans font-semibold text-[15px] leading-[21px] text-text">{item.name}</span>
        </span>
        <span className="font-sans text-[13px] leading-[18px] text-muted tabular">
          {formatPaise(item.pricePaise)}
          {hasChoices && !isSoldOut && ' · add-ons'}
          {item.lowStock !== null && !isSoldOut && (
            <span className="font-semibold text-danger"> · {item.lowStock} left</span>
          )}
        </span>
      </button>

      {isSoldOut ? (
        <span className="shrink-0 font-sans font-semibold text-[12px] text-danger">Sold out</span>
      ) : plainQuantity > 0 && !hasChoices ? (
        <QuantityStepper
          value={plainQuantity}
          max={noneLeft ? plainQuantity : 50}
          label={item.name}
          onIncrement={() => onAdd(item)}
          onDecrement={() => onRemove(item.id)}
        />
      ) : (
        <button
          type="button"
          disabled={noneLeft}
          onClick={() => (hasChoices ? onOpen(item) : onAdd(item))}
          aria-label={`Add ${item.name}`}
          className="shrink-0 h-10 pl-3 pr-4 rounded-full bg-secondary text-primary font-sans font-semibold text-[13px] inline-flex items-center gap-1 disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <Plus className="w-4 h-4" strokeWidth={2.5} aria-hidden="true" />
          {totalQuantity > 0 ? `Add · ${totalQuantity}` : 'Add'}
        </button>
      )}
    </li>
  );
}
