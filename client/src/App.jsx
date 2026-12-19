import { BrowserRouter, Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { CustomerSessionProvider } from './context/CustomerSessionContext';
import ProtectedRoute from './components/auth/ProtectedRoute';
import HomePage from './features/home/pages/HomePage';
import LoginPage from './features/auth/pages/LoginPage';
import SignupPage from './features/auth/pages/SignupPage';
import AcceptInvitePage from './features/auth/pages/AcceptInvitePage';
import { CustomerCartProvider } from './features/customer/data/CustomerCartContext';
import CustomerMenuPage from './features/customer/pages/CustomerMenuPage';
import CustomerWelcomePage from './features/customer/pages/CustomerWelcomePage';
import CustomerFoodDetailsPage from './features/customer/pages/CustomerFoodDetailsPage';
import CustomerCartPage from './features/customer/pages/CustomerCartPage';
import CustomerCheckoutPage from './features/customer/pages/CustomerCheckoutPage';
import CustomerConfirmationPage from './features/customer/pages/CustomerConfirmationPage';
import CustomerLiveTrackingPage from './features/customer/pages/CustomerLiveTrackingPage';
import CustomerEmptyAndLoadingPage from './features/customer/pages/CustomerEmptyAndLoadingPage';
import WaiterLayout from './features/waiter/pages/WaiterLayout';
import WaiterTablesPage from './features/waiter/pages/WaiterTablesPage';
import WaiterReadyOrdersPage from './features/waiter/pages/WaiterReadyOrdersPage';
import WaiterProfilePage from './features/waiter/pages/WaiterProfilePage';
import KitchenDashboardPage from './features/kitchen/pages/KitchenDashboardPage';
import AdminDashboardPage from './features/admin/pages/AdminDashboardPage';
import PlatformOverviewPage from './features/platform/pages/PlatformOverviewPage';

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
    <BrowserRouter>
      <AuthProvider>
        <CustomerSessionProvider>
          <CustomerCartProvider>
            <Routes>
              <Route path="/" element={<RootRoute />} />

              {/* Staff & Platform authentication routes */}
              <Route path="/login" element={<LoginPage />} />
              <Route path="/signup" element={<SignupPage />} />
              <Route path="/accept-invite" element={<AcceptInvitePage />} />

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
              <Route path="/customer/states" element={<CustomerEmptyAndLoadingPage />} />

              {/* Legacy short customer redirects */}
              <Route path="/welcome" element={<Navigate to="/customer/welcome" replace />} />
              <Route path="/food-details" element={<Navigate to="/customer/food-details" replace />} />
              <Route path="/menu/:itemId" element={<LegacyMenuItemRedirect />} />
              <Route path="/cart" element={<Navigate to="/customer/cart" replace />} />
              <Route path="/checkout" element={<Navigate to="/customer/checkout" replace />} />
              <Route path="/order-confirmation" element={<Navigate to="/customer/order-confirmation" replace />} />
              <Route path="/order-tracking" element={<Navigate to="/customer/order-tracking" replace />} />
              <Route path="/states" element={<Navigate to="/customer/states" replace />} />
              <Route path="/empty" element={<Navigate to="/customer/states" replace />} />

              {/* Waiter routes */}
              <Route
                path="/waiter"
                element={
                  <ProtectedRoute allowedRoles={['waiter']}>
                    <WaiterLayout />
                  </ProtectedRoute>
                }
              >
                <Route index element={<Navigate to="/waiter/tables" replace />} />
                <Route path="tables" element={<WaiterTablesPage />} />
                <Route path="ready" element={<WaiterReadyOrdersPage />} />
                <Route path="profile" element={<WaiterProfilePage />} />
              </Route>

              {/* Kitchen routes */}
              <Route path="/kitchen" element={<Navigate to="/kitchen/dashboard" replace />} />
              <Route
                path="/kitchen/dashboard"
                element={
                  <ProtectedRoute allowedRoles={['kitchen']}>
                    <KitchenDashboardPage />
                  </ProtectedRoute>
                }
              />

              {/* Admin routes */}
              <Route path="/admin" element={<Navigate to="/admin/dashboard" replace />} />
              <Route
                path="/admin/dashboard"
                element={
                  <ProtectedRoute allowedRoles={['owner', 'manager']}>
                    <AdminDashboardPage section="overview" />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/admin/orders"
                element={
                  <ProtectedRoute allowedRoles={['owner', 'manager']}>
                    <AdminDashboardPage section="live-orders" />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/admin/menu"
                element={
                  <ProtectedRoute allowedRoles={['owner', 'manager']}>
                    <AdminDashboardPage section="menu" />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/admin/categories"
                element={
                  <ProtectedRoute allowedRoles={['owner', 'manager']}>
                    <AdminDashboardPage section="categories" />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/admin/tables"
                element={
                  <ProtectedRoute allowedRoles={['owner', 'manager']}>
                    <AdminDashboardPage section="tables" />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/admin/qr-codes"
                element={
                  <ProtectedRoute allowedRoles={['owner', 'manager']}>
                    <AdminDashboardPage section="qr-codes" />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/admin/staff"
                element={
                  <ProtectedRoute allowedRoles={['owner', 'manager']}>
                    <AdminDashboardPage section="staff" />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/admin/reports"
                element={
                  <ProtectedRoute allowedRoles={['owner', 'manager']}>
                    <AdminDashboardPage section="reports" />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/admin/settings"
                element={
                  <ProtectedRoute allowedRoles={['owner', 'manager']}>
                    <AdminDashboardPage section="settings" />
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
          </CustomerCartProvider>
        </CustomerSessionProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
