import { useEffect, useState } from 'react';
import { getAdminFeedback } from '../../../services/adminService';

export default function CustomerFeedbackCard() {
  const [feedback, setFeedback] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    getAdminFeedback()
      .then((data) => active && setFeedback(data))
      .catch((err) => active && setError(err?.message || 'Unable to load customer feedback.'));
    return () => {
      active = false;
    };
  }, []);

  const recent = feedback?.recent || [];

  return (
    <section
      aria-label="Customer feedback"
      className="w-full bg-surface rounded-lg p-5 flex flex-col gap-3"
    >
      <div className="flex items-start justify-between gap-4">
        <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
          Customer feedback
        </h2>
        {feedback?.total > 0 && (
          <span className="font-sans text-[12px] leading-[18px] text-muted">
            {feedback.averageRating} / 5 from {feedback.total}{' '}
            {feedback.total === 1 ? 'rating' : 'ratings'} in the last {feedback.periodDays} days
          </span>
        )}
      </div>

      {error ? (
        <p className="font-sans text-[13px] text-danger">{error}</p>
      ) : recent.length === 0 ? (
        <p className="font-sans text-[13px] text-muted">
          {feedback ? 'No feedback yet. Guests can rate an order once it is served.' : 'Loading…'}
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-border max-h-[320px] overflow-y-auto">
          {recent.map((entry) => (
            <li key={entry.id} className="py-2.5 flex items-start gap-3 font-sans text-[13px]">
              <span
                className={`shrink-0 px-2 py-0.5 rounded-sm font-semibold ${
                  entry.rating <= 3 ? 'bg-warning text-danger' : 'bg-secondary text-primary'
                }`}
              >
                {entry.rating} / 5
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-text break-words">{entry.comment || 'No comment'}</p>
                <p className="text-[12px] text-muted">
                  Order #{entry.orderNumber} · Table {entry.tableNumber} ·{' '}
                  {new Date(entry.createdAt).toLocaleString()}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
