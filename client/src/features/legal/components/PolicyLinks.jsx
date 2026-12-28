import { Link } from 'react-router-dom';
import { POLICIES } from '../../../utils/policies';

/** Links to every policy. They open in a new tab, so a half-filled form or checkout is not lost. */
export default function PolicyLinks({ className = '', newTab = true }) {
  return (
    <nav aria-label="Policies" className={className}>
      <ul className="flex flex-wrap gap-x-5 gap-y-2 font-sans text-[13px] leading-[20px] text-muted">
        {POLICIES.map((policy) => (
          <li key={policy.id}>
            <Link
              to={policy.path}
              {...(newTab ? { target: '_blank', rel: 'noopener' } : {})}
              className="underline underline-offset-2 hover:text-text"
            >
              {policy.title}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
