import { Check, PackageCheck, X } from 'lucide-react';
import { RiderOfferItem } from '../../types/rider';
import { Badge, Button, Card } from '../ui';

interface OfferCardProps {
  offer: RiderOfferItem;
  busy: boolean;
  onAccept: (offer: RiderOfferItem) => void;
  onReject: (offer: RiderOfferItem) => void;
}

export function OfferCard({ offer, busy, onAccept, onReject }: OfferCardProps) {
  return (
    <Card className="space-y-3 border-brand-orange/30 bg-brand-orange-soft/20">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-orange text-white shadow-sm">
            <PackageCheck className="h-5 w-5" />
          </span>
          <div>
            <p className="text-sm font-extrabold text-ink-primary">
              Order #{offer.order_id.slice(0, 8)}
            </p>
            <p className="font-mono text-[11px] text-ink-muted">
              Offer #{offer.offer_id.slice(0, 8)}
            </p>
          </div>
        </div>
        <Badge variant="orange">30s window</Badge>
      </div>

      <p className="text-xs text-ink-secondary">
        Accept to reserve this delivery and unlock pickup/drop-off order details.
      </p>

      <div className="flex flex-wrap gap-2 pt-1">
        <Button
          variant="primary"
          size="sm"
          loading={busy}
          disabled={busy}
          onClick={() => onAccept(offer)}
          leftIcon={<Check className="h-4 w-4" />}
          className="flex-1 sm:flex-none"
        >
          Accept offer
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => onReject(offer)}
          leftIcon={<X className="h-4 w-4" />}
          className="flex-1 text-rose-600 hover:border-rose-300 hover:bg-rose-50 sm:flex-none"
        >
          Reject
        </Button>
      </div>
    </Card>
  );
}
