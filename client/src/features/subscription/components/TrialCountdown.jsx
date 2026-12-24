import { formatDateTime, pluralDays } from '../../../utils/subscriptionFormat';

export default function TrialCountdown({ trial, daysRemaining, serverTime }) {
  const start = new Date(trial.startedAt).getTime();
  const end = new Date(trial.endsAt).getTime();
  const used = Math.min(100, Math.max(0, ((new Date(serverTime).getTime() - start) / (end - start)) * 100));
  const urgent = daysRemaining <= 1;

  return (
    <div className={`w-full rounded-md p-4 flex flex-col gap-2 ${urgent ? 'bg-danger/10' : 'bg-background'}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className={`font-heading font-semibold text-[16px] leading-[24px] ${urgent ? 'text-danger' : 'text-text'}`}>
          {daysRemaining <= 1 ? 'Less than 1 day left in your free trial' : `${pluralDays(daysRemaining)} left in your free trial`}
        </p>
        <p className="font-sans text-[12px] leading-[18px] text-muted">Ends {formatDateTime(trial.endsAt)}</p>
      </div>
      <div
        className="h-2 w-full rounded-full bg-border overflow-hidden"
        role="progressbar"
        aria-label="Free trial used"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(used)}
      >
        <div className={`h-full rounded-full ${urgent ? 'bg-danger' : 'bg-primary'}`} style={{ width: `${used}%` }} />
      </div>
    </div>
  );
}
