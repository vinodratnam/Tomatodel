import { ArrowLeft, ShieldAlert } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button, Card } from '../components/ui';
import { useAuth } from '../hooks/useAuth';
import { getDashboardPathForRole } from '../utils/storage';

export function UnauthorizedPage() {
  const { user } = useAuth();
  const backPath = user ? getDashboardPathForRole(user.role) : '/login';

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-warm-canvas px-4">
      <Card padding="lg" className="w-full max-w-md text-center">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-coral-soft text-brand-coral">
          <ShieldAlert className="h-7 w-7" />
        </div>
        <h1 className="text-2xl font-extrabold text-ink-primary">Access Denied</h1>
        <p className="mt-2 text-sm text-ink-secondary">
          Your account role does not have permission to view this workspace.
        </p>
        <div className="mt-6">
          <Link to={backPath}>
            <Button leftIcon={<ArrowLeft className="h-4 w-4" />}>Return to your dashboard</Button>
          </Link>
        </div>
      </Card>
    </div>
  );
}
