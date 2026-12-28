import { useEffect } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { POLICIES } from '../../../utils/policies';
import PolicyLinks from '../components/PolicyLinks';
import { EFFECTIVE_DATE, LAST_UPDATED, POLICY_CONTENT } from '../policyContent';

export default function PolicyPage() {
  const { policyId } = useParams();
  const policy = POLICIES.find((p) => p.id === policyId);

  useEffect(() => {
    if (!policy) return undefined;
    const previous = document.title;
    document.title = `${policy.title} · CafeFlow`;
    window.scrollTo(0, 0);
    return () => {
      document.title = previous;
    };
  }, [policy]);

  if (!policy) return <Navigate to="/legal/terms" replace />;
  const { summary, sections } = POLICY_CONTENT[policy.id];

  return (
    <div className="min-h-dvh w-full bg-background flex flex-col">
      <header className="w-full bg-primary text-surface">
        <div className="mx-auto w-full max-w-[760px] px-4 sm:px-6 py-4">
          <Link to="/" className="font-heading font-bold text-[22px] leading-[28px]">
            CafeFlow
          </Link>
        </div>
      </header>
      <main className="mx-auto w-full max-w-[760px] flex-1 px-4 sm:px-6 py-8 flex flex-col gap-6 [overflow-wrap:anywhere]">
        <div className="flex flex-col gap-2">
          <h1 className="font-heading font-bold text-[28px] sm:text-[34px] leading-[36px] sm:leading-[42px] text-text">
            {policy.title}
          </h1>
          <p className="font-sans text-[15px] leading-[24px] text-muted">{summary}</p>
          <dl className="flex flex-wrap gap-x-5 gap-y-1 font-sans text-[13px] leading-[20px] text-muted">
            {[
              ['Version', policy.version],
              ['Effective date', EFFECTIVE_DATE],
              ['Last updated', LAST_UPDATED],
            ].map(([label, value]) => (
              <div key={label} className="flex gap-1.5">
                <dt>{label}:</dt>
                <dd className="font-semibold text-text">{value}</dd>
              </div>
            ))}
          </dl>
        </div>
        {policy.version.startsWith('draft') && (
          <p role="note" className="rounded-md bg-warning px-4 py-3 font-sans text-[14px] leading-[21px] text-text">
            <strong>Draft.</strong> A lawyer has not reviewed this text yet. Parts in [brackets] are still open.
          </p>
        )}
        {sections.map(([title, paragraphs], index) => (
          <section key={title} className="flex flex-col gap-2">
            <h2 className="font-heading font-semibold text-[18px] leading-[26px] text-text">
              {index + 1}. {title}
            </h2>
            {paragraphs.map((text) => (
              <p key={text} className="font-sans text-[15px] leading-[24px] text-text">
                {text}
              </p>
            ))}
          </section>
        ))}
        <div className="border-t border-border pt-5 flex flex-col gap-2">
          <h2 className="font-sans font-semibold text-[14px] leading-[20px] text-text">All policies</h2>
          <PolicyLinks newTab={false} />
        </div>
      </main>
    </div>
  );
}
