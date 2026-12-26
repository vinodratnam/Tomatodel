import {
  Activity,
  AlertCircle,
  ArrowRight,
  Lock,
  Mail,
  Radar,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { TomatoLogo } from '../components/TomatoLogo';
import { Badge, Button, Card, Input } from '../components/ui';
import { useAuth } from '../hooks/useAuth';
import { extractApiErrorMessage } from '../services/api';
import { fetchBackendHealth } from '../services/auth.service';
import { HealthResponse } from '../types/api';
import { getDashboardPathForRole } from '../utils/storage';

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const rawNext = searchParams.get('next');
  const safeNext =
    rawNext && rawNext.startsWith('/') && !rawNext.startsWith('//') ? rawNext : null;

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState(false);

  useEffect(() => {
    fetchBackendHealth()
      .then((res) => {
        setHealth(res);
        setHealthError(false);
      })
      .catch(() => {
        setHealth(null);
        setHealthError(true);
      });
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const user = await login({ email, password });
      const destination =
        user.role === 'CUSTOMER' && safeNext ? safeNext : getDashboardPathForRole(user.role);
      navigate(destination, { replace: true });
    } catch (err) {
      setError(extractApiErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="grid min-h-screen bg-warm-canvas lg:grid-cols-2">
      {/* Brand showcase panel (desktop) */}
      <div className="relative hidden flex-col justify-between overflow-hidden bg-brand-gradient p-12 text-white lg:flex">
        <div className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full bg-white/10 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 -left-16 h-72 w-72 rounded-full bg-white/10 blur-3xl" />

        <div className="relative">
          <TomatoLogo size="lg" variant="white" />
        </div>

        <div className="relative max-w-md space-y-5">
          <h2 className="text-4xl font-extrabold leading-tight tracking-tight">
            Fresh deliveries, dispatched in real time.
          </h2>
          <p className="text-base leading-relaxed text-white/90">
            One platform uniting hungry customers, kitchen teams, moving riders, and dispatch
            operations — powered by PostgreSQL, Redis GEO, BullMQ, and live SSE.
          </p>

          <div className="grid grid-cols-1 gap-3 pt-4 text-sm">
            <div className="flex items-center gap-3 rounded-xl bg-white/15 px-4 py-3 backdrop-blur-sm">
              <Radar className="h-5 w-5 shrink-0" />
              <span className="font-medium">Live order tracking & ETA streaming</span>
            </div>
            <div className="flex items-center gap-3 rounded-xl bg-white/15 px-4 py-3 backdrop-blur-sm">
              <ShieldCheck className="h-5 w-5 shrink-0" />
              <span className="font-medium">Atomic capacity & double-assignment protection</span>
            </div>
            <div className="flex items-center gap-3 rounded-xl bg-white/15 px-4 py-3 backdrop-blur-sm">
              <Sparkles className="h-5 w-5 shrink-0" />
              <span className="font-medium">Tool-grounded AI order support</span>
            </div>
          </div>
        </div>

        <p className="relative text-xs font-medium text-white/75">
          Tomato Dispatch Engine · Role-Based Workspace
        </p>
      </div>

      {/* Sign in form panel */}
      <div className="flex flex-col items-center justify-center px-4 py-12 sm:px-8">
        <div className="w-full max-w-md">
          <div className="mb-8 flex flex-col items-center text-center lg:items-start lg:text-left">
            <div className="mb-3 lg:hidden">
              <TomatoLogo size="lg" />
            </div>
            <h1 className="text-3xl font-extrabold tracking-tight text-ink-primary">
              Welcome back
            </h1>
            <p className="mt-1.5 text-sm text-ink-secondary">
              Sign in to continue to your Tomato workspace.
            </p>
          </div>

          <div className="mb-5 flex justify-center lg:justify-start">
            {health ? (
              <Badge variant="emerald" icon={<Activity className="h-3.5 w-3.5" />}>
                API {health.status.toUpperCase()} · DB {health.checks.database ? 'OK' : 'DOWN'} ·
                Redis {health.checks.redis ? 'OK' : 'DOWN'}
              </Badge>
            ) : healthError ? (
              <Badge variant="amber" icon={<AlertCircle className="h-3.5 w-3.5" />}>
                Backend unreachable (port 3000)
              </Badge>
            ) : (
              <span className="text-xs font-medium text-ink-muted">Checking backend status...</span>
            )}
          </div>

          <Card padding="lg">
            {error && (
              <div className="mb-5 rounded-control border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm font-medium text-rose-700">
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <Input
                id="email"
                label="Email address"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                leftIcon={<Mail className="h-4 w-4" />}
                placeholder="you@example.com"
              />

              <div>
                <Input
                  id="password"
                  label="Password"
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  leftIcon={<Lock className="h-4 w-4" />}
                  placeholder="••••••••"
                />
                <div className="mt-1.5 text-right">
                  <Link
                    to="/forgot-password"
                    className="text-xs font-semibold text-brand-orange transition hover:text-brand-coral hover:underline"
                  >
                    Forgot password?
                  </Link>
                </div>
              </div>

              <Button
                type="submit"
                size="lg"
                loading={submitting}
                rightIcon={<ArrowRight className="h-4 w-4" />}
                className="mt-2 w-full"
              >
                Sign in
              </Button>
            </form>
          </Card>

          <p className="mt-6 text-center text-sm text-ink-secondary">
            New to Tomato?{' '}
            <Link
              to="/register"
              className="font-bold text-brand-orange transition hover:text-brand-coral hover:underline"
            >
              Create an account
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
