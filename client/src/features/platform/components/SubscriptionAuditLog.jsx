import { useCallback, useEffect, useState } from 'react';
import Alert from '../../../components/ui/Alert';
import Pagination from '../../../components/ui/Pagination';
import { getSubscriptionAuditLogs } from '../../../services/platformService';
import { formatDateTime } from '../../../utils/subscriptionFormat';

export default function SubscriptionAuditLog({ realtimeTick }) {
  const [page, setPage] = useState(1);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setResult(await getSubscriptionAuditLogs({ page }));
      setError('');
    } catch (err) {
      setError(err?.message || 'Unable to load the audit log.');
    }
  }, [page]);
  useEffect(() => {
    load();
  }, [load, realtimeTick]);

  if (error) {
    return (
      <Alert actionLabel="Retry" onAction={load}>
        {error}
      </Alert>
    );
  }
  return (
    <section aria-label="Audit log" className="w-full bg-surface rounded-lg overflow-hidden">
      {!result ? (
        <p role="status" className="p-8 text-center font-sans text-[14px] text-muted">Loading audit log…</p>
      ) : result.logs.length === 0 ? (
        <p className="p-8 text-center font-sans text-[14px] text-muted">No subscription changes recorded yet.</p>
      ) : (
        <div className="w-full overflow-x-auto" tabIndex={0} role="region" aria-label="Audit log table">
          <table className="w-full min-w-[760px] text-left font-sans text-[13px] leading-[20px] text-text">
            <thead className="bg-background text-[12px] text-muted">
              <tr>
                {['Time', 'Who', 'What', 'Status change', 'Reason'].map((h) => (
                  <th key={h} scope="col" className="px-4 py-3 font-normal">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {result.logs.map((log) => (
                <tr key={log.id} className="border-b border-border last:border-b-0 align-top">
                  <td className="px-4 py-3 whitespace-nowrap">{formatDateTime(log.occurredAt)}</td>
                  <td className="px-4 py-3">
                    {log.adminName || 'System'}
                    {log.adminId && <span className="block font-mono text-[11px] text-muted">{log.adminId}</span>}
                  </td>
                  <td className="px-4 py-3">
                    {log.event}
                    {log.cafeName && <span className="block text-[12px] text-muted">{log.cafeName}</span>}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    {log.newStatus && log.newStatus !== log.previousStatus
                      ? `${log.previousStatus || 'None'} to ${log.newStatus}`
                      : '—'}
                  </td>
                  <td className="px-4 py-3">{log.reason || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {result && <Pagination pagination={result.pagination} onPage={setPage} />}
    </section>
  );
}
