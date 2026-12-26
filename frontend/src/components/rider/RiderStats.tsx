import { Card } from '../ui';

interface RiderStatsProps {
  offersCount: number;
  activeCount: number;
  reservedCount: number;
  capacity: number;
  completedSessionCount: number;
}

export function RiderStats({
  offersCount,
  activeCount,
  reservedCount,
  capacity,
  completedSessionCount,
}: RiderStatsProps) {
  return (
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
      <Card className="p-4">
        <p className="text-xs font-semibold text-brand-orange">Pending offers</p>
        <p className="mt-1 text-2xl font-extrabold text-ink-primary">{offersCount}</p>
      </Card>
      <Card className="p-4">
        <p className="text-xs font-semibold text-brand-purple">Active deliveries</p>
        <p className="mt-1 text-2xl font-extrabold text-ink-primary">{activeCount}</p>
      </Card>
      <Card className="p-4">
        <p className="text-xs font-semibold text-ink-secondary">Slot utilization</p>
        <p className="mt-1 text-2xl font-extrabold text-ink-primary">
          {activeCount + reservedCount} / {capacity}
        </p>
      </Card>
      <Card className="p-4">
        <p className="text-xs font-semibold text-emerald-700">Completed (session)</p>
        <p className="mt-1 text-2xl font-extrabold text-ink-primary">{completedSessionCount}</p>
      </Card>
    </div>
  );
}
