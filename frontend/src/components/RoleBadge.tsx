import { Bike, Shield, ShoppingBag, Store } from 'lucide-react';
import { UserRole } from '../types/api';
import { Badge, BadgeVariant } from './ui/Badge';

const ROLE_CONFIG: Record<UserRole, { variant: BadgeVariant; icon: React.ReactNode }> = {
  CUSTOMER: { variant: 'orange', icon: <ShoppingBag className="h-3.5 w-3.5" /> },
  RESTAURANT: { variant: 'coral', icon: <Store className="h-3.5 w-3.5" /> },
  RIDER: { variant: 'emerald', icon: <Bike className="h-3.5 w-3.5" /> },
  ADMIN: { variant: 'purple', icon: <Shield className="h-3.5 w-3.5" /> },
};

export function RoleBadge({ role }: { role: UserRole }) {
  const cfg = ROLE_CONFIG[role];
  return (
    <Badge variant={cfg.variant} icon={cfg.icon}>
      {role}
    </Badge>
  );
}
