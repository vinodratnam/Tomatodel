import { Activity, Shield, Users } from 'lucide-react';
import { Badge, Card, EmptyState, PageHeader } from '../components/ui';
import { useAuth } from '../hooks/useAuth';

export function AdminDashboard() {
  const { user } = useAuth();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Admin Console"
        subtitle={`Signed in as ${user?.email ?? 'Administrator'}`}
        icon={<Shield className="h-6 w-6" />}
        iconClassName="bg-brand-purple-soft text-brand-purple"
        badge={<Badge variant="purple">Admin</Badge>}
      />

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <Card interactive>
          <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-brand-purple-soft text-brand-purple">
            <Users className="h-5 w-5" />
          </div>
          <h2 className="text-base font-bold text-ink-primary">User & Role Directory</h2>
          <p className="mt-1 text-sm text-ink-secondary">
            Inspect customers, restaurants, riders, and role permissions across the platform.
          </p>
        </Card>

        <Card interactive>
          <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-brand-coral-soft text-brand-coral">
            <Activity className="h-5 w-5" />
          </div>
          <h2 className="text-base font-bold text-ink-primary">Operational Oversight</h2>
          <p className="mt-1 text-sm text-ink-secondary">
            Monitor order lifecycle status, dispatch exceptions, and authorized overrides backed by
            live API endpoints.
          </p>
        </Card>
      </div>

      <EmptyState
        icon={<Shield className="h-7 w-7" />}
        title="Management shell ready"
        description="Admin tables and live oversight modules will be implemented next. No fabricated statistics or sample records are displayed."
        accentClassName="bg-brand-purple-soft text-brand-purple"
      />
    </div>
  );
}
