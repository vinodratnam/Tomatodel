import {
  ArrowRight,
  Bike,
  Lock,
  Mail,
  MapPin,
  Phone,
  ShoppingBag,
  Store,
  User,
} from 'lucide-react';
import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { TomatoLogo } from '../components/TomatoLogo';
import { Button, Card, Input } from '../components/ui';
import { useAuth } from '../hooks/useAuth';
import { extractApiErrorMessage } from '../services/api';
import { RegisterPayload } from '../types/api';
import { getDashboardPathForRole } from '../utils/storage';

type PublicRole = 'CUSTOMER' | 'RESTAURANT' | 'RIDER';

const ROLE_OPTIONS: Array<{
  role: PublicRole;
  label: string;
  desc: string;
  icon: React.ReactNode;
}> = [
  {
    role: 'CUSTOMER',
    label: 'Customer',
    desc: 'Order & track live',
    icon: <ShoppingBag className="h-4 w-4" />,
  },
  {
    role: 'RESTAURANT',
    label: 'Restaurant',
    desc: 'Manage kitchen',
    icon: <Store className="h-4 w-4" />,
  },
  {
    role: 'RIDER',
    label: 'Rider',
    desc: 'Deliver orders',
    icon: <Bike className="h-4 w-4" />,
  },
];

export function RegisterPage() {
  const { register } = useAuth();
  const navigate = useNavigate();

  const [role, setRole] = useState<PublicRole>('CUSTOMER');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [lat, setLat] = useState('17.49');
  const [lng, setLng] = useState('78.39');
  const [capacity, setCapacity] = useState('2');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      let payload: RegisterPayload;
      if (role === 'CUSTOMER') {
        payload = { role, name, email, password, ...(phone ? { phone } : {}) };
      } else if (role === 'RESTAURANT') {
        payload = { role, name, email, password, lat: Number(lat), lng: Number(lng) };
      } else {
        payload = { role, name, email, password, capacity: Number(capacity) };
      }
      const user = await register(payload);
      navigate(getDashboardPathForRole(user.role), { replace: true });
    } catch (err) {
      setError(extractApiErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-warm-canvas px-4 py-12">
      <div className="w-full max-w-lg">
        <div className="mb-8 flex flex-col items-center text-center">
          <TomatoLogo size="lg" showWordmark={false} className="mb-3" />
          <h1 className="font-display text-3xl font-extrabold tracking-tight text-ink-primary">
            Join <span className="text-brand-gradient">Tomato</span>
          </h1>
          <p className="mt-1.5 text-sm text-ink-secondary">
            Pick your workspace role to get started. ADMIN accounts are non-public.
          </p>
        </div>

        <Card padding="lg">
          {error && (
            <div className="mb-5 rounded-control border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm font-medium text-rose-700">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <p className="mb-2 text-sm font-semibold text-ink-primary">I am joining as a</p>
              <div className="grid grid-cols-3 gap-2.5">
                {ROLE_OPTIONS.map((opt) => {
                  const active = role === opt.role;
                  return (
                    <button
                      key={opt.role}
                      type="button"
                      onClick={() => setRole(opt.role)}
                      className={`flex flex-col items-center gap-1 rounded-control border px-2 py-3 text-center transition-all duration-200 ease-brand ${
                        active
                          ? 'border-brand-orange bg-brand-orange-soft text-brand-orange-dark shadow-sm'
                          : 'border-warm-border bg-white text-ink-secondary hover:border-brand-orange/40 hover:bg-warm-muted/50'
                      }`}
                    >
                      {opt.icon}
                      <span className="text-xs font-bold">{opt.label}</span>
                      <span className="hidden text-[11px] opacity-80 sm:inline">{opt.desc}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <Input
              id="name"
              label={role === 'RESTAURANT' ? 'Restaurant name' : 'Full name'}
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              leftIcon={<User className="h-4 w-4" />}
              placeholder={role === 'RESTAURANT' ? 'Spice Hub' : 'Your name'}
            />

            <Input
              id="reg-email"
              label="Email address"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              leftIcon={<Mail className="h-4 w-4" />}
              placeholder="you@example.com"
            />

            <Input
              id="reg-password"
              label="Password"
              type="password"
              minLength={8}
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              leftIcon={<Lock className="h-4 w-4" />}
              hint="Minimum 8 characters"
              placeholder="••••••••"
            />

            {role === 'CUSTOMER' && (
              <Input
                id="phone"
                label="Phone (optional)"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                leftIcon={<Phone className="h-4 w-4" />}
                placeholder="+91 ..."
              />
            )}

            {role === 'RESTAURANT' && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Input
                  id="lat"
                  label="Latitude"
                  type="number"
                  step="any"
                  required
                  value={lat}
                  onChange={(e) => setLat(e.target.value)}
                  leftIcon={<MapPin className="h-4 w-4" />}
                />
                <Input
                  id="lng"
                  label="Longitude"
                  type="number"
                  step="any"
                  required
                  value={lng}
                  onChange={(e) => setLng(e.target.value)}
                  leftIcon={<MapPin className="h-4 w-4" />}
                />
              </div>
            )}

            {role === 'RIDER' && (
              <Input
                id="capacity"
                label="Delivery capacity"
                type="number"
                min={1}
                max={20}
                required
                value={capacity}
                onChange={(e) => setCapacity(e.target.value)}
                hint="Maximum concurrent deliveries (1–20)"
              />
            )}

            <Button
              type="submit"
              size="lg"
              loading={submitting}
              rightIcon={<ArrowRight className="h-4 w-4" />}
              className="mt-2 w-full"
            >
              Create account
            </Button>
          </form>
        </Card>

        <p className="mt-6 text-center text-sm text-ink-secondary">
          Already registered?{' '}
          <Link
            to="/login"
            className="font-bold text-brand-orange transition hover:text-brand-coral hover:underline"
          >
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
