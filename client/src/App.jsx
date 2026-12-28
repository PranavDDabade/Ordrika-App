import { BrowserRouter, Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { lazy, Suspense } from 'react';
import { MotionConfig } from 'framer-motion';
import { AuthProvider } from './context/AuthContext';
import { I18nProvider } from './i18n/I18nProvider';
import { CustomerSessionProvider } from './context/CustomerSessionContext';
import { SubscriptionProvider } from './context/SubscriptionContext';
import CafeRoute from './components/auth/CafeRoute';
import ProtectedRoute from './components/auth/ProtectedRoute';
import ConnectionBanner from './components/ui/ConnectionBanner.jsx';
import ScreenErrorBoundary from './components/ui/ScreenErrorBoundary.jsx';
import { CustomerCartProvider } from './features/customer/data/CustomerCartContext';
import CustomerMenuPage from './features/customer/pages/CustomerMenuPage';
import CustomerWelcomePage from './features/customer/pages/CustomerWelcomePage';
import { StaffThemeSync } from './theme/useCafeTheme.js';

// The QR landing screens (welcome + menu) ship in the first download. The guest's next steps
// load on demand and are fetched in the background as soon as the browser is idle, so the
// first screen appears sooner and moving to the cart still feels instant.
const loadFoodDetails = () => import('./features/customer/pages/CustomerFoodDetailsPage');
const loadCart = () => import('./features/customer/pages/CustomerCartPage');
const loadCheckout = () => import('./features/customer/pages/CustomerCheckoutPage');
const loadConfirmation = () => import('./features/customer/pages/CustomerConfirmationPage');
const loadTracking = () => import('./features/customer/pages/CustomerLiveTrackingPage');
const loadBill = () => import('./features/customer/pages/CustomerBillPage');
const CustomerPrivacyPage = lazy(() => import('./features/customer/pages/CustomerPrivacyPage'));
const CustomerFoodDetailsPage = lazy(loadFoodDetails);
const CustomerCartPage = lazy(loadCart);
const CustomerCheckoutPage = lazy(loadCheckout);
const CustomerConfirmationPage = lazy(loadConfirmation);
const CustomerLiveTrackingPage = lazy(loadTracking);
const CustomerBillPage = lazy(loadBill);

const isGuestVisit =
  typeof window !== 'undefined' &&
  (window.location.pathname.startsWith('/customer') || /[?&](token|qrToken)=/.test(window.location.search));

if (isGuestVisit) {
  const prefetch = () =>
    [loadFoodDetails, loadCart, loadCheckout, loadConfirmation, loadTracking, loadBill].forEach((load) =>
      load().catch(() => {})
    );
  const idle = window.requestIdleCallback || ((cb) => window.setTimeout(cb, 1500));
  window.addEventListener('load', () => idle(prefetch), { once: true });
}

// Staff, owner and platform areas load on demand so guests scanning a table QR
// only download the customer ordering experience.
const HomePage = lazy(() => import('./features/home/pages/HomePage'));
const PolicyPage = lazy(() => import('./features/legal/pages/PolicyPage'));
const LoginPage = lazy(() => import('./features/auth/pages/LoginPage'));
const SignupPage = lazy(() => import('./features/auth/pages/SignupPage'));
const AcceptInvitePage = lazy(() => import('./features/auth/pages/AcceptInvitePage'));
const ForgotPasswordPage = lazy(() => import('./features/auth/pages/ForgotPasswordPage'));
const ResetPasswordPage = lazy(() => import('./features/auth/pages/ResetPasswordPage'));
const WaiterLayout = lazy(() => import('./features/waiter/pages/WaiterLayout'));
const WaiterTablesPage = lazy(() => import('./features/waiter/pages/WaiterTablesPage'));
const WaiterReadyOrdersPage = lazy(() => import('./features/waiter/pages/WaiterReadyOrdersPage'));
const WaiterOrderPage = lazy(() => import('./features/waiter/pages/WaiterOrderPage'));
const WaiterProfilePage = lazy(() => import('./features/waiter/pages/WaiterProfilePage'));
const KitchenDashboardPage = lazy(() => import('./features/kitchen/pages/KitchenDashboardPage'));
const AdminDashboardPage = lazy(() => import('./features/admin/pages/AdminDashboardPage'));
const SubscriptionExpiredPage = lazy(() => import('./features/subscription/pages/SubscriptionExpiredPage'));
const SubscriptionSuccessPage = lazy(() => import('./features/subscription/pages/SubscriptionSuccessPage'));
const SubscriptionCancelledPage = lazy(() => import('./features/subscription/pages/SubscriptionCancelledPage'));
const PlatformOverviewPage = lazy(() => import('./features/platform/pages/PlatformOverviewPage'));

function RouteFallback() {
  return (
    <div className="min-h-dvh w-full bg-background flex items-center justify-center" role="status" aria-label="Loading">
      <span className="w-9 h-9 rounded-full border-[3px] border-secondary border-t-primary animate-spin" />
    </div>
  );
}

function LegacyMenuItemRedirect() {
  const { itemId } = useParams();
  return <Navigate to={`/customer/menu/${itemId}`} replace />;
}

function RootRoute() {
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const hasQrToken = Boolean((params.get('token') || params.get('qrToken') || '').trim());
  if (hasQrToken) {
    return <CustomerMenuPage />;
  }
  return <HomePage />;
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
    <I18nProvider>
    <BrowserRouter>
      <ConnectionBanner />
      <AuthProvider>
        <SubscriptionProvider>
        <StaffThemeSync />
        <CustomerSessionProvider>
          <CustomerCartProvider>
            <ScreenErrorBoundary>
            <Suspense fallback={<RouteFallback />}>
            <Routes>
              <Route path="/" element={<RootRoute />} />

              {/* Staff & Platform authentication routes */}
              <Route path="/login" element={<LoginPage />} />
              <Route path="/signup" element={<SignupPage />} />
              <Route path="/accept-invite" element={<AcceptInvitePage />} />
              <Route path="/forgot-password" element={<ForgotPasswordPage />} />
              <Route path="/reset-password" element={<ResetPasswordPage />} />

              <Route path="/legal" element={<Navigate to="/legal/terms" replace />} />
              <Route path="/legal/:policyId" element={<PolicyPage />} />

              {/* Customer routes (guest accessible) */}
              <Route path="/customer" element={<Navigate to="/customer/menu" replace />} />
              <Route path="/customer/welcome" element={<CustomerWelcomePage />} />
              <Route path="/customer/menu" element={<CustomerMenuPage />} />
              <Route path="/customer/food-details" element={<CustomerFoodDetailsPage />} />
              <Route path="/customer/menu/:itemId" element={<CustomerFoodDetailsPage />} />
              <Route path="/customer/cart" element={<CustomerCartPage />} />
              <Route path="/customer/checkout" element={<CustomerCheckoutPage />} />
              <Route path="/customer/order-confirmation" element={<CustomerConfirmationPage />} />
              <Route path="/customer/order-tracking" element={<CustomerLiveTrackingPage />} />
              <Route path="/customer/bill" element={<CustomerBillPage />} />
              <Route path="/customer/privacy" element={<CustomerPrivacyPage />} />

              {/* Legacy short customer redirects */}
              <Route path="/welcome" element={<Navigate to="/customer/welcome" replace />} />
              <Route path="/food-details" element={<Navigate to="/customer/food-details" replace />} />
              <Route path="/menu/:itemId" element={<LegacyMenuItemRedirect />} />
              <Route path="/cart" element={<Navigate to="/customer/cart" replace />} />
              <Route path="/checkout" element={<Navigate to="/customer/checkout" replace />} />
              <Route path="/order-confirmation" element={<Navigate to="/customer/order-confirmation" replace />} />
              <Route path="/order-tracking" element={<Navigate to="/customer/order-tracking" replace />} />
              <Route path="/customer/states" element={<Navigate to="/customer/menu" replace />} />
              <Route path="/states" element={<Navigate to="/customer/menu" replace />} />
              <Route path="/empty" element={<Navigate to="/customer/menu" replace />} />

              {/* Waiter routes */}
              <Route
                path="/waiter"
                element={
                  <CafeRoute allowedRoles={['waiter']} feature="waiter_dashboard" featureLabel="The waiter dashboard">
                    <WaiterLayout />
                  </CafeRoute>
                }
              >
                <Route index element={<Navigate to="/waiter/tables" replace />} />
                <Route path="tables" element={<WaiterTablesPage />} />
                <Route path="tables/:tableId/order" element={<WaiterOrderPage />} />
                <Route path="ready" element={<WaiterReadyOrdersPage />} />
                <Route path="profile" element={<WaiterProfilePage />} />
              </Route>

              {/* Kitchen routes */}
              <Route path="/kitchen" element={<Navigate to="/kitchen/dashboard" replace />} />
              <Route
                path="/kitchen/dashboard"
                element={
                  <CafeRoute allowedRoles={['kitchen']} feature="kitchen_dashboard" featureLabel="The kitchen dashboard">
                    <KitchenDashboardPage />
                  </CafeRoute>
                }
              />

              {/* Admin routes */}
              <Route path="/admin" element={<Navigate to="/admin/dashboard" replace />} />
              <Route
                path="/admin/dashboard"
                element={
                  <CafeRoute allowedRoles={['owner', 'manager']}>
                    <AdminDashboardPage section="overview" />
                  </CafeRoute>
                }
              />
              <Route
                path="/admin/counter"
                element={
                  <CafeRoute allowedRoles={['owner', 'manager']}>
                    <AdminDashboardPage section="counter" />
                  </CafeRoute>
                }
              />
              <Route
                path="/admin/orders"
                element={
                  <CafeRoute allowedRoles={['owner', 'manager']}>
                    <AdminDashboardPage section="live-orders" />
                  </CafeRoute>
                }
              />
              <Route
                path="/admin/menu"
                element={
                  <CafeRoute allowedRoles={['owner', 'manager']}>
                    <AdminDashboardPage section="menu" />
                  </CafeRoute>
                }
              />
              <Route
                path="/admin/categories"
                element={
                  <CafeRoute allowedRoles={['owner', 'manager']}>
                    <AdminDashboardPage section="categories" />
                  </CafeRoute>
                }
              />
              <Route
                path="/admin/tables"
                element={
                  <CafeRoute allowedRoles={['owner', 'manager']}>
                    <AdminDashboardPage section="tables" />
                  </CafeRoute>
                }
              />
              <Route
                path="/admin/qr-codes"
                element={
                  <CafeRoute allowedRoles={['owner', 'manager']}>
                    <AdminDashboardPage section="qr-codes" />
                  </CafeRoute>
                }
              />
              <Route
                path="/admin/staff"
                element={
                  <CafeRoute allowedRoles={['owner', 'manager']}>
                    <AdminDashboardPage section="staff" />
                  </CafeRoute>
                }
              />
              <Route
                path="/admin/offers"
                element={
                  <CafeRoute allowedRoles={['owner', 'manager']}>
                    <AdminDashboardPage section="offers" />
                  </CafeRoute>
                }
              />
              <Route
                path="/admin/reports"
                element={
                  <CafeRoute allowedRoles={['owner', 'manager']}>
                    <AdminDashboardPage section="reports" />
                  </CafeRoute>
                }
              />
              <Route
                path="/admin/settings"
                element={
                  <CafeRoute allowedRoles={['owner', 'manager']}>
                    <AdminDashboardPage section="settings" />
                  </CafeRoute>
                }
              />

              {/* Billing stays open after a subscription ends, so these skip the subscription check */}
              <Route path="/admin/subscription" element={<Navigate to="/subscription" replace />} />
              <Route
                path="/subscription"
                element={
                  <ProtectedRoute allowedRoles={['owner', 'manager']}>
                    <AdminDashboardPage section="subscription" />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/subscription/expired"
                element={
                  <ProtectedRoute allowedRoles={['owner', 'manager']}>
                    <SubscriptionExpiredPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/subscription/success"
                element={
                  <ProtectedRoute allowedRoles={['owner', 'manager']}>
                    <SubscriptionSuccessPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/subscription/cancelled"
                element={
                  <ProtectedRoute allowedRoles={['owner', 'manager']}>
                    <SubscriptionCancelledPage />
                  </ProtectedRoute>
                }
              />

              {/* Platform (Super Admin) routes */}
              <Route path="/platform" element={<Navigate to="/platform/overview" replace />} />
              <Route
                path="/platform/overview"
                element={
                  <ProtectedRoute allowedRoles={['super_admin', 'support_admin']}>
                    <PlatformOverviewPage section="overview" />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/platform/cafes"
                element={
                  <ProtectedRoute allowedRoles={['super_admin', 'support_admin']}>
                    <PlatformOverviewPage section="cafes" />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/platform/subscriptions"
                element={
                  <ProtectedRoute allowedRoles={['super_admin', 'support_admin']}>
                    <PlatformOverviewPage section="subscriptions" />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/platform/users"
                element={
                  <ProtectedRoute allowedRoles={['super_admin', 'support_admin']}>
                    <PlatformOverviewPage section="users" />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/platform/revenue"
                element={
                  <ProtectedRoute allowedRoles={['super_admin', 'support_admin']}>
                    <PlatformOverviewPage section="revenue" />
                  </ProtectedRoute>
                }
              />

              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
            </Suspense>
            </ScreenErrorBoundary>
          </CustomerCartProvider>
        </CustomerSessionProvider>
        </SubscriptionProvider>
      </AuthProvider>
    </BrowserRouter>
    </I18nProvider>
    </MotionConfig>
  );
}
