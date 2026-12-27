import { AlertCircle } from 'lucide-react';

export default function OrderNotice({ tone = 'warning', children }) {
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className="w-full rounded-md bg-warning px-3.5 py-3 flex items-start gap-2 font-sans text-[13px] leading-[19px] text-text"
    >
      <AlertCircle className={`w-4 h-4 mt-0.5 shrink-0 ${tone === 'danger' ? 'text-danger' : ''}`} aria-hidden="true" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}
