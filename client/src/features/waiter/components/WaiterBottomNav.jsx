import { NavLink } from 'react-router-dom';

export default function WaiterBottomNav({ readyCount }) {
  const linkClass = ({ isActive }) =>
    `font-sans text-[14px] leading-[20px] whitespace-nowrap transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm px-1 py-0.5 ${
      isActive
        ? 'font-semibold text-primary'
        : 'font-normal text-muted hover:text-text'
    }`;

  return (
    <nav
      aria-label="Waiter navigation"
      className="sticky bottom-0 z-20 w-full bg-surface px-6 py-5 flex items-center justify-between gap-4 shrink-0"
    >
      <NavLink to="/waiter/tables" className={linkClass}>
        Tables
      </NavLink>

      <NavLink to="/waiter/ready" className={linkClass}>
        {({ isActive }) => (
          <span className="inline-flex items-center gap-1.5">
            <span>Ready orders</span>
            <span
              className={
                isActive ? 'font-semibold text-primary' : 'font-semibold text-text'
              }
            >
              {readyCount}
            </span>
          </span>
        )}
      </NavLink>

      <NavLink to="/waiter/profile" className={linkClass}>
        Profile
      </NavLink>
    </nav>
  );
}
