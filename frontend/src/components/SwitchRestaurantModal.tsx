import { AlertCircle } from 'lucide-react';
import { Button } from './ui';

interface SwitchRestaurantModalProps {
  currentRestaurantName: string;
  nextRestaurantName: string;
  pendingItemName: string;
  onCancel: () => void;
  onConfirmReplace: () => void;
}

export function SwitchRestaurantModal({
  currentRestaurantName,
  nextRestaurantName,
  pendingItemName,
  onCancel,
  onConfirmReplace,
}: SwitchRestaurantModalProps) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="switch-restaurant-title"
    >
      <div className="fixed inset-0 bg-ink-primary/40 backdrop-blur-[2px]" onClick={onCancel} />
      <div className="relative z-10 w-full max-w-md rounded-card border border-warm-border bg-white p-6 shadow-2xl">
        <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-brand-coral-soft text-brand-coral">
          <AlertCircle className="h-6 w-6" />
        </div>
        <h2 id="switch-restaurant-title" className="text-lg font-extrabold text-ink-primary">
          Replace cart items?
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-ink-secondary">
          Your cart currently has items from{' '}
          <span className="font-bold text-ink-primary">{currentRestaurantName}</span>. Orders can
          only include items from one restaurant. Replace your cart to add{' '}
          <span className="font-bold text-ink-primary">{pendingItemName}</span> from{' '}
          <span className="font-bold text-ink-primary">{nextRestaurantName}</span>?
        </p>

        <div className="mt-6 flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
          <Button variant="outline" size="sm" onClick={onCancel}>
            Keep current cart
          </Button>
          <Button variant="primary" size="sm" onClick={onConfirmReplace}>
            Replace &amp; add item
          </Button>
        </div>
      </div>
    </div>
  );
}
