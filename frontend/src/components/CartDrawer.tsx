import {
  AlertTriangle,
  Minus,
  Plus,
  ShoppingBag,
  Store,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { MAX_ITEM_QUANTITY } from '../context/CartContext';
import { useAuth } from '../hooks/useAuth';
import { useCart } from '../hooks/useCart';
import { formatCurrency } from '../utils/format';
import { Badge, Button, EmptyState } from './ui';

export function CartDrawer() {
  const { user } = useAuth();
  const isCustomer = user?.role === 'CUSTOMER';
  const homeHref = isCustomer ? '/customer' : '/';
  const restaurantHref = (id: string) =>
    isCustomer ? `/customer/restaurants/${id}` : `/restaurants/${id}`;

  const {
    cart,
    itemCount,
    subtotal,
    hasUnavailableItems,
    isDrawerOpen,
    closeDrawer,
    updateQuantity,
    removeItem,
    removeUnavailableItems,
    clearCart,
  } = useCart();

  useEffect(() => {
    if (!isDrawerOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeDrawer();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isDrawerOpen, closeDrawer]);

  if (!isDrawerOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="Shopping cart">
      <div
        className="fixed inset-0 bg-ink-primary/40 backdrop-blur-[2px] transition-opacity"
        onClick={closeDrawer}
      />

      <aside className="animate-drawer-in relative z-10 flex h-full w-full max-w-md flex-col bg-warm-canvas shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-warm-border bg-white px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-orange-soft text-brand-orange">
              <ShoppingBag className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-base font-extrabold text-ink-primary">Your Cart</h2>
              <p className="text-xs font-medium text-ink-secondary">
                {itemCount} {itemCount === 1 ? 'item' : 'items'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={closeDrawer}
            aria-label="Close cart"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-warm-border bg-white text-ink-secondary transition hover:border-brand-orange/40 hover:text-ink-primary"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {cart.items.length === 0 || !cart.restaurant ? (
            <EmptyState
              icon={<ShoppingBag className="h-7 w-7" />}
              title="Your cart is empty"
              description="Browse restaurants and add available menu items to start building your order."
              accentClassName="bg-brand-orange-soft text-brand-orange"
              action={
                <Link to={homeHref} onClick={closeDrawer}>
                  <Button variant="primary" size="sm">
                    Browse restaurants
                  </Button>
                </Link>
              }
            />
          ) : (
            <div className="space-y-4">
              {/* Restaurant grouping header */}
              <div className="flex items-center justify-between gap-3 rounded-card border border-warm-border bg-white px-4 py-3 shadow-card">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-purple-soft text-brand-purple">
                    <Store className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
                      Ordering from
                    </p>
                    <Link
                      to={restaurantHref(cart.restaurant.id)}
                      onClick={closeDrawer}
                      className="block truncate text-sm font-bold text-ink-primary hover:text-brand-orange"
                    >
                      {cart.restaurant.name}
                    </Link>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={clearCart}
                  className="shrink-0 text-xs font-semibold text-rose-600 transition hover:text-rose-700"
                >
                  Clear all
                </button>
              </div>

              {/* Unavailable items alert */}
              {hasUnavailableItems && (
                <div className="flex items-start gap-3 rounded-control border border-amber-200 bg-amber-50 p-3.5 text-amber-900">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <div className="flex-1 text-xs">
                    <p className="font-bold">Some items are no longer available</p>
                    <p className="mt-0.5 text-amber-800">
                      Unavailable items are excluded from the subtotal. Remove them to keep your cart
                      up to date.
                    </p>
                    <button
                      type="button"
                      onClick={removeUnavailableItems}
                      className="mt-2 font-bold underline hover:text-amber-950"
                    >
                      Remove unavailable items
                    </button>
                  </div>
                </div>
              )}

              {/* Line items */}
              <ul className="space-y-3">
                {cart.items.map((item) => {
                  const isAtMax = item.quantity >= MAX_ITEM_QUANTITY;
                  return (
                    <li
                      key={item.menuItemId}
                      className={`rounded-card border bg-white p-4 shadow-card transition ${
                        item.unavailable ? 'border-amber-200 bg-amber-50/40' : 'border-warm-border'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p
                              className={`text-sm font-bold ${
                                item.unavailable
                                  ? 'text-ink-muted line-through'
                                  : 'text-ink-primary'
                              }`}
                            >
                              {item.name}
                            </p>
                            {item.unavailable && <Badge variant="amber">Unavailable</Badge>}
                          </div>
                          <p className="mt-0.5 text-xs font-medium text-ink-secondary">
                            {formatCurrency(item.price)} each
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() => removeItem(item.menuItemId)}
                          aria-label={`Remove ${item.name}`}
                          className="rounded-lg p-1.5 text-ink-muted transition hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>

                      <div className="mt-3 flex items-center justify-between">
                        <div className="inline-flex items-center gap-1 rounded-lg border border-warm-border bg-warm-muted p-0.5">
                          <button
                            type="button"
                            onClick={() => updateQuantity(item.menuItemId, item.quantity - 1)}
                            aria-label={`Decrease quantity of ${item.name}`}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-white text-ink-primary shadow-sm transition hover:bg-brand-orange-soft hover:text-brand-orange"
                          >
                            <Minus className="h-3.5 w-3.5" />
                          </button>
                          <span className="min-w-[2rem] text-center text-sm font-bold text-ink-primary">
                            {item.quantity}
                          </span>
                          <button
                            type="button"
                            disabled={Boolean(item.unavailable) || isAtMax}
                            onClick={() => updateQuantity(item.menuItemId, item.quantity + 1)}
                            aria-label={`Increase quantity of ${item.name}`}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-white text-ink-primary shadow-sm transition hover:bg-brand-orange-soft hover:text-brand-orange disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </div>

                        <span
                          className={`text-sm font-extrabold ${
                            item.unavailable ? 'text-ink-muted line-through' : 'text-ink-primary'
                          }`}
                        >
                          {formatCurrency(item.price * item.quantity)}
                        </span>
                      </div>

                      {!item.unavailable && isAtMax && (
                        <p className="mt-2 text-[11px] font-semibold text-amber-700">
                          Maximum {MAX_ITEM_QUANTITY} per item
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>

        {/* Footer */}
        {cart.items.length > 0 && cart.restaurant && (
          <div className="border-t border-warm-border bg-white px-5 py-4">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-ink-secondary">Estimated subtotal</span>
              <span className="text-lg font-extrabold text-ink-primary">
                {formatCurrency(subtotal)}
              </span>
            </div>
            <p className="mt-1.5 text-xs text-ink-muted">
              Preview only — the backend calculates the authoritative order total from live menu
              prices.
            </p>
            <div className="mt-3">
              {hasUnavailableItems ? (
                <div className="rounded-control border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-center text-xs font-semibold text-amber-800">
                  Remove unavailable items to proceed to checkout.
                </div>
              ) : user ? (
                <Link to="/customer/checkout" onClick={closeDrawer} className="block">
                  <Button variant="primary" size="md" className="w-full">
                    Proceed to checkout
                  </Button>
                </Link>
              ) : (
                <div className="space-y-2">
                  <Link
                    to="/login?next=%2Fcustomer%2Fcheckout"
                    onClick={closeDrawer}
                    className="block"
                  >
                    <Button variant="primary" size="md" className="w-full">
                      Sign in to checkout
                    </Button>
                  </Link>
                  <p className="text-center text-xs font-medium text-ink-muted">
                    Your cart stays saved when you sign in.
                  </p>
                </div>
              )}
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}
