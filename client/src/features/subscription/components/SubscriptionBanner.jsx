import { Link } from 'react-router-dom';
import { Clock } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { useSubscription } from '../../../context/SubscriptionContext';
import { endingMessage, formatDate } from '../../../utils/subscriptionFormat';

function describe(access, sellsPlans) {
  if (!access) return null;
  if (access.accessLevel === 'finish_only') {
    return {
      tone: 'urgent',
      text: 'New orders are off because this cafe has no active subscription. You can still finish and bill the orders you have.',
    };
  }
  if (access.accessLevel === 'grace') {
    return {
      tone: access.graceDaysRemaining <= 1 ? 'urgent' : 'soon',
      text: `${endingMessage(access)} New orders stop on ${formatDate(access.graceEndsAt)}.`,
    };
  }
  // Kitchen and floor staff only hear about it when it changes their work
  if (!sellsPlans || !access.hasAccess || (!access.isTrial && access.daysRemaining > 3)) return null;
  return {
    tone: access.daysRemaining <= 1 ? 'urgent' : access.daysRemaining <= 3 ? 'soon' : 'calm',
    text: endingMessage(access),
  };
}

const TONES = {
  urgent: 'bg-danger text-surface py-4',
  soon: 'bg-warning text-text py-3',
  calm: 'bg-surface text-text py-2.5',
};

/** What the subscription means for today's work. Never covers a screen: orders still have to go out. */
export default function SubscriptionBanner({ className = 'w-full' }) {
  const { user } = useAuth();
  const { access } = useSubscription();
  const isOwner = user?.role === 'owner';
  const seesPlans = isOwner || user?.role === 'manager';
  const notice = describe(access, seesPlans);
  if (!notice) return null;
  const urgent = notice.tone === 'urgent';

  return (
    <div
      role={urgent ? 'alert' : 'status'}
      className={`rounded-md px-4 flex flex-wrap items-center justify-between gap-3 ${TONES[notice.tone]} ${className}`}
    >
      <span className="flex items-center gap-2.5 min-w-0">
        <Clock className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span className={`font-sans leading-[20px] ${urgent ? 'font-semibold text-[14px]' : 'text-[13px]'}`}>
          {notice.text}
          {!isOwner && access.accessLevel !== 'full' && ' Ask the cafe owner to renew.'}
        </span>
      </span>
      {seesPlans && (
        <Link
          to="/subscription"
          className={`shrink-0 rounded-md px-4 py-2 font-sans font-semibold text-[13px] leading-[18px] focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-primary ${
            urgent ? 'bg-surface text-danger' : 'bg-primary text-surface'
          }`}
        >
          {!isOwner ? 'See plans' : access.planName === 'Free trial' ? 'Choose a plan' : 'Renew'}
        </Link>
      )}
    </div>
  );
}
