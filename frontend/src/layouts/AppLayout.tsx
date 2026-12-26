import { LogIn, LogOut, Menu, ReceiptText, ShoppingBag, Sparkles, Store, UserPlus, X } from 'lucide-react';
import { useState } from 'react';
import { Link, Outlet, useNavigate } from 'react-router-dom';
import { CartDrawer } from '../components/CartDrawer';
import { RoleBadge } from '../components/RoleBadge';
import { TomatoLogo } from '../components/TomatoLogo';
import { Button } from '../components/ui';
import { useAuth } from '../hooks/useAuth';
import { useCart } from '../hooks/useCart';
import { getDashboardPathForRole } from '../utils/storage';

export function AppLayout() {
  const { user, logout } = useAuth();
  const { itemCount, openDrawer } = useCart();
  const navigate = useNavigate();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const isCustomer = user?.role === 'CUSTOMER';
  const showCart = !user || isCustomer;
  const restaurantsHref = isCustomer ? '/customer' : '/';

  const handleLogout = () => {
    logout();
    navigate('/');
  };

  return (
    <div className="min-h-screen bg-warm-canvas text-ink-primary">
      <header className="sticky top-0 z-30 border-b border-warm-border bg-white/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
          <Link
            to={user ? getDashboardPathForRole(user.role) : '/'}
            className="transition hover:opacity-90"
          >
            <TomatoLogo size="md" />
          </Link>

          {/* Desktop actions */}
          <div className="hidden items-center gap-3 sm:flex">
            {showCart && (
              <>
                <Link
                  to={restaurantsHref}
                  className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold text-ink-secondary transition hover:bg-warm-muted hover:text-ink-primary"
                >
                  <Store className="h-4 w-4 text-brand-orange" />
                  <span>Restaurants</span>
                </Link>
                {isCustomer && (
                  <>
                    <Link
                      to="/customer/orders"
                      className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold text-ink-secondary transition hover:bg-warm-muted hover:text-ink-primary"
                    >
                      <ReceiptText className="h-4 w-4 text-brand-purple" />
                      <span>Orders</span>
                    </Link>
                    <Link
                      to="/customer/support"
                      className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold text-ink-secondary transition hover:bg-warm-muted hover:text-ink-primary"
                    >
                      <Sparkles className="h-4 w-4 text-brand-coral" />
                      <span>AI Support</span>
                    </Link>
                  </>
                )}
                <button
                  type="button"
                  onClick={openDrawer}
                  aria-label="Open shopping cart"
                  className="relative inline-flex items-center gap-2 rounded-control border border-warm-border bg-white px-3 py-1.5 text-sm font-semibold text-ink-primary shadow-sm transition hover:border-brand-orange/40 hover:bg-brand-orange-soft/50"
                >
                  <ShoppingBag className="h-4 w-4 text-brand-orange" />
                  <span>Cart</span>
                  {itemCount > 0 && (
                    <span className="inline-flex min-w-[1.25rem] items-center justify-center rounded-full bg-brand-orange px-1.5 py-0.5 text-[11px] font-bold leading-none text-white">
                      {itemCount}
                    </span>
                  )}
                </button>
              </>
            )}

            {user ? (
              <>
                <RoleBadge role={user.role} />
                <span className="max-w-[200px] truncate text-sm font-medium text-ink-secondary">
                  {user.email}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleLogout}
                  leftIcon={<LogOut className="h-3.5 w-3.5" />}
                >
                  Sign out
                </Button>
              </>
            ) : (
              <>
                <Link to="/login">
                  <Button
                    variant="outline"
                    size="sm"
                    leftIcon={<LogIn className="h-3.5 w-3.5" />}
                  >
                    Sign in
                  </Button>
                </Link>
                <Link to="/register">
                  <Button
                    variant="primary"
                    size="sm"
                    leftIcon={<UserPlus className="h-3.5 w-3.5" />}
                  >
                    Sign up
                  </Button>
                </Link>
              </>
            )}
          </div>

          {/* Mobile actions */}
          <div className="flex items-center gap-2 sm:hidden">
            {showCart && (
              <button
                type="button"
                onClick={openDrawer}
                aria-label="Open shopping cart"
                className="relative inline-flex h-9 w-9 items-center justify-center rounded-lg border border-warm-border bg-white text-ink-primary"
              >
                <ShoppingBag className="h-4 w-4 text-brand-orange" />
                {itemCount > 0 && (
                  <span className="absolute -right-1.5 -top-1.5 inline-flex min-w-[1.1rem] items-center justify-center rounded-full bg-brand-orange px-1 py-0.5 text-[10px] font-bold leading-none text-white">
                    {itemCount}
                  </span>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label="Toggle navigation menu"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-warm-border bg-white text-ink-secondary"
            >
              {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {/* Mobile drawer */}
        {mobileMenuOpen && (
          <div className="border-t border-warm-border bg-white px-4 py-4 sm:hidden">
            <div className="flex flex-col gap-3">
              {showCart && (
                <Link
                  to={restaurantsHref}
                  onClick={() => setMobileMenuOpen(false)}
                  className="inline-flex items-center gap-2 rounded-lg px-2 py-2 text-sm font-semibold text-ink-primary hover:bg-warm-muted"
                >
                  <Store className="h-4 w-4 text-brand-orange" />
                  <span>Restaurants</span>
                </Link>
              )}
              {isCustomer && (
                <>
                  <Link
                    to="/customer/orders"
                    onClick={() => setMobileMenuOpen(false)}
                    className="inline-flex items-center gap-2 rounded-lg px-2 py-2 text-sm font-semibold text-ink-primary hover:bg-warm-muted"
                  >
                    <ReceiptText className="h-4 w-4 text-brand-purple" />
                    <span>Orders</span>
                  </Link>
                  <Link
                    to="/customer/support"
                    onClick={() => setMobileMenuOpen(false)}
                    className="inline-flex items-center gap-2 rounded-lg px-2 py-2 text-sm font-semibold text-ink-primary hover:bg-warm-muted"
                  >
                    <Sparkles className="h-4 w-4 text-brand-coral" />
                    <span>AI Support</span>
                  </Link>
                </>
              )}
              {user ? (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <RoleBadge role={user.role} />
                    <span className="truncate text-xs font-medium text-ink-secondary">{user.email}</span>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-full"
                    onClick={handleLogout}
                    leftIcon={<LogOut className="h-3.5 w-3.5" />}
                  >
                    Sign out
                  </Button>
                </>
              ) : (
                <div className="flex flex-col gap-2 pt-1">
                  <Link to="/login" onClick={() => setMobileMenuOpen(false)}>
                    <Button
                      variant="outline"
                      size="sm"
                      className="w-full"
                      leftIcon={<LogIn className="h-3.5 w-3.5" />}
                    >
                      Sign in
                    </Button>
                  </Link>
                  <Link to="/register" onClick={() => setMobileMenuOpen(false)}>
                    <Button
                      variant="primary"
                      size="sm"
                      className="w-full"
                      leftIcon={<UserPlus className="h-3.5 w-3.5" />}
                    >
                      Sign up
                    </Button>
                  </Link>
                </div>
              )}
            </div>
          </div>
        )}
      </header>

      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        <Outlet />
      </main>

      {showCart && <CartDrawer />}
    </div>
  );
}
