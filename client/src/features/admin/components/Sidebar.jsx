import { useEffect, useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { X } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { formatRoleLabel } from '../../../utils/roleRouting';
import { ADMIN_NAV_ITEMS } from '../data/adminDashboardData';
import { SidebarNavIcon } from './FigmaIcons';
import { getAdminSettings } from '../../../services/adminService';
import { resolveServerAssetUrl } from '../../../services/apiClient';
import { BRANDING_EVENT } from './AdminBrandingPanels';

/** The cafe's uploaded logo, kept in sync when the owner changes it in Settings. */
function useCafeLogo() {
  const [logoUrl, setLogoUrl] = useState(() => {
    try {
      return window.sessionStorage.getItem('cafeflow.admin.logo') || '';
    } catch {
      return '';
    }
  });
  useEffect(() => {
    let active = true;
    const remember = (url) => {
      setLogoUrl(url || '');
      try {
        window.sessionStorage.setItem('cafeflow.admin.logo', url || '');
      } catch {
        /* storage unavailable */
      }
    };
    getAdminSettings()
      .then((s) => active && remember(s?.branding?.logoUrl))
      .catch(() => {});
    const onUpdate = (e) => remember(e.detail?.logoUrl);
    window.addEventListener(BRANDING_EVENT, onUpdate);
    return () => {
      active = false;
      window.removeEventListener(BRANDING_EVENT, onUpdate);
    };
  }, []);
  return logoUrl;
}

function getInitials(name) {
  if (!name || typeof name !== 'string') return 'AD';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'AD';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function SidebarContent({ onNavigate }) {
  const navigate = useNavigate();
  const { user, logout } = useAuth();

  const cafeName = user?.cafe?.name || 'Cafe workspace';
  const cafeLocation = user?.cafe?.location || user?.cafe?.slug || 'Active cafe';
  const userName = user?.name || 'Cafe Admin';
  const userRoleLabel = formatRoleLabel(user?.role);
  const initials = getInitials(userName);
  const logoUrl = useCafeLogo();

  const handleSignOut = async () => {
    await logout();
    onNavigate?.();
    navigate('/login', { replace: true });
  };

  return (
    <div className="w-[224px] h-full min-h-screen bg-primary px-5 py-[32px] flex flex-col items-start gap-6">
      <NavLink
        to="/admin/dashboard"
        onClick={onNavigate}
        className="font-heading font-bold text-[28px] leading-[36px] text-surface whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-secondary rounded-sm"
      >
        CafeFlow
      </NavLink>

      <div className="w-full bg-surface rounded-md p-3 flex items-center gap-2.5">
        {logoUrl && (
          <img
            src={resolveServerAssetUrl(logoUrl)}
            alt=""
            className="w-10 h-10 shrink-0 rounded-sm object-contain"
          />
        )}
        <div className="min-w-0 flex-1 flex flex-col items-start gap-1">
          <p className="font-sans font-semibold text-[14px] leading-[20px] text-primary truncate w-full">
            {cafeName}
          </p>
          <p className="font-sans font-normal text-[12px] leading-[18px] text-muted truncate w-full">
            {cafeLocation}
          </p>
        </div>
      </div>

      <p className="font-sans font-normal text-[12px] leading-[18px] text-secondary whitespace-nowrap">
        WORKSPACE
      </p>

      <nav aria-label="Cafe administration" className="w-full flex flex-col items-start gap-2">
        {ADMIN_NAV_ITEMS.map((item) => (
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
                <SidebarNavIcon name={item.icon} active={isActive} />
                <span>{item.label}</span>
              </>
            )}
          </NavLink>
        ))}
      </nav>

      <div className="w-full flex-1 flex flex-col items-start justify-end gap-3 pt-2">
        <NavLink
          to="/admin/settings"
          onClick={onNavigate}
          className="font-sans font-normal text-[12px] leading-[18px] text-secondary hover:underline whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-secondary rounded-sm"
        >
          Workspace settings
        </NavLink>
        <p className="font-sans font-semibold text-[14px] leading-[20px] text-surface whitespace-pre truncate w-full">
          {`${initials}   ${userName}`}
        </p>
        <p className="font-sans font-normal text-[12px] leading-[18px] text-secondary whitespace-nowrap">
          {userRoleLabel}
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

export default function Sidebar({ isMobileOpen, onCloseMobile }) {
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
            aria-label="Admin navigation menu"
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
