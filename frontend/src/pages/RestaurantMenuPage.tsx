import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  MapPin,
  Minus,
  Plus,
  RefreshCw,
  ShoppingBag,
  Store,
  UtensilsCrossed,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { SwitchRestaurantModal } from '../components/SwitchRestaurantModal';
import { Badge, Button, Card, EmptyState, LoadingSpinner } from '../components/ui';
import { MAX_ITEM_QUANTITY } from '../context/CartContext';
import { useAuth } from '../hooks/useAuth';
import { useCart } from '../hooks/useCart';
import { extractApiErrorMessage } from '../services/api';
import { fetchRestaurantById, fetchRestaurantMenu } from '../services/restaurants';
import { MenuItem, PublicRestaurant } from '../types/restaurant';
import { formatCoordinates, formatCurrency } from '../utils/format';

function MenuItemImage({ src, alt }: { src: string | null; alt: string }) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-2xl bg-brand-orange-soft text-brand-orange sm:h-28 sm:w-28">
        <UtensilsCrossed className="h-7 w-7" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className="h-24 w-24 shrink-0 rounded-2xl object-cover ring-1 ring-warm-border transition-transform duration-500 ease-brand group-hover:scale-105 sm:h-28 sm:w-28"
    />
  );
}

export function RestaurantMenuPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const homeHref = user?.role === 'CUSTOMER' ? '/customer' : '/';
  const {
    cart,
    itemCount,
    openDrawer,
    getItemQuantity,
    addItem,
    replaceCartWithItem,
    updateQuantity,
    removeUnavailableItems,
    reconcileMenuAvailability,
  } = useCart();

  const [restaurant, setRestaurant] = useState<PublicRestaurant | null>(null);
  const [items, setItems] = useState<MenuItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [pendingSwitchItem, setPendingSwitchItem] = useState<MenuItem | null>(null);

  const loadData = useCallback(
    async (isRefresh = false) => {
      if (!id) {
        setError('Invalid restaurant ID.');
        setLoading(false);
        return;
      }

      if (isRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);
      setFeedback(null);

      try {
        const [restaurantData, menuData] = await Promise.all([
          fetchRestaurantById(id),
          fetchRestaurantMenu(id),
        ]);
        setRestaurant(restaurantData);
        setItems(menuData.items);
        reconcileMenuAvailability(restaurantData.id, menuData.items);
      } catch (err) {
        setError(extractApiErrorMessage(err));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [id, reconcileMenuAvailability]
  );

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  const unavailableCartItemsForThisRestaurant =
    restaurant && cart.restaurant?.id === restaurant.id
      ? cart.items.filter((entry) => entry.unavailable)
      : [];

  const handleAdd = (item: MenuItem) => {
    if (!restaurant) return;
    setFeedback(null);

    const result = addItem(restaurant, item);
    if (!result.ok) {
      if (result.reason === 'RESTAURANT_MISMATCH') {
        setPendingSwitchItem(item);
      } else if (result.reason === 'MAX_QUANTITY') {
        setFeedback(`Maximum quantity of ${MAX_ITEM_QUANTITY} reached for ${item.name}.`);
      } else if (result.reason === 'UNAVAILABLE') {
        setFeedback(`${item.name} is currently unavailable.`);
      }
    }
  };

  const handleConfirmSwitch = () => {
    if (!restaurant || !pendingSwitchItem) return;
    replaceCartWithItem(restaurant, pendingSwitchItem);
    setPendingSwitchItem(null);
    openDrawer();
  };

  if (loading) {
    return (
      <div className="flex min-h-[320px] items-center justify-center rounded-card border border-warm-border bg-white shadow-card">
        <LoadingSpinner label="Loading restaurant menu..." />
      </div>
    );
  }

  if (error || !restaurant) {
    return (
      <div className="space-y-4">
        <Link
          to={homeHref}
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink-secondary transition hover:text-brand-orange"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to restaurants
        </Link>
        <Card className="border-rose-200 bg-rose-50/70">
          <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
              <div>
                <h1 className="text-base font-bold text-rose-900">Could not load restaurant</h1>
                <p className="mt-0.5 text-sm text-rose-700">{error ?? 'Restaurant not found.'}</p>
              </div>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void loadData(false)}
              leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
            >
              Try again
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="animate-page-in space-y-6">
      <Link
        to={homeHref}
        className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink-secondary transition hover:text-brand-orange"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to restaurants
      </Link>

      {/* Restaurant header with optional cover image */}
      <div className="overflow-hidden rounded-card border border-warm-border bg-white shadow-card">
        {restaurant.coverImageUrl && (
          <div className="relative h-44 w-full overflow-hidden sm:h-52">
            <img
              src={restaurant.coverImageUrl}
              alt={restaurant.name}
              className="h-full w-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/55 via-black/15 to-transparent" />
          </div>
        )}
        <div className="p-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-4">
              <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-brand-gradient text-white shadow-sm">
                <Store className="h-7 w-7" />
              </span>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-2xl font-extrabold tracking-tight text-ink-primary sm:text-3xl">
                    {restaurant.name}
                  </h1>
                  <Badge variant="orange">Live menu</Badge>
                </div>
                <p className="mt-1.5 inline-flex items-center gap-1.5 text-sm font-medium text-ink-secondary">
                  <MapPin className="h-4 w-4 text-brand-coral" />
                  <span>Location: {formatCoordinates(restaurant.lat, restaurant.lng)}</span>
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <Button
                variant="ghost"
                size="sm"
                loading={refreshing}
                onClick={() => void loadData(true)}
                leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
              >
                Refresh menu
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={openDrawer}
                leftIcon={<ShoppingBag className="h-4 w-4" />}
              >
                View cart ({itemCount})
              </Button>
            </div>
          </div>
        </div>
      </div>

      {/* Inline feedback / unavailable alerts */}
      {feedback && (
        <div className="flex items-center gap-2.5 rounded-control border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
          <span>{feedback}</span>
        </div>
      )}

      {unavailableCartItemsForThisRestaurant.length > 0 && (
        <div className="flex flex-col items-start gap-3 rounded-control border border-amber-200 bg-amber-50 p-4 text-amber-900 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5 text-sm">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <div>
              <p className="font-bold">Cart updated after menu refresh</p>
              <p className="mt-0.5 text-amber-800">
                {unavailableCartItemsForThisRestaurant.map((i) => i.name).join(', ')}{' '}
                {unavailableCartItemsForThisRestaurant.length === 1 ? 'is' : 'are'} no longer
                available.
              </p>
            </div>
          </div>
          <Button variant="outline" size="sm" onClick={removeUnavailableItems}>
            Remove unavailable
          </Button>
        </div>
      )}

      {/* Menu section */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-extrabold tracking-tight text-ink-primary">Menu</h2>
          <span className="text-xs font-semibold text-ink-secondary">
            {items.length} available {items.length === 1 ? 'item' : 'items'}
          </span>
        </div>

        {items.length === 0 ? (
          <EmptyState
            icon={<UtensilsCrossed className="h-7 w-7" />}
            title="No menu items available right now"
            description="This restaurant currently has no available items on its menu. Try refreshing later."
            accentClassName="bg-brand-orange-soft text-brand-orange"
          />
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {items.map((item) => {
              const qty = getItemQuantity(item.id);
              const isAtMax = qty >= MAX_ITEM_QUANTITY;

              return (
                <Card
                  key={item.id}
                  interactive
                  className="group flex h-full items-stretch gap-4 overflow-hidden border-warm-border transition-transform duration-300 ease-brand hover:-translate-y-0.5"
                >
                  <MenuItemImage src={item.imageUrl} alt={item.name} />

                  <div className="flex min-w-0 flex-1 flex-col justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <h3 className="text-base font-extrabold text-ink-primary">{item.name}</h3>
                        {!item.isAvailable && <Badge variant="amber">Unavailable</Badge>}
                      </div>
                      {item.description && (
                        <p className="mt-1 line-clamp-2 text-sm text-ink-secondary">
                          {item.description}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <span className="text-base font-extrabold text-ink-primary">
                        {formatCurrency(item.price)}
                      </span>

                      {!item.isAvailable ? (
                        <Button variant="outline" size="sm" disabled>
                          Unavailable
                        </Button>
                      ) : qty > 0 ? (
                        <div className="flex items-center gap-2">
                          <div className="inline-flex items-center gap-1 rounded-lg border border-brand-orange/30 bg-brand-orange-soft/60 p-0.5">
                            <button
                              type="button"
                              onClick={() => updateQuantity(item.id, qty - 1)}
                              aria-label={`Decrease quantity of ${item.name}`}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-white text-brand-orange shadow-sm transition hover:bg-brand-orange hover:text-white"
                            >
                              <Minus className="h-3.5 w-3.5" />
                            </button>
                            <span className="min-w-[2rem] text-center text-sm font-extrabold text-ink-primary">
                              {qty}
                            </span>
                            <button
                              type="button"
                              disabled={isAtMax}
                              onClick={() => handleAdd(item)}
                              aria-label={`Increase quantity of ${item.name}`}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-white text-brand-orange shadow-sm transition hover:bg-brand-orange hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      ) : (
                        <Button
                          variant="primary"
                          size="sm"
                          onClick={() => handleAdd(item)}
                          leftIcon={<Plus className="h-3.5 w-3.5" />}
                        >
                          Add to cart
                        </Button>
                      )}
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </section>

      {pendingSwitchItem && cart.restaurant && (
        <SwitchRestaurantModal
          currentRestaurantName={cart.restaurant.name}
          nextRestaurantName={restaurant.name}
          pendingItemName={pendingSwitchItem.name}
          onCancel={() => setPendingSwitchItem(null)}
          onConfirmReplace={handleConfirmSwitch}
        />
      )}
    </div>
  );
}
