import { Fragment } from 'react';
import { Link } from 'react-router-dom';
import { POLICIES } from '../../../utils/policies';

/** A box the owner has to tick themselves. It is never ticked for them. */
export default function PolicyConsent({ checked, onChange, disabled = false, policies = POLICIES }) {
  return (
    <div className="flex items-start gap-2.5">
      <input
        id="policy-consent"
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-0.5 w-[18px] h-[18px] shrink-0 accent-primary"
      />
      <label htmlFor="policy-consent" className="font-sans text-[13px] leading-[20px] text-text">
        I have read and accept the{' '}
        {policies.map((policy, index) => (
          <Fragment key={policy.id}>
            {index > 0 && (index === policies.length - 1 ? ' and the ' : ', the ')}
            <Link
              to={policy.path}
              target="_blank"
              rel="noopener"
              className="font-semibold text-primary underline underline-offset-2"
            >
              {policy.title}
            </Link>
          </Fragment>
        ))}
        .
      </label>
    </div>
  );
}
