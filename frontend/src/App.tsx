import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ProtectedRoute } from './components/ProtectedRoute';
import { AuthProvider } from './context/AuthContext';
import { CartProvider } from './context/CartContext';
import { AppLayout } from './layouts/AppLayout';
import { AdminDashboard } from './pages/AdminDashboard';
import { CheckoutPage } from './pages/CheckoutPage';
import { CustomerDashboard } from './pages/CustomerDashboard';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage';
import { LoginPage } from './pages/LoginPage';
import { OrderDetailPage } from './pages/OrderDetailPage';
import { OrdersPage } from './pages/OrdersPage';
import { RegisterPage } from './pages/RegisterPage';
import { ResetPasswordPage } from './pages/ResetPasswordPage';
import { RestaurantDashboard } from './pages/RestaurantDashboard';
import { RestaurantMenuPage } from './pages/RestaurantMenuPage';
import { RiderDashboard } from './pages/RiderDashboard';
import { SupportPage } from './pages/SupportPage';
import { UnauthorizedPage } from './pages/UnauthorizedPage';

export default function App() {
  return (
    <AuthProvider>
      <CartProvider>
        <BrowserRouter>
          <Routes>
            <Route element={<AppLayout />}>
              <Route path="/" element={<CustomerDashboard />} />
              <Route path="/restaurants/:id" element={<RestaurantMenuPage />} />
            </Route>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />
            <Route path="/unauthorized" element={<UnauthorizedPage />} />

            <Route element={<ProtectedRoute allowedRoles={['CUSTOMER']} />}>
              <Route element={<AppLayout />}>
                <Route path="/customer" element={<CustomerDashboard />} />
                <Route path="/customer/restaurants/:id" element={<RestaurantMenuPage />} />
                <Route path="/customer/checkout" element={<CheckoutPage />} />
                <Route path="/customer/orders" element={<OrdersPage />} />
                <Route path="/customer/orders/:id" element={<OrderDetailPage />} />
                <Route path="/customer/support" element={<SupportPage />} />
              </Route>
            </Route>

            <Route element={<ProtectedRoute allowedRoles={['RESTAURANT']} />}>
              <Route element={<AppLayout />}>
                <Route path="/restaurant" element={<RestaurantDashboard />} />
              </Route>
            </Route>

            <Route element={<ProtectedRoute allowedRoles={['RIDER']} />}>
              <Route element={<AppLayout />}>
                <Route path="/rider" element={<RiderDashboard />} />
              </Route>
            </Route>

            <Route element={<ProtectedRoute allowedRoles={['ADMIN']} />}>
              <Route element={<AppLayout />}>
                <Route path="/admin" element={<AdminDashboard />} />
              </Route>
            </Route>

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </CartProvider>
    </AuthProvider>
  );
}
