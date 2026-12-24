import { AlertCircle, CheckCircle2 } from 'lucide-react';

export default function Alert({ tone = 'error', children, actionLabel, onAction }) {
  const isError = tone === 'error';
  const Icon = isError ? AlertCircle : CheckCircle2;
  return (
    <div
      role={isError ? 'alert' : 'status'}
      className={`w-full rounded-md border px-4 py-3 flex items-center justify-between gap-3 ${
        isError ? 'bg-danger/10 border-danger/30 text-danger' : 'bg-success/10 border-success/30 text-success'
      }`}
    >
      <div className="flex items-center gap-2">
        <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
        <p className="font-sans text-[13px] leading-[20px]">{children}</p>
      </div>
      {actionLabel && (
        <button
          type="button"
          onClick={onAction}
          className="font-sans font-semibold text-[13px] underline shrink-0 rounded-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}
