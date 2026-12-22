import { useCustomerSession } from '../../../context/CustomerSessionContext.jsx';
import CallWaiterButton from './CallWaiterButton.jsx';

export default function CafeHeader({ cafeName, tableLabel }) {
  const { cafe, table } = useCustomerSession();

  const resolvedCafe = (cafeName || cafe?.name || 'CafeFlow').toUpperCase();
  const resolvedTable = (
    tableLabel || (table?.number ? `TABLE ${table.number}` : 'TABLE')
  ).toUpperCase();

  return (
    <div className="w-full px-6 py-6 flex flex-col items-start gap-2 shrink-0">
      <p className="font-sans font-normal text-[12px] leading-[18px] text-primary whitespace-pre">
        {`${resolvedCafe}  /  ${resolvedTable}`}
      </p>
      <div className="w-full flex items-start justify-between gap-3">
        <h1 className="font-heading font-bold text-[28px] leading-[36px] text-text">
          What sounds good?
        </h1>
      </div>
      <CallWaiterButton compact />
    </div>
  );
}
