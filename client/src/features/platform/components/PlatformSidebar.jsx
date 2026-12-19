import { useEffect } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Coffee, CreditCard, X } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { SidebarNavIcon } from '../../admin/components/FigmaIcons';
import { PLATFORM_NAV_ITEMS } from '../data/platformData';

function getInitials(name) {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'PA';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function PlatformNavIcon({ icon, active }) {
  if (icon === 'cafes') {
    return (
      <Coffee
        className={`w-5 h-5 shrink-0 ${active ? 'text-primary' : 'text-surface'}`}
        strokeWidth={1.8}
        aria-hidden="true"
      />
    );
  }
  if (icon === 'subscriptions') {
    return (
      <CreditCard
        className={`w-5 h-5 shrink-0 ${active ? 'text-primary' : 'text-surface'}`}
        strokeWidth={1.8}
        aria-hidden="true"
      />
    );
  }
  if (icon === 'users') {
    return <SidebarNavIcon name="people" active={active} />;
  }
  if (icon === 'revenue') {
    return <SidebarNavIcon name="analytics" active={active} />;
  }
  return <SidebarNavIcon name="overview" active={active} />;
}

function SidebarContent({ onNavigate }) {
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const isSuperAdmin = user?.role === 'super_admin';
  const navItems = isSuperAdmin
    ? PLATFORM_NAV_ITEMS
    : PLATFORM_NAV_ITEMS.filter((item) => item.id !== 'revenue');

  const roleLabel = isSuperAdmin ? 'Super administrator' : 'Support administrator';
  const adminName = user?.name || 'Platform Admin';
  const initials = getInitials(adminName);

  const handleSignOut = async () => {
    await logout();
    onNavigate?.();
    navigate('/login', { replace: true });
  };

  return (
    <div className="w-[224px] h-full min-h-screen bg-primary px-5 py-[32px] flex flex-col items-start gap-6">
      <NavLink
        to="/platform/overview"
        onClick={onNavigate}
        className="font-heading font-bold text-[28px] leading-[36px] text-surface whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-secondary rounded-sm"
      >
        CafeFlow
      </NavLink>

      <div className="w-full bg-surface rounded-md p-3 flex flex-col items-start gap-1">
        <p className="font-sans font-semibold text-[14px] leading-[20px] text-primary whitespace-nowrap">
          CafeFlow platform
        </p>
        <p className="font-sans font-normal text-[12px] leading-[18px] text-muted whitespace-nowrap">
          {roleLabel}
        </p>
      </div>

      <p className="font-sans font-normal text-[12px] leading-[18px] text-secondary whitespace-nowrap">
        PLATFORM
      </p>

      <nav
        aria-label="Platform administration"
        className="w-full flex flex-col items-start gap-2"
      >
        {navItems.map((item) => (
          <NavLink
            key={item.id}
            to={item.path}
            onClick={onNavigate}
            className={({ isActive }) =>
              `w-full flex items-center gap-3 p-3 rounded-sm font-sans font-semibold text-[14px] leading-[20px] whitespace-nowrap transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-secondary ${
                isActive
                  ? 'bg-secondary text-primary'
                  : 'text-surface hover:bg-surface/10'
              }`
            }
          >
            {({ isActive }) => (
              <>
                <PlatformNavIcon icon={item.icon} active={isActive} />
                <span>{item.label}</span>
              </>
            )}
          </NavLink>
        ))}
      </nav>

      <div className="w-full flex-1 flex flex-col items-start justify-end gap-3 pt-2">
        <p className="font-sans font-normal text-[12px] leading-[18px] text-secondary whitespace-nowrap">
          System status · Connected
        </p>
        <NavLink
          to="/platform/users"
          onClick={onNavigate}
          className="font-sans font-semibold text-[14px] leading-[20px] text-surface hover:underline whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-secondary rounded-sm"
        >
          Audit &amp; access
        </NavLink>
        <p className="font-sans font-semibold text-[14px] leading-[20px] text-surface whitespace-pre">
          {`${initials}   ${adminName}`}
        </p>
        <p className="font-sans font-normal text-[12px] leading-[18px] text-secondary whitespace-nowrap">
          {roleLabel}
        </p>
        <button
          type="button"
          onClick={handleSignOut}
          className="font-sans font-normal text-[12px] leading-[18px] text-secondary hover:text-surface hover:underline whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-secondary rounded-sm"
        >
          Sign out
        </button>
      </div>
    </div>
  );
}

export default function PlatformSidebar({ isMobileOpen, onCloseMobile }) {
  useEffect(() => {
    if (!isMobileOpen) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        onCloseMobile();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isMobileOpen, onCloseMobile]);

  return (
    <>
      <aside className="hidden lg:block w-[224px] shrink-0 bg-primary">
        <SidebarContent />
      </aside>

      <AnimatePresence>
        {isMobileOpen && (
          <div
            className="fixed inset-0 z-50 lg:hidden flex"
            role="dialog"
            aria-modal="true"
            aria-label="Platform navigation menu"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              onClick={onCloseMobile}
              className="fixed inset-0 bg-text/40 backdrop-blur-[1px]"
            />

            <motion.aside
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ type: 'spring', damping: 30, stiffness: 320 }}
              className="relative z-10 h-full overflow-y-auto bg-primary shadow-xl"
            >
              <button
                type="button"
                onClick={onCloseMobile}
                aria-label="Close navigation menu"
                className="absolute top-4 right-4 p-1.5 rounded-sm text-secondary hover:text-surface hover:bg-surface/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-secondary"
              >
                <X className="w-5 h-5" />
              </button>
              <SidebarContent onNavigate={onCloseMobile} />
            </motion.aside>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
