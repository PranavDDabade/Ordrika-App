import { useCallback, useEffect, useRef, useState } from 'react';
import Alert from '../../../components/ui/Alert';
import Pagination from '../../../components/ui/Pagination';
import { getSubscriptionPayments } from '../../../services/platformService';
import PaymentHistoryTable from '../../subscription/components/PaymentHistoryTable';

const FILTERS = [
  ['', 'All'],
  ['successful', 'Successful'],
  ['failed', 'Failed'],
  ['pending', 'Pending'],
  ['refunded', 'Refunded'],
  ['cancelled', 'Cancelled'],
];

export default function PaymentManagement({ realtimeTick }) {
  const [status, setStatus] = useState('');
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const requestRef = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(text.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [text]);

  const load = useCallback(async () => {
    const request = ++requestRef.current;
    try {
      const data = await getSubscriptionPayments({ status, search, page });
      if (request !== requestRef.current) return;
      setResult(data);
      setError('');
    } catch (err) {
      if (request === requestRef.current) setError(err?.message || 'Unable to load payments.');
    }
  }, [status, search, page]);
  useEffect(() => {
    load();
  }, [load, realtimeTick]);

  return (
    <>
      {error && (
        <Alert actionLabel="Retry" onAction={load}>
          {error}
        </Alert>
      )}
      <section aria-label="Subscription payments" className="w-full bg-surface rounded-lg overflow-hidden">
        <div className="p-5 flex flex-wrap items-center gap-3">
          <input
            type="search"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Cafe, owner or Razorpay ID"
            aria-label="Search payments"
            className="w-full sm:w-[260px] bg-background border border-border rounded-md px-3 py-2 font-sans text-[13px] text-text focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          />
          <div role="group" aria-label="Payment status" className="flex flex-wrap gap-2">
            {FILTERS.map(([id, label]) => (
              <button
                key={label}
                type="button"
                aria-pressed={status === id}
                onClick={() => {
                  setStatus(id);
                  setPage(1);
                }}
                className={`px-3 py-2 rounded-md font-sans text-[13px] leading-[18px] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                  status === id ? 'bg-secondary text-primary font-semibold' : 'bg-background text-text'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <PaymentHistoryTable
          payments={result?.payments || []}
          isLoading={!result && !error}
          showCafe
          emptyMessage="No payments match these filters."
        />
        {result && <Pagination pagination={result.pagination} onPage={setPage} />}
      </section>
    </>
  );
}
