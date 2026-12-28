import PolicyLinks from '../../legal/components/PolicyLinks';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  ArrowRight,
  BellRing,
  ChefHat,
  Coffee,
  LayoutDashboard,
  QrCode,
  ShieldCheck,
  Smartphone,
  Sparkles,
  UtensilsCrossed,
} from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { useCustomerSession } from '../../../context/CustomerSessionContext';
import { formatRoleLabel, getDefaultRouteForRole } from '../../../utils/roleRouting';
import welcomeCafeImg from '../../../assets/images/welcome-cafe.webp';

const WORKFLOW_STEPS = [
  {
    step: '01',
    icon: QrCode,
    title: 'Scan table QR',
    description:
      'Guests scan the unique QR code at their table to view your live menu, customize add-ons, and place an order in seconds.',
  },
  {
    step: '02',
    icon: ChefHat,
    title: 'Kitchen prepares live',
    description:
      'Orders arrive automatically on the Kitchen Display Board with table numbers, item notes, allergy alerts, and prep timers.',
  },
  {
    step: '03',
    icon: BellRing,
    title: 'Waiter serves & owner tracks',
    description:
      'Waiters get notified when dishes are ready or when a table requests assistance, while owners monitor sales and tables live.',
  },
];

const WORKSPACE_ROLES = [
  {
    title: 'Cafe Owner & Manager',
    description:
      'Control menus, categories, tables, dynamic QR codes, staff invitations, live orders, and revenue reports.',
    icon: LayoutDashboard,
    badge: 'Admin workspace',
    to: '/admin/dashboard',
    cta: 'Open Admin Dashboard',
  },
  {
    title: 'Kitchen Display',
    description:
      'Real-time Kanban board across New, Accepted, Preparing, and Ready columns with one-tap status progression.',
    icon: ChefHat,
    badge: 'Kitchen team',
    to: '/kitchen/dashboard',
    cta: 'Open Kitchen Board',
  },
  {
    title: 'Waiter Floor View',
    description:
      'Track table occupancy, pick up ready dishes from the kitchen, and respond to table assistance requests.',
    icon: UtensilsCrossed,
    badge: 'Service staff',
    to: '/waiter/tables',
    cta: 'Open Waiter View',
  },
];

export default function HomePage() {
  const { user, isAuthenticated, isLoading } = useAuth();
  const { qrStatus, cafe, table } = useCustomerSession();

  const workspaceRoute = isAuthenticated && user ? getDefaultRouteForRole(user.role) : '/login';
  const hasActiveCustomerTable = qrStatus === 'valid' && cafe && table;

  return (
    <div className="min-h-dvh w-full bg-background text-text flex flex-col">
      {/* Top navigation */}
      <header className="sticky top-0 z-30 w-full bg-background/90 backdrop-blur-md border-b border-border">
        <div className="max-w-6xl mx-auto px-5 sm:px-8 h-16 flex items-center justify-between gap-4">
          <Link
            to="/"
            className="inline-flex items-center gap-2.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
          >
            <div className="w-9 h-9 rounded-md bg-primary text-surface flex items-center justify-center shrink-0">
              <Coffee className="w-4 h-4" aria-hidden="true" />
            </div>
            <div className="flex flex-col leading-none">
              <span className="font-heading font-bold text-[18px] tracking-tight text-primary">
                CafeFlow
              </span>
              <span className="font-sans text-[11px] text-muted hidden sm:inline">
                Table QR &amp; Cafe Operations
              </span>
            </div>
          </Link>

          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-6 font-sans text-[14px] text-muted"
          >
            <a href="#how-it-works" className="hover:text-text transition-colors">
              How it works
            </a>
            <a href="#workspaces" className="hover:text-text transition-colors">
              Workspaces
            </a>
            <a href="#guest-ordering" className="hover:text-text transition-colors">
              Guest ordering
            </a>
          </nav>

          <div className="flex items-center gap-2.5">
            {!isLoading && isAuthenticated && user ? (
              <Link
                to={workspaceRoute}
                className="inline-flex items-center gap-2 bg-primary text-surface rounded-md px-4 py-2 font-sans font-semibold text-[13px] hover:opacity-95 transition-opacity focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <span>Open {formatRoleLabel(user.role)}</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
            ) : (
              <>
                <Link
                  to="/login"
                  className="px-2.5 sm:px-3.5 py-2 rounded-md border border-border bg-surface text-text font-sans font-semibold text-[13px] hover:bg-secondary/40 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  Staff sign in
                </Link>
                <Link
                  to="/signup"
                  className="inline-flex items-center gap-1.5 bg-primary text-surface rounded-md px-3 sm:px-4 py-2 font-sans font-semibold text-[13px] hover:opacity-95 transition-opacity focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <span>Create cafe</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* Active guest table session banner (only shown if customer already scanned a QR in this browser tab) */}
        {hasActiveCustomerTable && (
          <div className="w-full bg-secondary/70 border-b border-primary/15">
            <div className="max-w-6xl mx-auto px-5 sm:px-8 py-2.5 flex flex-wrap items-center justify-between gap-3">
              <p className="font-sans text-[13px] text-primary">
                Active guest session at{' '}
                <span className="font-semibold">{cafe.name}</span> ·{' '}
                <span className="font-semibold">Table {table.number}</span>
              </p>
              <Link
                to="/customer/menu"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-sm bg-primary text-surface font-sans font-semibold text-[12px] hover:opacity-95"
              >
                <span>Resume table menu</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
            </div>
          </div>
        )}

        {/* Hero section */}
        <section className="max-w-6xl mx-auto px-5 sm:px-8 py-12 sm:py-16 lg:py-20 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.28, ease: 'easeOut' }}
            className="lg:col-span-6 flex flex-col items-start gap-5"
          >
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-sm bg-secondary text-primary font-sans font-semibold text-[12px] tracking-wide">
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              QR Table Ordering &amp; Live Cafe Operations
            </span>

            <h1 className="font-heading font-bold text-[34px] sm:text-[44px] leading-[1.15] text-text">
              Every table, kitchen ticket, and order in one calm flow.
            </h1>

            <p className="font-sans text-[15px] sm:text-[16px] leading-[24px] text-muted max-w-xl">
              CafeFlow connects table-side QR menus, real-time kitchen boards, waiter floor
              service, and cafe owner analytics without apps or friction.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              {!isLoading && isAuthenticated && user ? (
                <Link
                  to={workspaceRoute}
                  className="inline-flex items-center gap-2 bg-primary text-surface rounded-md px-5 py-3 font-sans font-semibold text-[14px] hover:opacity-95 transition-opacity focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <span>Go to {formatRoleLabel(user.role)} workspace</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </Link>
              ) : (
                <>
                  <Link
                    to="/signup"
                    className="inline-flex items-center gap-2 bg-primary text-surface rounded-md px-5 py-3 font-sans font-semibold text-[14px] hover:opacity-95 transition-opacity focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <span>Register your cafe</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </Link>
                  <Link
                    to="/login"
                    className="inline-flex items-center gap-2 bg-surface border border-border text-text rounded-md px-5 py-3 font-sans font-semibold text-[14px] hover:bg-secondary/35 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <span>Staff &amp; owner sign in</span>
                  </Link>
                </>
              )}
            </div>

            <div className="pt-2 flex flex-wrap items-center gap-x-6 gap-y-2 font-sans text-[13px] text-muted">
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-primary" aria-hidden="true" />
                Signed table QR tokens
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Smartphone className="w-4 h-4 text-primary" aria-hidden="true" />
                No guest app install
              </span>
              <span className="inline-flex items-center gap-1.5">
                <ChefHat className="w-4 h-4 text-primary" aria-hidden="true" />
                Real-time Socket.IO sync
              </span>
            </div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.34, ease: 'easeOut', delay: 0.05 }}
            className="lg:col-span-6"
          >
            <div className="bg-surface rounded-lg border border-border p-4 shadow-sm flex flex-col gap-4">
              <div className="relative overflow-hidden rounded-md">
                <img
                  src={welcomeCafeImg}
                  alt="Warm sunlit cafe interior powered by CafeFlow"
                  className="w-full aspect-[16/10] object-cover block"
                />
                <div className="absolute top-3 left-3 px-3 py-1 rounded-sm bg-surface/95 backdrop-blur-sm border border-border font-sans font-semibold text-[12px] text-primary">
                  Table QR → Kitchen → Waiter
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-md bg-background p-3.5 border border-border/70">
                  <p className="font-sans text-[11px] uppercase tracking-wider text-muted">
                    Guests
                  </p>
                  <p className="font-heading font-semibold text-[14px] text-text mt-0.5">
                    Scan &amp; order at table
                  </p>
                </div>
                <div className="rounded-md bg-background p-3.5 border border-border/70">
                  <p className="font-sans text-[11px] uppercase tracking-wider text-muted">
                    Kitchen
                  </p>
                  <p className="font-heading font-semibold text-[14px] text-text mt-0.5">
                    Live prep queue
                  </p>
                </div>
                <div className="rounded-md bg-background p-3.5 border border-border/70">
                  <p className="font-sans text-[11px] uppercase tracking-wider text-muted">
                    Owners
                  </p>
                  <p className="font-heading font-semibold text-[14px] text-text mt-0.5">
                    Menu, QR &amp; analytics
                  </p>
                </div>
              </div>
            </div>
          </motion.div>
        </section>

        {/* How it works */}
        <section id="how-it-works" className="border-t border-border bg-surface/60">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 py-12 sm:py-16 flex flex-col gap-8">
            <div className="flex flex-col gap-2 max-w-2xl">
              <p className="font-sans font-semibold text-[12px] uppercase tracking-wider text-primary">
                How CafeFlow works
              </p>
              <h2 className="font-heading font-bold text-[26px] sm:text-[30px] leading-[1.2] text-text">
                Built for the full dine-in lifecycle
              </h2>
              <p className="font-sans text-[14px] leading-[22px] text-muted">
                Every role sees what they need in real time—without duplicate paper tickets or
                manual status chasing.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              {WORKFLOW_STEPS.map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.step}
                    className="bg-surface rounded-lg border border-border p-6 flex flex-col gap-3"
                  >
                    <div className="flex items-center justify-between">
                      <div className="w-10 h-10 rounded-md bg-secondary text-primary flex items-center justify-center">
                        <Icon className="w-5 h-5" aria-hidden="true" />
                      </div>
                      <span className="font-heading font-bold text-[13px] text-muted">
                        {item.step}
                      </span>
                    </div>
                    <h3 className="font-heading font-semibold text-[17px] text-text">
                      {item.title}
                    </h3>
                    <p className="font-sans text-[14px] leading-[22px] text-muted">
                      {item.description}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Role workspaces */}
        <section id="workspaces" className="border-t border-border">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 py-12 sm:py-16 flex flex-col gap-8">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div className="flex flex-col gap-2 max-w-xl">
                <p className="font-sans font-semibold text-[12px] uppercase tracking-wider text-primary">
                  Role portals
                </p>
                <h2 className="font-heading font-bold text-[26px] sm:text-[30px] leading-[1.2] text-text">
                  One platform for every team member
                </h2>
              </div>
              <Link
                to="/login"
                className="inline-flex items-center gap-1.5 font-sans font-semibold text-[14px] text-primary hover:underline"
              >
                <span>Sign in to any workspace</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              {WORKSPACE_ROLES.map((role) => {
                const Icon = role.icon;
                return (
                  <div
                    key={role.title}
                    className="bg-surface rounded-lg border border-border p-6 flex flex-col justify-between gap-5"
                  >
                    <div className="flex flex-col gap-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="w-10 h-10 rounded-md bg-secondary text-primary flex items-center justify-center">
                          <Icon className="w-5 h-5" aria-hidden="true" />
                        </div>
                        <span className="px-2.5 py-1 rounded-sm bg-background border border-border font-sans text-[11px] font-medium text-muted">
                          {role.badge}
                        </span>
                      </div>
                      <h3 className="font-heading font-semibold text-[17px] text-text">
                        {role.title}
                      </h3>
                      <p className="font-sans text-[14px] leading-[22px] text-muted">
                        {role.description}
                      </p>
                    </div>

                    <Link
                      to={role.to}
                      className="inline-flex items-center gap-1.5 font-sans font-semibold text-[13px] text-primary hover:underline"
                    >
                      <span>{role.cta}</span>
                      <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </Link>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Guest ordering info banner */}
        <section id="guest-ordering" className="border-t border-border bg-primary text-surface">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 py-12 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
            <div className="flex items-start gap-4 max-w-2xl">
              <div className="w-11 h-11 rounded-md bg-surface/15 flex items-center justify-center shrink-0 mt-0.5">
                <QrCode className="w-5 h-5 text-secondary" aria-hidden="true" />
              </div>
              <div className="flex flex-col gap-1.5">
                <h2 className="font-heading font-bold text-[22px] leading-[28px]">
                  Dining at a CafeFlow partner table?
                </h2>
                <p className="font-sans text-[14px] leading-[22px] text-surface/80">
                  Scan the QR code placed on your table to load your cafe’s menu, place an order,
                  and track preparation live. Cafe owners can generate printable table QR codes in
                  Admin → QR codes.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              {hasActiveCustomerTable ? (
                <Link
                  to="/customer/menu"
                  className="inline-flex items-center gap-2 bg-secondary text-primary rounded-md px-5 py-3 font-sans font-semibold text-[14px] hover:opacity-95 transition-opacity"
                >
                  <span>Open Table {table.number} Menu</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </Link>
              ) : (
                <Link
                  to="/signup"
                  className="inline-flex items-center gap-2 bg-secondary text-primary rounded-md px-5 py-3 font-sans font-semibold text-[14px] hover:opacity-95 transition-opacity"
                >
                  <span>Get started for your cafe</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </Link>
              )}
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-border bg-surface">
        <div className="max-w-6xl mx-auto px-5 sm:px-8 py-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 font-sans text-[13px] text-muted">
          <div className="flex items-center gap-2">
            <span className="font-heading font-bold text-primary">CafeFlow</span>
            <span>·</span>
            <span>QR ordering, kitchen sync &amp; cafe management</span>
          </div>
          <div className="flex flex-wrap items-center gap-5">
            <Link to="/signup" className="hover:text-text transition-colors">
              Create cafe account
            </Link>
            <Link to="/login" className="hover:text-text transition-colors">
              Staff sign in
            </Link>
            <Link to="/customer/welcome" className="hover:text-text transition-colors">
              Guest QR page
            </Link>
          </div>
        </div>
        <PolicyLinks className="max-w-6xl mx-auto px-5 sm:px-8 pb-6" />
      </footer>
    </div>
  );
}
