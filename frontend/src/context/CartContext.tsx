import React, { createContext, useCallback, useEffect, useMemo, useState } from 'react';
import {
  AddItemResult,
  CartItem,
  CartState,
  MenuItem,
  PublicRestaurant,
} from '../types/restaurant';

const CART_STORAGE_KEY = 'tomato_cart_v1';
export const MAX_ITEM_QUANTITY = 50;

const EMPTY_CART: CartState = {
  restaurant: null,
  items: [],
};

function isValidCartState(value: unknown): value is CartState {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  if (!Array.isArray(candidate.items)) return false;

  if (candidate.restaurant !== null) {
    if (typeof candidate.restaurant !== 'object') return false;
    const rest = candidate.restaurant as Record<string, unknown>;
    if (
      typeof rest.id !== 'string' ||
      typeof rest.name !== 'string' ||
      typeof rest.lat !== 'number' ||
      typeof rest.lng !== 'number'
    ) {
      return false;
    }
  }

  for (const item of candidate.items) {
    if (!item || typeof item !== 'object') return false;
    const row = item as Record<string, unknown>;
    if (
      typeof row.menuItemId !== 'string' ||
      typeof row.restaurantId !== 'string' ||
      typeof row.name !== 'string' ||
      typeof row.price !== 'number' ||
      !Number.isFinite(row.price) ||
      typeof row.quantity !== 'number' ||
      !Number.isInteger(row.quantity) ||
      row.quantity < 1 ||
      row.quantity > MAX_ITEM_QUANTITY
    ) {
      return false;
    }
  }

  return true;
}

function loadStoredCart(): CartState {
  try {
    const raw = localStorage.getItem(CART_STORAGE_KEY);
    if (!raw) return EMPTY_CART;
    const parsed: unknown = JSON.parse(raw);
    if (!isValidCartState(parsed)) return EMPTY_CART;
    if (parsed.items.length === 0) return EMPTY_CART;
    return parsed;
  } catch {
    return EMPTY_CART;
  }
}

export interface CartContextValue {
  cart: CartState;
  itemCount: number;
  subtotal: number;
  hasUnavailableItems: boolean;
  isDrawerOpen: boolean;
  openDrawer: () => void;
  closeDrawer: () => void;
  toggleDrawer: () => void;
  getItemQuantity: (menuItemId: string) => number;
  addItem: (restaurant: PublicRestaurant, item: MenuItem) => AddItemResult;
  replaceCartWithItem: (restaurant: PublicRestaurant, item: MenuItem) => AddItemResult;
  updateQuantity: (menuItemId: string, quantity: number) => void;
  removeItem: (menuItemId: string) => void;
  removeUnavailableItems: () => void;
  clearCart: () => void;
  reconcileMenuAvailability: (restaurantId: string, availableItems: MenuItem[]) => void;
}

export const CartContext = createContext<CartContextValue | undefined>(undefined);

function toCartItem(item: MenuItem, quantity: number): CartItem {
  return {
    menuItemId: item.id,
    restaurantId: item.restaurantId,
    name: item.name,
    price: item.price,
    imageUrl: item.imageUrl,
    quantity,
    unavailable: false,
  };
}

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [cart, setCart] = useState<CartState>(() => loadStoredCart());
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);

  useEffect(() => {
    try {
      if (cart.items.length === 0 || !cart.restaurant) {
        localStorage.removeItem(CART_STORAGE_KEY);
      } else {
        localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cart));
      }
    } catch {
      // Ignore storage quota or private-mode errors
    }
  }, [cart]);

  const openDrawer = useCallback(() => setIsDrawerOpen(true), []);
  const closeDrawer = useCallback(() => setIsDrawerOpen(false), []);
  const toggleDrawer = useCallback(() => setIsDrawerOpen((v) => !v), []);

  const getItemQuantity = useCallback(
    (menuItemId: string) =>
      cart.items.find((entry) => entry.menuItemId === menuItemId)?.quantity ?? 0,
    [cart.items]
  );

  const addItem = useCallback(
    (restaurant: PublicRestaurant, item: MenuItem): AddItemResult => {
      if (!item.isAvailable) {
        return { ok: false, reason: 'UNAVAILABLE' };
      }

      if (cart.restaurant && cart.items.length > 0 && cart.restaurant.id !== restaurant.id) {
        return { ok: false, reason: 'RESTAURANT_MISMATCH' };
      }

      const existing = cart.items.find((entry) => entry.menuItemId === item.id);
      if (existing && existing.quantity >= MAX_ITEM_QUANTITY) {
        return { ok: false, reason: 'MAX_QUANTITY' };
      }

      setCart((prev) => {
        if (prev.restaurant && prev.items.length > 0 && prev.restaurant.id !== restaurant.id) {
          return prev;
        }
        const match = prev.items.find((entry) => entry.menuItemId === item.id);
        if (match) {
          if (match.quantity >= MAX_ITEM_QUANTITY) return prev;
          return {
            restaurant,
            items: prev.items.map((entry) =>
              entry.menuItemId === item.id
                ? {
                    ...entry,
                    name: item.name,
                    price: item.price,
                    imageUrl: item.imageUrl,
                    quantity: Math.min(entry.quantity + 1, MAX_ITEM_QUANTITY),
                    unavailable: false,
                  }
                : entry
            ),
          };
        }
        return {
          restaurant,
          items: [...prev.items, toCartItem(item, 1)],
        };
      });

      return { ok: true };
    },
    [cart.items, cart.restaurant]
  );

  const replaceCartWithItem = useCallback(
    (restaurant: PublicRestaurant, item: MenuItem): AddItemResult => {
      if (!item.isAvailable) {
        return { ok: false, reason: 'UNAVAILABLE' };
      }
      setCart({
        restaurant,
        items: [toCartItem(item, 1)],
      });
      return { ok: true };
    },
    []
  );

  const updateQuantity = useCallback((menuItemId: string, quantity: number) => {
    setCart((prev) => {
      if (quantity <= 0) {
        const nextItems = prev.items.filter((entry) => entry.menuItemId !== menuItemId);
        return nextItems.length === 0 ? EMPTY_CART : { ...prev, items: nextItems };
      }
      const clamped = Math.min(Math.floor(quantity), MAX_ITEM_QUANTITY);
      return {
        ...prev,
        items: prev.items.map((entry) =>
          entry.menuItemId === menuItemId ? { ...entry, quantity: clamped } : entry
        ),
      };
    });
  }, []);

  const removeItem = useCallback((menuItemId: string) => {
    setCart((prev) => {
      const nextItems = prev.items.filter((entry) => entry.menuItemId !== menuItemId);
      return nextItems.length === 0 ? EMPTY_CART : { ...prev, items: nextItems };
    });
  }, []);

  const removeUnavailableItems = useCallback(() => {
    setCart((prev) => {
      const nextItems = prev.items.filter((entry) => !entry.unavailable);
      return nextItems.length === 0 ? EMPTY_CART : { ...prev, items: nextItems };
    });
  }, []);

  const clearCart = useCallback(() => {
    setCart(EMPTY_CART);
  }, []);

  const reconcileMenuAvailability = useCallback(
    (restaurantId: string, availableItems: MenuItem[]) => {
      setCart((prev) => {
        if (!prev.restaurant || prev.restaurant.id !== restaurantId || prev.items.length === 0) {
          return prev;
        }

        const availableById = new Map(availableItems.map((item) => [item.id, item]));
        let changed = false;

        const nextItems = prev.items.map((entry) => {
          const fresh = availableById.get(entry.menuItemId);
          if (!fresh || !fresh.isAvailable) {
            if (!entry.unavailable) {
              changed = true;
              return { ...entry, unavailable: true };
            }
            return entry;
          }

          if (
            entry.unavailable ||
            entry.name !== fresh.name ||
            entry.price !== fresh.price ||
            entry.imageUrl !== fresh.imageUrl
          ) {
            changed = true;
            return {
              ...entry,
              name: fresh.name,
              price: fresh.price,
              imageUrl: fresh.imageUrl,
              unavailable: false,
            };
          }

          return entry;
        });

        return changed ? { ...prev, items: nextItems } : prev;
      });
    },
    []
  );

  const itemCount = useMemo(
    () => cart.items.reduce((sum, entry) => sum + entry.quantity, 0),
    [cart.items]
  );

  const subtotal = useMemo(() => {
    // Integer-paise preview sum to avoid floating-point artifacts in UI display
    const paise = cart.items.reduce((sum, entry) => {
      if (entry.unavailable) return sum;
      return sum + Math.round(entry.price * 100) * entry.quantity;
    }, 0);
    return paise / 100;
  }, [cart.items]);

  const hasUnavailableItems = useMemo(
    () => cart.items.some((entry) => entry.unavailable),
    [cart.items]
  );

  const value = useMemo<CartContextValue>(
    () => ({
      cart,
      itemCount,
      subtotal,
      hasUnavailableItems,
      isDrawerOpen,
      openDrawer,
      closeDrawer,
      toggleDrawer,
      getItemQuantity,
      addItem,
      replaceCartWithItem,
      updateQuantity,
      removeItem,
      removeUnavailableItems,
      clearCart,
      reconcileMenuAvailability,
    }),
    [
      cart,
      itemCount,
      subtotal,
      hasUnavailableItems,
      isDrawerOpen,
      openDrawer,
      closeDrawer,
      toggleDrawer,
      getItemQuantity,
      addItem,
      replaceCartWithItem,
      updateQuantity,
      removeItem,
      removeUnavailableItems,
      clearCart,
      reconcileMenuAvailability,
    ]
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}
