import axios from 'axios';
import {
  AlertCircle,
  CheckCircle2,
  ChefHat,
  Clock,
  Edit3,
  MapPin,
  PackageCheck,
  Plus,
  Power,
  RefreshCw,
  Search,
  Store,
  Trash2,
  UtensilsCrossed,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { MenuItemModal } from '../components/MenuItemModal';
import { OrderStatusBadge, PaymentStatusBadge } from '../components/OrderStatusBadge';
import { Badge, Button, Card, EmptyState, Input, LoadingSpinner, PageHeader } from '../components/ui';
import { useAuth } from '../hooks/useAuth';
import { extractApiErrorMessage } from '../services/api';
import { fetchOrderById, fetchOrders, updateOrderStatus } from '../services/orders';
import {
  createOwnMenuItem,
  deactivateOwnMenuItem,
  fetchOwnRestaurantMenu,
  fetchRestaurantById,
  updateOwnMenuItem,
} from '../services/restaurants';
import { OrderResponse, OrderStatus } from '../types/order';
import { MenuItem, PublicRestaurant } from '../types/restaurant';
import { formatCoordinates, formatCurrency } from '../utils/format';

type TabKey = 'orders' | 'menu';
type StatusFilter = 'ALL' | OrderStatus;

const POLL_INTERVAL_MS = 10_000;

const STATUS_FILTERS: { key: StatusFilter; label: string }[] = [
  { key: 'ALL', label: 'All' },
  { key: 'PLACED', label: 'New / Placed' },
  { key: 'ACCEPTED', label: 'Preparing' },
  { key: 'READY', label: 'Ready' },
  { key: 'PICKED_UP', label: 'Picked up' },
  { key: 'DELIVERED', label: 'Completed' },
  { key: 'CANCELLED', label: 'Cancelled' },
];

export function RestaurantDashboard() {
  const { user } = useAuth();
  const restaurantId = user?.restaurant?.id;

  const [activeTab, setActiveTab] = useState<TabKey>('orders');
  const [restaurant, setRestaurant] = useState<PublicRestaurant | null>(null);
  const [orders, setOrders] = useState<OrderResponse[]>([]);
  const [ordersTotal, setOrdersTotal] = useState(0);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);

  const [loadingOrders, setLoadingOrders] = useState(true);
  const [loadingMenu, setLoadingMenu] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<MenuItem | null>(null);
  const [savingItem, setSavingItem] = useState(false);
  const [menuBusyId, setMenuBusyId] = useState<string | null>(null);

  const [toast, setToast] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const showToast = useCallback((kind: 'success' | 'error', text: string) => {
    setToast({ kind, text });
  }, []);

  const loadOrders = useCallback(
    async (silent = false) => {
      if (!silent) setLoadingOrders(true);
      try {
        const data = await fetchOrders({ limit: 50, offset: 0 });
        setOrders(data.orders);
        setOrdersTotal(data.total);
        setSelectedOrderId((prev) =>
          prev && data.orders.some((o) => o.id === prev) ? prev : data.orders[0]?.id ?? null
        );
      } catch (err) {
        if (!silent) {
          showToast('error', `Could not load orders: ${extractApiErrorMessage(err)}`);
        }
      } finally {
        if (!silent) setLoadingOrders(false);
      }
    },
    [showToast]
  );

  const loadMenu = useCallback(async () => {
    setLoadingMenu(true);
    try {
      const data = await fetchOwnRestaurantMenu();
      setMenuItems(data.items);
    } catch (err) {
      showToast('error', `Could not load menu: ${extractApiErrorMessage(err)}`);
    } finally {
      setLoadingMenu(false);
    }
  }, [showToast]);

  const loadAll = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        restaurantId
          ? fetchRestaurantById(restaurantId)
              .then(setRestaurant)
              .catch(() => {})
          : Promise.resolve(),
        loadOrders(false),
        loadMenu(),
      ]);
    } finally {
      setRefreshing(false);
    }
  }, [restaurantId, loadOrders, loadMenu]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Automatic polling for new incoming orders every 10 seconds
  useEffect(() => {
    const timer = window.setInterval(() => {
      void loadOrders(true);
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [loadOrders]);

  const handleTransition = async (order: OrderResponse, nextStatus: OrderStatus, reason?: string) => {
    if (actionLoadingId) return;
    setActionLoadingId(order.id);
    setToast(null);

    try {
      const updated = await updateOrderStatus(order.id, nextStatus, reason);
      const fresh = await fetchOrderById(updated.id).catch(() => updated);
      setOrders((prev) => prev.map((o) => (o.id === fresh.id ? fresh : o)));
      setSelectedOrderId(fresh.id);
      showToast(
        'success',
        nextStatus === 'READY'
          ? `Order #${order.id.slice(0, 8)} marked READY. Dispatch worker will assign a rider.`
          : nextStatus === 'ACCEPTED'
            ? `Order #${order.id.slice(0, 8)} accepted.`
            : `Order #${order.id.slice(0, 8)} cancelled.`
      );
    } catch (err) {
      if (axios.isAxiosError(err) && (err.response?.status === 409 || err.response?.status === 403)) {
        showToast('error', extractApiErrorMessage(err));
      } else {
        showToast('error', extractApiErrorMessage(err));
      }
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleSaveMenuItem = async (values: {
    name: string;
    description: string | null;
    price: number;
    imageUrl: string | null;
    isAvailable: boolean;
  }) => {
    setSavingItem(true);
    setToast(null);
    try {
      if (editingItem) {
        const updated = await updateOwnMenuItem(editingItem.id, values);
        setMenuItems((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
        showToast('success', `Updated "${updated.name}".`);
      } else {
        const created = await createOwnMenuItem(values);
        setMenuItems((prev) => [...prev, created].sort((a, b) => a.name.localeCompare(b.name)));
        showToast('success', `Added "${created.name}" to your menu.`);
      }
      setModalOpen(false);
      setEditingItem(null);
    } catch (err) {
      showToast('error', extractApiErrorMessage(err));
    } finally {
      setSavingItem(false);
    }
  };

  const handleToggleAvailability = async (item: MenuItem) => {
    setMenuBusyId(item.id);
    setToast(null);
    try {
      const updated = await updateOwnMenuItem(item.id, { isAvailable: !item.isAvailable });
      setMenuItems((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      showToast(
        'success',
        `"${updated.name}" is now ${updated.isAvailable ? 'available' : 'unavailable'}.`
      );
    } catch (err) {
      showToast('error', extractApiErrorMessage(err));
    } finally {
      setMenuBusyId(null);
    }
  };

  const handleDeactivateItem = async (item: MenuItem) => {
    setMenuBusyId(item.id);
    setToast(null);
    try {
      const res = await deactivateOwnMenuItem(item.id);
      setMenuItems((prev) => prev.map((m) => (m.id === res.item.id ? res.item : m)));
      showToast('success', `"${res.item.name}" deactivated (historical orders preserved).`);
    } catch (err) {
      showToast('error', extractApiErrorMessage(err));
    } finally {
      setMenuBusyId(null);
    }
  };

  const filteredOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return orders.filter((order) => {
      if (statusFilter !== 'ALL' && order.status !== statusFilter) return false;
      if (q && !order.id.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [orders, statusFilter, searchQuery]);

  const counts = useMemo(() => {
    const todayStr = new Date().toDateString();
    return {
      total: ordersTotal,
      today: orders.filter((o) => new Date(o.createdAt).toDateString() === todayStr).length,
      placed: orders.filter((o) => o.status === 'PLACED').length,
      accepted: orders.filter((o) => o.status === 'ACCEPTED').length,
      ready: orders.filter((o) => o.status === 'READY').length,
      delivered: orders.filter((o) => o.status === 'DELIVERED').length,
    };
  }, [orders, ordersTotal]);

  const selectedOrder = useMemo(
    () => orders.find((o) => o.id === selectedOrderId) ?? null,
    [orders, selectedOrderId]
  );

  const unavailableCount = useMemo(
    () => menuItems.filter((m) => !m.isAvailable).length,
    [menuItems]
  );

  return (
    <div className="animate-page-in space-y-6">
      <PageHeader
        title={restaurant?.name ?? user?.restaurant?.name ?? 'Restaurant Portal'}
        subtitle={
          restaurant
            ? `Location: ${formatCoordinates(restaurant.lat, restaurant.lng)} · Auto-refreshing every 10s`
            : 'Manage live incoming orders and your restaurant menu.'
        }
        icon={<ChefHat className="h-6 w-6" />}
        iconClassName="bg-brand-coral-soft text-brand-coral"
        badge={<Badge variant="coral">Restaurant</Badge>}
        actions={
          <Button
            variant="outline"
            size="sm"
            loading={refreshing}
            onClick={() => void loadAll()}
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            Refresh
          </Button>
        }
      />

      {toast && (
        <div
          role="status"
          className={`flex items-start justify-between gap-3 rounded-control border px-4 py-3 text-sm font-medium ${
            toast.kind === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-rose-200 bg-rose-50 text-rose-900'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {toast.kind === 'success' ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
            ) : (
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            )}
            <span>{toast.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-xs font-bold opacity-70 hover:opacity-100"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Real KPI stats */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        <Card className="p-4">
          <p className="text-xs font-semibold text-ink-muted">Total orders</p>
          <p className="mt-1 text-2xl font-extrabold text-ink-primary">{counts.total}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-semibold text-brand-coral">Today</p>
          <p className="mt-1 text-2xl font-extrabold text-ink-primary">{counts.today}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-semibold text-amber-700">New / Placed</p>
          <p className="mt-1 text-2xl font-extrabold text-ink-primary">{counts.placed}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-semibold text-sky-700">Preparing</p>
          <p className="mt-1 text-2xl font-extrabold text-ink-primary">{counts.accepted}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-semibold text-brand-purple">Ready</p>
          <p className="mt-1 text-2xl font-extrabold text-ink-primary">{counts.ready}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-semibold text-emerald-700">Completed</p>
          <p className="mt-1 text-2xl font-extrabold text-ink-primary">{counts.delivered}</p>
        </Card>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-warm-border">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('orders')}
            className={`inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-bold transition ${
              activeTab === 'orders'
                ? 'border-brand-coral text-brand-coral'
                : 'border-transparent text-ink-secondary hover:text-ink-primary'
            }`}
          >
            <PackageCheck className="h-4 w-4" />
            <span>Incoming Orders ({ordersTotal})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('menu')}
            className={`inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-bold transition ${
              activeTab === 'menu'
                ? 'border-brand-coral text-brand-coral'
                : 'border-transparent text-ink-secondary hover:text-ink-primary'
            }`}
          >
            <UtensilsCrossed className="h-4 w-4" />
            <span>Menu Management ({menuItems.length})</span>
          </button>
        </div>

        {activeTab === 'menu' && (
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              setEditingItem(null);
              setModalOpen(true);
            }}
            leftIcon={<Plus className="h-4 w-4" />}
            className="mb-2"
          >
            Add dish
          </Button>
        )}
      </div>

      {activeTab === 'orders' ? (
        <div className="space-y-5">
          {/* Filters */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap gap-2">
              {STATUS_FILTERS.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setStatusFilter(f.key)}
                  className={`rounded-full px-3 py-1 text-xs font-bold transition ${
                    statusFilter === f.key
                      ? 'bg-brand-coral text-white shadow-sm'
                      : 'border border-warm-border bg-white text-ink-secondary hover:border-brand-coral/40'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <div className="w-full sm:w-56">
              <Input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search order ID..."
                aria-label="Search orders by ID"
                leftIcon={<Search className="h-4 w-4" />}
              />
            </div>
          </div>

          {loadingOrders ? (
            <div className="flex min-h-[240px] items-center justify-center rounded-card border border-warm-border bg-white shadow-card">
              <LoadingSpinner label="Loading incoming orders..." />
            </div>
          ) : orders.length === 0 ? (
            <EmptyState
              icon={<ChefHat className="h-7 w-7" />}
              title="No incoming orders yet"
              description="New customer orders for your restaurant will appear here automatically every 10 seconds."
              accentClassName="bg-brand-coral-soft text-brand-coral"
            />
          ) : (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <div className="space-y-3 lg:col-span-5">
                {filteredOrders.length === 0 ? (
                  <Card className="p-6 text-center text-sm text-ink-secondary">
                    No orders match this filter.
                  </Card>
                ) : (
                  filteredOrders.map((order) => {
                    const selected = order.id === selectedOrderId;
                    const itemCount = order.items?.reduce((s, i) => s + i.quantity, 0) ?? 0;
                    return (
                      <button
                        key={order.id}
                        type="button"
                        onClick={() => setSelectedOrderId(order.id)}
                        className={`w-full rounded-card border p-4 text-left transition ${
                          selected
                            ? 'border-brand-coral bg-brand-coral-soft/30 shadow-card-hover'
                            : 'border-warm-border bg-white shadow-card hover:border-brand-coral/40'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-xs font-bold text-ink-primary">
                            #{order.id.slice(0, 8)}
                          </span>
                          <span className="text-sm font-extrabold text-ink-primary">
                            {formatCurrency(order.total)}
                          </span>
                        </div>
                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          <OrderStatusBadge status={order.status} />
                          <PaymentStatusBadge status={order.paymentStatus} />
                          {itemCount > 0 && (
                            <span className="text-[11px] font-semibold text-ink-secondary">
                              {itemCount} {itemCount === 1 ? 'item' : 'items'}
                            </span>
                          )}
                        </div>
                        <p className="mt-2 inline-flex items-center gap-1 text-[11px] text-ink-muted">
                          <Clock className="h-3 w-3" />
                          {new Date(order.createdAt).toLocaleString()}
                        </p>
                      </button>
                    );
                  })
                )}
              </div>

              <div className="lg:col-span-7">
                {selectedOrder ? (
                  <Card className="space-y-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h2 className="text-lg font-extrabold text-ink-primary">
                          Order #{selectedOrder.id.slice(0, 8)}
                        </h2>
                        <p className="mt-0.5 font-mono text-[11px] text-ink-muted">
                          {selectedOrder.id}
                        </p>
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <OrderStatusBadge status={selectedOrder.status} />
                          <PaymentStatusBadge status={selectedOrder.paymentStatus} />
                          <Badge variant="slate">Dispatch: {selectedOrder.dispatchStatus}</Badge>
                        </div>
                      </div>
                      <p className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-secondary">
                        <MapPin className="h-3.5 w-3.5 text-brand-coral" />
                        {formatCoordinates(selectedOrder.dropoffLat, selectedOrder.dropoffLng)}
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-2.5 border-y border-warm-border py-4">
                      {selectedOrder.status === 'PLACED' && (
                        <>
                          <Button
                            variant="primary"
                            size="sm"
                            loading={actionLoadingId === selectedOrder.id}
                            disabled={
                              Boolean(actionLoadingId) || selectedOrder.paymentStatus !== 'PAID'
                            }
                            onClick={() => void handleTransition(selectedOrder, 'ACCEPTED')}
                            leftIcon={<CheckCircle2 className="h-4 w-4" />}
                          >
                            Accept order
                          </Button>
                          {selectedOrder.paymentStatus !== 'PAID' && (
                            <span className="self-center text-xs font-semibold text-amber-700">
                              Payment must succeed before accepting.
                            </span>
                          )}
                        </>
                      )}

                      {selectedOrder.status === 'ACCEPTED' && (
                        <Button
                          variant="accent"
                          size="sm"
                          loading={actionLoadingId === selectedOrder.id}
                          disabled={Boolean(actionLoadingId)}
                          onClick={() => void handleTransition(selectedOrder, 'READY')}
                          leftIcon={<PackageCheck className="h-4 w-4" />}
                        >
                          Mark READY for pickup
                        </Button>
                      )}

                      {(selectedOrder.status === 'PLACED' ||
                        selectedOrder.status === 'ACCEPTED' ||
                        selectedOrder.status === 'READY') && (
                        <Button
                          variant="outline"
                          size="sm"
                          loading={actionLoadingId === selectedOrder.id}
                          disabled={Boolean(actionLoadingId)}
                          onClick={() =>
                            void handleTransition(
                              selectedOrder,
                              'CANCELLED',
                              'Cancelled by restaurant'
                            )
                          }
                          className="text-rose-600 hover:border-rose-300 hover:bg-rose-50"
                          leftIcon={<XCircle className="h-4 w-4" />}
                        >
                          Cancel order
                        </Button>
                      )}
                    </div>

                    <div>
                      <h3 className="mb-2 text-sm font-extrabold text-ink-primary">Ordered items</h3>
                      {selectedOrder.items && selectedOrder.items.length > 0 ? (
                        <ul className="divide-y divide-warm-border">
                          {selectedOrder.items.map((item) => (
                            <li
                              key={item.id}
                              className="flex items-center justify-between gap-4 py-2.5 text-sm"
                            >
                              <div>
                                <p className="font-bold text-ink-primary">{item.itemName}</p>
                                <p className="text-xs text-ink-secondary">
                                  {formatCurrency(item.unitPrice)} × {item.quantity}
                                </p>
                              </div>
                              <span className="font-extrabold text-ink-primary">
                                {formatCurrency(item.lineTotal)}
                              </span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-xs text-ink-secondary">
                          No itemized breakdown recorded for this order.
                        </p>
                      )}
                      <div className="mt-2 flex items-center justify-between border-t border-warm-border pt-3">
                        <span className="text-sm font-semibold text-ink-secondary">
                          Authoritative total
                        </span>
                        <span className="text-lg font-extrabold text-ink-primary">
                          {formatCurrency(selectedOrder.total)}
                        </span>
                      </div>
                    </div>

                    {selectedOrder.statusHistory && selectedOrder.statusHistory.length > 0 && (
                      <div>
                        <h3 className="mb-2 text-sm font-extrabold text-ink-primary">
                          Status history
                        </h3>
                        <ol className="space-y-2">
                          {selectedOrder.statusHistory.map((h) => (
                            <li key={h.id} className="flex items-center gap-2.5 text-xs">
                              <OrderStatusBadge status={h.toStatus} />
                              <span className="text-ink-secondary">
                                {h.reason ?? h.actorRole ?? ''}
                              </span>
                              <span className="ml-auto text-ink-muted">
                                {new Date(h.createdAt).toLocaleTimeString()}
                              </span>
                            </li>
                          ))}
                        </ol>
                      </div>
                    )}
                  </Card>
                ) : null}
              </div>
            </div>
          )}
        </div>
      ) : (
        /* Full Menu Management Tab */
        <div className="space-y-4">
          <p className="text-xs font-semibold text-ink-secondary">
            {menuItems.length} total dishes ({menuItems.length - unavailableCount} available ·{' '}
            {unavailableCount} unavailable)
          </p>

          {loadingMenu ? (
            <div className="flex min-h-[200px] items-center justify-center rounded-card border border-warm-border bg-white shadow-card">
              <LoadingSpinner label="Loading your menu..." />
            </div>
          ) : menuItems.length === 0 ? (
            <EmptyState
              icon={<Store className="h-7 w-7" />}
              title="No menu items yet"
              description="Add your first dish so customers can discover and order from your restaurant."
              accentClassName="bg-brand-orange-soft text-brand-orange"
              action={
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    setEditingItem(null);
                    setModalOpen(true);
                  }}
                  leftIcon={<Plus className="h-4 w-4" />}
                >
                  Add first dish
                </Button>
              }
            />
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {menuItems.map((item) => {
                const busy = menuBusyId === item.id;
                return (
                  <Card
                    key={item.id}
                    className={`flex flex-col gap-4 ${
                      item.isAvailable ? 'border-warm-border' : 'border-amber-200 bg-amber-50/30'
                    }`}
                  >
                    <div className="flex items-start gap-4">
                      {item.imageUrl ? (
                        <img
                          src={item.imageUrl}
                          alt={item.name}
                          loading="lazy"
                          className={`h-20 w-20 shrink-0 rounded-xl object-cover ring-1 ring-warm-border ${
                            item.isAvailable ? '' : 'opacity-60 grayscale'
                          }`}
                        />
                      ) : (
                        <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-xl bg-brand-orange-soft text-brand-orange">
                          <UtensilsCrossed className="h-6 w-6" />
                        </div>
                      )}

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <h3 className="text-sm font-extrabold text-ink-primary">{item.name}</h3>
                          <Badge variant={item.isAvailable ? 'emerald' : 'amber'}>
                            {item.isAvailable ? 'Available' : 'Unavailable'}
                          </Badge>
                        </div>
                        {item.description && (
                          <p className="mt-1 line-clamp-2 text-xs text-ink-secondary">
                            {item.description}
                          </p>
                        )}
                        <p className="mt-1.5 text-sm font-extrabold text-ink-primary">
                          {formatCurrency(item.price)}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 border-t border-warm-border pt-3">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => {
                          setEditingItem(item);
                          setModalOpen(true);
                        }}
                        leftIcon={<Edit3 className="h-3.5 w-3.5" />}
                      >
                        Edit
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        loading={busy}
                        onClick={() => void handleToggleAvailability(item)}
                        leftIcon={<Power className="h-3.5 w-3.5" />}
                      >
                        {item.isAvailable ? 'Mark unavailable' : 'Mark available'}
                      </Button>
                      {item.isAvailable && (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busy}
                          onClick={() => void handleDeactivateItem(item)}
                          className="ml-auto text-rose-600 hover:bg-rose-50"
                          leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                        >
                          Deactivate
                        </Button>
                      )}
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {modalOpen && (
        <MenuItemModal
          item={editingItem}
          submitting={savingItem}
          onClose={() => {
            setModalOpen(false);
            setEditingItem(null);
          }}
          onSubmit={handleSaveMenuItem}
        />
      )}
    </div>
  );
}
