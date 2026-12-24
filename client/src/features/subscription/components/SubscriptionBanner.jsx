import { Link } from 'react-router-dom';
import { Clock } from 'lucide-react';
import { useSubscription } from '../../../context/SubscriptionContext';
import { endingMessage } from '../../../utils/subscriptionFormat';

/** Trial days left on every owner screen, and a reminder in the last 3 days of any subscription. */
export default function SubscriptionBanner() {
  const { access } = useSubscription();
  if (!access?.hasAccess || (!access.isTrial && access.daysRemaining > 3)) return null;
  const urgent = access.daysRemaining <= 1;
  const soon = access.daysRemaining <= 3;

  return (
    <div
      role={urgent ? 'alert' : 'status'}
      className={`w-full rounded-md px-4 flex flex-wrap items-center justify-between gap-3 ${
        urgent ? 'bg-danger text-surface py-4' : soon ? 'bg-warning text-text py-3' : 'bg-surface text-text py-2.5'
      }`}
    >
      <span className="flex items-center gap-2.5">
        <Clock className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span className={`font-sans leading-[20px] ${urgent ? 'font-semibold text-[15px]' : 'text-[13px]'}`}>
          {endingMessage(access)}
          {urgent && ' New orders stop when it ends.'}
        </span>
      </span>
      <Link
        to="/subscription"
        className={`shrink-0 rounded-md px-4 py-2 font-sans font-semibold text-[13px] leading-[18px] focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-primary ${
          urgent ? 'bg-surface text-danger' : 'bg-primary text-surface'
        }`}
      >
        {access.isTrial ? 'Choose a plan' : 'Renew'}
      </Link>
    </div>
  );
}
