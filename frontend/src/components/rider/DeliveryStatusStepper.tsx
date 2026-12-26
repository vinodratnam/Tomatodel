import { Check } from 'lucide-react';
import { OrderStatus } from '../../types/order';

const STEPS: { key: 'ASSIGNED' | 'PICKED_UP' | 'DELIVERED'; label: string }[] = [
  { key: 'ASSIGNED', label: 'Assigned' },
  { key: 'PICKED_UP', label: 'Picked up' },
  { key: 'DELIVERED', label: 'Delivered' },
];

export function DeliveryStatusStepper({ status }: { status: OrderStatus }) {
  const activeIdx =
    status === 'DELIVERED' ? 2 : status === 'PICKED_UP' ? 1 : 0;

  return (
    <ol className="grid grid-cols-3 gap-2">
      {STEPS.map((step, idx) => {
        const reached = activeIdx >= idx;
        const current = activeIdx === idx;
        return (
          <li key={step.key} className="flex flex-col items-center gap-1.5 text-center">
            <span
              className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold transition ${
                reached
                  ? current
                    ? 'bg-brand-orange text-white ring-4 ring-brand-orange/20'
                    : 'bg-emerald-500 text-white'
                  : 'bg-warm-muted text-ink-muted ring-1 ring-warm-border'
              }`}
            >
              {reached && !current ? <Check className="h-3.5 w-3.5" /> : idx + 1}
            </span>
            <span
              className={`text-[11px] font-semibold ${
                reached ? 'text-ink-primary' : 'text-ink-muted'
              }`}
            >
              {step.label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
