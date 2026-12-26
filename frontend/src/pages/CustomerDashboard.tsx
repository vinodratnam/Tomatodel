import {
  AlertCircle,
  ArrowRight,
  Check,
  LocateFixed,
  Map as MapIcon,
  MapPin,
  Plus,
  RefreshCw,
  Search,
  ShoppingBag,
  Sparkles,
  Store,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { InteractiveMap, isValidCoordinate, MapMarkerItem } from '../components/map/InteractiveMap';
import { SwitchRestaurantModal } from '../components/SwitchRestaurantModal';
import { Badge, Button, Card, EmptyState, Input } from '../components/ui';
import { useAuth } from '../hooks/useAuth';
import { useCart } from '../hooks/useCart';
import { extractApiErrorMessage } from '../services/api';
import { fetchRestaurantMenu, fetchRestaurants } from '../services/restaurants';
import { MenuItem, PublicRestaurant } from '../types/restaurant';
import { formatCoordinates, formatCurrency } from '../utils/format';

const PAGE_LIMIT = 50;

interface PopularDish {
  item: MenuItem;
  restaurant: PublicRestaurant;
}

function RestaurantCoverImage({
  src,
  alt,
}: {
  src: string | null;
  alt: string;
}) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div className="flex aspect-[16/9] w-full items-center justify-center bg-gradient-to-br from-brand-orange-soft via-brand-coral-soft to-brand-purple-soft text-brand-orange">
        <Store className="h-10 w-10 opacity-80" />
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
      className="aspect-[16/9] w-full object-cover transition-transform duration-500 ease-brand group-hover:scale-105"
    />
  );
}

function RestaurantThumb({ src, alt }: { src: string | null; alt: string }) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border-2 border-white bg-brand-gradient text-white shadow-md">
        <Store className="h-5 w-5" />
      </span>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className="h-11 w-11 shrink-0 rounded-xl border-2 border-white object-cover shadow-md"
    />
  );
}

function DishImage({ src, alt }: { src: string | null; alt: string }) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div className="flex aspect-[4/3] w-full items-center justify-center bg-brand-orange-soft text-brand-orange">
        <UtensilsCrossed className="h-8 w-8 opacity-80" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      decoding="async"
      onError={() => setFailed(true)}
      className="aspect-[4/3] w-full object-cover transition-transform duration-500 ease-brand group-hover:scale-105"
    />
  );
}

function RestaurantCardSkeleton() {
  return (
    <div className="overflow-hidden rounded-card border border-warm-border bg-white shadow-card">
      <div className="aspect-[16/9] w-full animate-pulse bg-warm-muted" />
      <div className="space-y-3 p-5">
        <div className="h-5 w-2/3 animate-pulse rounded-md bg-warm-muted" />
        <div className="h-3.5 w-1/2 animate-pulse rounded-md bg-warm-muted" />
        <div className="h-8 w-full animate-pulse rounded-lg bg-warm-muted" />
      </div>
    </div>
  );
}

export function CustomerDashboard() {
  const { user } = useAuth();
  const isCustomer = user?.role === 'CUSTOMER';
  const restaurantPath = (id: string) =>
    isCustomer ? `/customer/restaurants/${id}` : `/restaurants/${id}`;
  const { cart, itemCount, openDrawer, addItem, replaceCartWithItem } = useCart();

  const [restaurants, setRestaurants] = useState<PublicRestaurant[]>([]);
  const [availableAreas, setAvailableAreas] = useState<string[]>([]);
  const [availableCuisines, setAvailableCuisines] = useState<string[]>([]);
  const [selectedArea, setSelectedArea] = useState('');
  const [selectedCuisine, setSelectedCuisine] = useState('');
  const [userCoords, setUserCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [locationStatus, setLocationStatus] = useState<
    'idle' | 'loading' | 'active' | 'denied' | 'unavailable'
  >('idle');
  const [popularDishes, setPopularDishes] = useState<PopularDish[]>([]);
  const [popularLoading, setPopularLoading] = useState(false);
  const [popularLoadedOnce, setPopularLoadedOnce] = useState(false);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [showMap, setShowMap] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [recentlyAddedId, setRecentlyAddedId] = useState<string | null>(null);
  const [pendingSwitch, setPendingSwitch] = useState<PopularDish | null>(null);

  const loadPopularDishes = useCallback(async (list: PublicRestaurant[]) => {
    const candidates = list.slice(0, 8);
    if (candidates.length === 0) {
      setPopularDishes([]);
      return;
    }

    setPopularLoading(true);
    try {
      const menus = await Promise.all(
        candidates.map(async (restaurant) => {
          try {
            const menu = await fetchRestaurantMenu(restaurant.id);
            return menu.items.slice(0, 1).map((item) => ({ item, restaurant }));
          } catch {
            return [];
          }
        })
      );
      const uniqueDishes: PopularDish[] = [];
      const seenItemIds = new Set<string>();
      for (const entry of menus.flat()) {
        if (!seenItemIds.has(entry.item.id)) {
          seenItemIds.add(entry.item.id);
          uniqueDishes.push(entry);
        }
        if (uniqueDishes.length >= 8) break;
      }
      setPopularDishes(uniqueDishes);
    } finally {
      setPopularLoading(false);
    }
  }, []);

  const loadRestaurants = useCallback(
    async (offset = 0, append = false) => {
      if (append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
      }
      setError(null);

      try {
        const data = await fetchRestaurants({
          limit: PAGE_LIMIT,
          offset,
          area: selectedArea || undefined,
          cuisine: selectedCuisine || undefined,
          lat: userCoords?.lat,
          lng: userCoords?.lng,
        });
        setTotal(data.total);
        if (data.filters) {
          setAvailableAreas(data.filters.areas);
          setAvailableCuisines(data.filters.cuisines);
        }
        setRestaurants((prev) => {
          if (!append) return data.restaurants;
          const seen = new Set(prev.map((r) => r.id));
          const merged = [...prev];
          for (const restaurant of data.restaurants) {
            if (!seen.has(restaurant.id)) {
              seen.add(restaurant.id);
              merged.push(restaurant);
            }
          }
          return merged;
        });
        if (!append && !popularLoadedOnce && !selectedArea && !selectedCuisine && !userCoords) {
          setPopularLoadedOnce(true);
          void loadPopularDishes(data.restaurants);
        }
      } catch (err) {
        setError(extractApiErrorMessage(err));
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [loadPopularDishes, popularLoadedOnce, selectedArea, selectedCuisine, userCoords]
  );

  useEffect(() => {
    void loadRestaurants(0, false);
  }, [loadRestaurants]);

  const handleUseMyLocation = () => {
    if (userCoords) {
      setUserCoords(null);
      setLocationStatus('idle');
      return;
    }
    if (!('geolocation' in navigator)) {
      setLocationStatus('unavailable');
      return;
    }
    setLocationStatus('loading');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setUserCoords({
          lat: Number(position.coords.latitude.toFixed(6)),
          lng: Number(position.coords.longitude.toFixed(6)),
        });
        setLocationStatus('active');
      },
      () => {
        setLocationStatus('denied');
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 }
    );
  };

  const hasActiveFilters = Boolean(search.trim() || selectedArea || selectedCuisine || userCoords);

  const handleClearFilters = () => {
    setSearch('');
    setSelectedArea('');
    setSelectedCuisine('');
    setUserCoords(null);
    setLocationStatus('idle');
  };

  const filteredRestaurants = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return restaurants;
    return restaurants.filter((restaurant) => restaurant.name.toLowerCase().includes(query));
  }, [restaurants, search]);

  const hasMore = restaurants.length < total;

  const handleQuickAdd = (dish: PopularDish) => {
    const result = addItem(dish.restaurant, dish.item);
    if (!result.ok) {
      if (result.reason === 'RESTAURANT_MISMATCH') {
        setPendingSwitch(dish);
      }
      return;
    }
    setRecentlyAddedId(dish.item.id);
    window.setTimeout(() => {
      setRecentlyAddedId((prev) => (prev === dish.item.id ? null : prev));
    }, 1100);
  };

  return (
    <div className="animate-page-in space-y-10">
      {/* Coral / Red Gradient Hero Section */}
      <section className="bg-hero-coral relative overflow-hidden rounded-[1.75rem] px-6 py-8 text-white shadow-card-hover sm:px-10 sm:py-12">
        <div className="pointer-events-none absolute -right-20 -top-20 h-72 w-72 rounded-full bg-white/15 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 left-12 h-64 w-64 rounded-full bg-orange-300/25 blur-3xl" />

        <div className="relative z-10 grid grid-cols-1 items-center gap-8 lg:grid-cols-12">
          <div className="space-y-5 lg:col-span-7">
            <div className="inline-flex items-center gap-2 rounded-full border border-white/25 bg-white/15 px-3.5 py-1.5 text-xs font-bold tracking-wide backdrop-blur-sm">
              <Sparkles className="h-3.5 w-3.5" />
              <span>Fresh from Hyderabad&apos;s best kitchens</span>
            </div>

            <h1 className="font-display text-3xl font-extrabold leading-[1.1] tracking-tight sm:text-5xl">
              {user?.customer?.name ? (
                <>Craving something great, {user.customer.name}?</>
              ) : (
                <>
                  Hyderabad&apos;s favorite dishes,
                  <span className="block text-orange-100">delivered live.</span>
                </>
              )}
            </h1>

            <p className="max-w-xl text-sm leading-relaxed text-white/90 sm:text-base">
              Browse real restaurant menus without signing up, build your cart, and follow every
              order in real time with live rider tracking.
            </p>

            <div className="flex flex-col gap-3 pt-1 sm:flex-row sm:items-center">
              <div className="w-full sm:max-w-md">
                <Input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search restaurants by name..."
                  aria-label="Search restaurants by name"
                  leftIcon={<Search className="h-4 w-4 text-ink-muted" />}
                  className="border-white/20 bg-white text-ink-primary shadow-md"
                />
              </div>

              <button
                type="button"
                onClick={openDrawer}
                className="inline-flex h-[42px] shrink-0 items-center justify-center gap-2 rounded-control bg-white px-4 text-sm font-bold text-[#dd2476] shadow-md transition hover:scale-[1.02] hover:bg-orange-50 active:scale-[0.98]"
              >
                <ShoppingBag className="h-4 w-4" />
                <span>Cart ({itemCount})</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1 text-xs font-semibold text-white/95">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 backdrop-blur-sm">
                <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-300" />
                Live menus
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 backdrop-blur-sm">
                <MapPin className="h-3.5 w-3.5 text-orange-100" />
                Real-time rider tracking
              </span>
              {!user && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 backdrop-blur-sm">
                  <ShoppingBag className="h-3.5 w-3.5 text-orange-100" />
                  Sign in only at checkout
                </span>
              )}
            </div>
          </div>

          <div className="lg:col-span-5">
            <div className="animate-float-slow relative mx-auto max-w-md lg:max-w-none">
              <div className="overflow-hidden rounded-[1.5rem] border-4 border-white/30 bg-white/10 shadow-2xl">
                <img
                  src="/images/hero-feast.jpg"
                  alt="Curated spread of fresh Hyderabadi biryani, naan, paneer tikka, and curries"
                  className="aspect-[16/10] w-full object-cover transition-transform duration-700 ease-brand hover:scale-105"
                />
              </div>
              <div className="absolute -bottom-3 left-4 hidden items-center gap-2 rounded-full border border-warm-border bg-white px-3.5 py-1.5 text-xs font-bold text-ink-primary shadow-lg sm:inline-flex">
                <Store className="h-3.5 w-3.5 text-brand-orange" />
                <span>{total > 0 ? `${total} restaurants available` : 'Explore local restaurants'}</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Popular Dishes Section (sourced from real menu items) */}
      {!search.trim() && (popularLoading || popularDishes.length > 0) && (
        <section className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-xl font-extrabold tracking-tight text-ink-primary sm:text-2xl">
                Popular Dishes
              </h2>
              <p className="text-xs font-medium text-ink-secondary sm:text-sm">
                Live picks pulled straight from available restaurant menus
              </p>
            </div>
            <Badge variant="coral" className="shrink-0 whitespace-nowrap">
              Live menus
            </Badge>
          </div>

          {popularLoading ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <div
                  key={i}
                  className="overflow-hidden rounded-card border border-warm-border bg-white shadow-card"
                >
                  <div className="aspect-[4/3] w-full animate-pulse bg-warm-muted" />
                  <div className="space-y-2 p-4">
                    <div className="h-4 w-3/4 animate-pulse rounded bg-warm-muted" />
                    <div className="h-3 w-1/2 animate-pulse rounded bg-warm-muted" />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {popularDishes.map((dish) => {
                const isAdded = recentlyAddedId === dish.item.id;
                return (
                  <Card
                    key={dish.item.id}
                    interactive
                    className="group flex flex-col overflow-hidden p-0 transition-transform duration-300 ease-brand hover:-translate-y-0.5"
                  >
                    <Link
                      to={restaurantPath(dish.restaurant.id)}
                      className="block overflow-hidden"
                    >
                      <DishImage src={dish.item.imageUrl} alt={dish.item.name} />
                    </Link>

                    <div className="flex flex-1 flex-col justify-between gap-3 p-4">
                      <div>
                        <Link
                          to={restaurantPath(dish.restaurant.id)}
                          className="line-clamp-1 text-sm font-extrabold text-ink-primary transition hover:text-brand-orange"
                        >
                          {dish.item.name}
                        </Link>
                        <p className="mt-0.5 truncate text-xs font-medium text-ink-muted">
                          {dish.restaurant.name}
                        </p>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-extrabold text-ink-primary">
                          {formatCurrency(dish.item.price)}
                        </span>
                        <Button
                          variant={isAdded ? 'secondary' : 'primary'}
                          size="sm"
                          onClick={() => handleQuickAdd(dish)}
                          className={isAdded ? 'animate-pop' : ''}
                          leftIcon={
                            isAdded ? (
                              <Check className="h-3.5 w-3.5" />
                            ) : (
                              <Plus className="h-3.5 w-3.5" />
                            )
                          }
                        >
                          {isAdded ? 'Added' : 'Add'}
                        </Button>
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Restaurants Grid Section */}
      <section className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-xl font-extrabold tracking-tight text-ink-primary sm:text-2xl">
              {userCoords ? 'Nearby Restaurants' : 'Restaurants'}
            </h2>
            {!loading && !error && (
              <p className="text-xs font-semibold text-ink-secondary">
                Showing {filteredRestaurants.length} of {total}{' '}
                {total === 1 ? 'restaurant' : 'restaurants'}
                {selectedArea ? ` in ${selectedArea}` : ''}
                {selectedCuisine ? ` · ${selectedCuisine}` : ''}
                {userCoords ? ' · sorted nearest first' : ''}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant={showMap ? 'primary' : 'outline'}
              size="sm"
              onClick={() => setShowMap((v) => !v)}
              leftIcon={<MapIcon className="h-3.5 w-3.5" />}
            >
              {showMap ? 'Hide map' : 'Show map'}
            </Button>
            {hasActiveFilters && (
              <Button
                variant="ghost"
                size="sm"
                onClick={handleClearFilters}
                leftIcon={<X className="h-3.5 w-3.5" />}
              >
                Clear filters
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void loadRestaurants(0, false)}
              leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
            >
              Refresh
            </Button>
          </div>
        </div>

        {/* Discovery Filter Bar: Near Me + Hyderabad Area Selector + Cuisine Chips */}
        <div className="space-y-3 rounded-card border border-warm-border bg-white p-4 shadow-card">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant={userCoords ? 'primary' : 'outline'}
                size="sm"
                loading={locationStatus === 'loading'}
                onClick={handleUseMyLocation}
                leftIcon={<LocateFixed className="h-3.5 w-3.5" />}
              >
                {userCoords ? 'Near me active' : 'Use my location'}
              </Button>

              {availableAreas.length > 0 && (
                <select
                  aria-label="Filter by Hyderabad area"
                  value={selectedArea}
                  onChange={(e) => setSelectedArea(e.target.value)}
                  className="h-9 rounded-control border border-warm-border bg-warm-canvas px-3 text-xs font-semibold text-ink-primary focus:border-brand-orange focus:outline-none focus:ring-2 focus:ring-brand-orange/20"
                >
                  <option value="">All Hyderabad areas</option>
                  {availableAreas.map((area) => (
                    <option key={area} value={area}>
                      {area}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {locationStatus === 'denied' && (
              <p className="text-xs font-medium text-amber-700">
                Location access denied — showing all restaurants. Select an area to narrow down.
              </p>
            )}
            {locationStatus === 'unavailable' && (
              <p className="text-xs font-medium text-amber-700">
                Location unavailable in this browser — select a Hyderabad area instead.
              </p>
            )}
          </div>

          {availableCuisines.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setSelectedCuisine('')}
                className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition ${
                  selectedCuisine === ''
                    ? 'bg-brand-orange text-white shadow-sm'
                    : 'border border-warm-border bg-warm-canvas text-ink-secondary hover:border-brand-orange/40 hover:text-ink-primary'
                }`}
              >
                All cuisines
              </button>
              {availableCuisines.map((cuisine) => {
                const active = selectedCuisine === cuisine;
                return (
                  <button
                    key={cuisine}
                    type="button"
                    onClick={() => setSelectedCuisine(active ? '' : cuisine)}
                    className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition ${
                      active
                        ? 'bg-brand-orange text-white shadow-sm'
                        : 'border border-warm-border bg-warm-canvas text-ink-secondary hover:border-brand-orange/40 hover:text-ink-primary'
                    }`}
                  >
                    {cuisine}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Interactive Map View of Filtered Restaurants */}
        {showMap && !loading && !error && (
          <Card className="p-3 sm:p-4">
            <InteractiveMap
              ariaLabel="Hyderabad restaurants map"
              heightClassName="h-64 sm:h-80"
              emptyMessage="No restaurants with valid coordinates match your current filters."
              markers={
                filteredRestaurants
                  .filter((r) => isValidCoordinate(r.lat, r.lng))
                  .map(
                    (restaurant): MapMarkerItem => ({
                      id: restaurant.id,
                      kind: 'restaurant',
                      lat: restaurant.lat,
                      lng: restaurant.lng,
                      title: restaurant.name,
                      subtitle: restaurant.cuisine ?? undefined,
                      detail: [
                        restaurant.area ?? formatCoordinates(restaurant.lat, restaurant.lng),
                        restaurant.distanceKm !== undefined
                          ? `~${restaurant.distanceKm.toFixed(1)} km away`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(' · '),
                      actionLabel: 'View menu →',
                      actionHref: restaurantPath(restaurant.id),
                    })
                  )
              }
            />
          </Card>
        )}

        {loading ? (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <RestaurantCardSkeleton key={i} />
            ))}
          </div>
        ) : error ? (
          <Card className="border-rose-200 bg-rose-50/70">
            <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
                <div>
                  <h3 className="text-sm font-bold text-rose-900">Unable to load restaurants</h3>
                  <p className="mt-0.5 text-sm text-rose-700">{error}</p>
                </div>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void loadRestaurants(0, false)}
                leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
              >
                Try again
              </Button>
            </div>
          </Card>
        ) : restaurants.length === 0 ? (
          <EmptyState
            icon={<Store className="h-7 w-7" />}
            title="No restaurants available yet"
            description="There are currently no restaurants registered in the database. Once restaurants are added, they will appear here automatically."
            accentClassName="bg-brand-orange-soft text-brand-orange"
          />
        ) : filteredRestaurants.length === 0 ? (
          <EmptyState
            icon={<Search className="h-7 w-7" />}
            title="No matching restaurants"
            description={`No restaurants matched "${search.trim()}". Try another search term or clear your filter.`}
            accentClassName="bg-brand-purple-soft text-brand-purple"
            action={
              <Button variant="outline" size="sm" onClick={() => setSearch('')}>
                Clear search
              </Button>
            }
          />
        ) : (
          <>
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {filteredRestaurants.map((restaurant) => (
                <Link
                  key={restaurant.id}
                  to={restaurantPath(restaurant.id)}
                  className="group block rounded-card focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-orange focus-visible:ring-offset-2"
                >
                  <Card
                    interactive
                    className="flex h-full flex-col overflow-hidden border-warm-border p-0 transition-transform duration-300 ease-brand group-hover:-translate-y-1"
                  >
                    <div className="relative overflow-hidden">
                      <RestaurantCoverImage
                        src={restaurant.coverImageUrl}
                        alt={restaurant.name}
                      />
                      {restaurant.distanceKm !== undefined && (
                        <div className="absolute right-3 top-3">
                          <Badge variant="orange" className="bg-white/95 shadow-sm backdrop-blur-sm">
                            ~{restaurant.distanceKm.toFixed(1)} km away
                          </Badge>
                        </div>
                      )}
                    </div>

                    <div className="relative flex flex-1 flex-col justify-between gap-4 p-5 pt-4">
                      <div className="flex items-start gap-3">
                        <div className="-mt-9">
                          <RestaurantThumb
                            src={restaurant.logoImageUrl ?? restaurant.coverImageUrl}
                            alt={`${restaurant.name} thumbnail`}
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <h3 className="truncate text-lg font-extrabold tracking-tight text-ink-primary transition group-hover:text-brand-orange">
                            {restaurant.name}
                          </h3>
                          {restaurant.cuisine && (
                            <p className="mt-0.5 text-xs font-bold text-brand-purple">
                              {restaurant.cuisine}
                            </p>
                          )}
                          <p className="mt-1 inline-flex items-center gap-1.5 text-xs font-medium text-ink-secondary">
                            <MapPin className="h-3.5 w-3.5 shrink-0 text-brand-coral" />
                            <span>
                              {restaurant.area ?? formatCoordinates(restaurant.lat, restaurant.lng)}
                            </span>
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center justify-between border-t border-warm-border pt-3 text-sm font-bold text-brand-orange">
                        <span>View menu</span>
                        <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
                      </div>
                    </div>
                  </Card>
                </Link>
              ))}
            </div>

            {hasMore && !search.trim() && (
              <div className="flex justify-center pt-2">
                <Button
                  variant="outline"
                  loading={loadingMore}
                  onClick={() => void loadRestaurants(restaurants.length, true)}
                >
                  Load more restaurants
                </Button>
              </div>
            )}
          </>
        )}
      </section>

      {pendingSwitch && cart.restaurant && (
        <SwitchRestaurantModal
          currentRestaurantName={cart.restaurant.name}
          nextRestaurantName={pendingSwitch.restaurant.name}
          pendingItemName={pendingSwitch.item.name}
          onCancel={() => setPendingSwitch(null)}
          onConfirmReplace={() => {
            replaceCartWithItem(pendingSwitch.restaurant, pendingSwitch.item);
            setPendingSwitch(null);
            openDrawer();
          }}
        />
      )}
    </div>
  );
}
