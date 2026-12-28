import { AlertTriangle } from 'lucide-react';

/** Order note for staff. Allergies get a solid red block so they cannot be missed. */
export default function OrderNote({ tag, text }) {
  if (tag === 'ALLERGY') {
    return (
      <div
        role="note"
        aria-label="Allergy warning"
        className="w-full bg-danger text-surface rounded-md p-3 flex items-start gap-2"
      >
        <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <p className="font-heading font-bold text-[16px] leading-[22px]">ALLERGY</p>
          <p className="font-sans font-semibold text-[14px] leading-[20px]">{text}</p>
        </div>
      </div>
    );
  }
  if (!text) return null;
  return (
    <p className="font-sans font-normal text-[12px] leading-[18px] text-danger [overflow-wrap:anywhere]">
      {tag && <span className="font-semibold uppercase mr-1.5">{tag}</span>}
      <span>{text}</span>
    </p>
  );
}
