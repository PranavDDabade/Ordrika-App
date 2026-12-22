import { useState } from 'react';
import { Star } from 'lucide-react';
import { useCustomerSession } from '../../../context/CustomerSessionContext.jsx';
import { submitOrderFeedback } from '../../../services/customerService.js';

export default function FeedbackCard({ orderSession }) {
  const { updateActiveOrderSnapshot } = useCustomerSession();
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState('');
  const order = orderSession?.order;

  if (!order || !['served', 'completed'].includes(order.status)) return null;

  if (order.feedbackSubmitted) {
    return (
      <p className="w-full bg-secondary rounded-lg p-4 font-sans text-[14px] leading-[20px] text-primary">
        Thank you for your feedback!
      </p>
    );
  }

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!rating || isSending) return;
    setIsSending(true);
    setError('');
    try {
      await submitOrderFeedback({ ...orderSession, rating, comment: comment.trim() });
      updateActiveOrderSnapshot({ ...order, feedbackSubmitted: true });
    } catch (err) {
      setError(err?.message || 'Could not send your feedback. Please try again.');
    } finally {
      setIsSending(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="w-full bg-surface rounded-lg p-5 flex flex-col gap-3">
      <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
        How was everything?
      </h2>
      <div className="flex gap-1" role="radiogroup" aria-label="Rating">
        {[1, 2, 3, 4, 5].map((value) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={rating === value}
            aria-label={`${value} out of 5`}
            onClick={() => setRating(value)}
            className="p-1.5 rounded-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <Star
              className={`w-7 h-7 ${value <= rating ? 'fill-accent text-accent' : 'text-muted/50'}`}
              aria-hidden="true"
            />
          </button>
        ))}
      </div>
      {rating > 0 && (
        <>
          <textarea
            rows={2}
            maxLength={500}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder={rating <= 3 ? 'What went wrong?' : 'Anything to add? (optional)'}
            aria-label="Comment"
            className="w-full bg-background rounded-md px-3 py-2.5 font-sans text-[14px] leading-[20px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
          />
          <button
            type="submit"
            disabled={isSending}
            className="w-full bg-primary text-surface rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px] disabled:opacity-60"
          >
            {isSending ? 'Sending…' : 'Send feedback'}
          </button>
        </>
      )}
      {error && (
        <p role="alert" className="font-sans text-[13px] text-danger">
          {error}
        </p>
      )}
    </form>
  );
}
