import { AlertCircle, ArrowLeft, CheckCircle2, Lock, ShieldCheck } from 'lucide-react';
import React, { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { TomatoLogo } from '../components/TomatoLogo';
import { Button, Card, Input } from '../components/ui';
import { extractApiErrorMessage } from '../services/api';
import { resetPasswordRequest } from '../services/auth.service';

export function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token')?.trim() ?? '';

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const response = await resetPasswordRequest(token, password);
      setSuccessMessage(response.message);
    } catch (err) {
      setError(extractApiErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-warm-canvas px-4 py-12">
      <div className="w-full max-w-md">
        <div className="mb-8 flex flex-col items-center text-center">
          <Link to="/" className="mb-4 transition hover:opacity-90">
            <TomatoLogo size="lg" />
          </Link>
          <h1 className="font-display text-3xl font-extrabold tracking-tight text-ink-primary">
            Reset password
          </h1>
          <p className="mt-1.5 text-sm text-ink-secondary">
            Choose a new strong password for your Tomato account.
          </p>
        </div>

        <Card padding="lg">
          {!token ? (
            <div className="space-y-4">
              <div className="flex items-start gap-3 rounded-control border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
                <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
                <div>
                  <p className="font-bold">Missing reset token</p>
                  <p className="mt-1">
                    This link is incomplete or invalid. Request a new password reset link to
                    continue.
                  </p>
                </div>
              </div>
              <Link to="/forgot-password" className="block">
                <Button variant="primary" size="md" className="w-full">
                  Request a new link
                </Button>
              </Link>
            </div>
          ) : successMessage ? (
            <div className="space-y-4">
              <div className="flex items-start gap-3 rounded-control border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
                <div>
                  <p className="font-bold">Password updated</p>
                  <p className="mt-1 text-emerald-800">{successMessage}</p>
                </div>
              </div>
              <Link to="/login" className="block">
                <Button variant="primary" size="md" className="w-full">
                  Sign in with new password
                </Button>
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {error && (
                <div className="rounded-control border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm font-medium text-rose-700">
                  {error}
                </div>
              )}

              <Input
                id="new-password"
                label="New password"
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                leftIcon={<Lock className="h-4 w-4" />}
                placeholder="At least 8 characters"
              />

              <Input
                id="confirm-password"
                label="Confirm new password"
                type="password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                leftIcon={<ShieldCheck className="h-4 w-4" />}
                placeholder="Re-enter your new password"
              />

              <Button type="submit" size="lg" loading={submitting} className="w-full">
                Update password
              </Button>

              <Link
                to="/login"
                className="inline-flex w-full items-center justify-center gap-1.5 pt-2 text-sm font-semibold text-ink-secondary transition hover:text-brand-orange"
              >
                <ArrowLeft className="h-4 w-4" />
                Back to sign in
              </Link>
            </form>
          )}
        </Card>
      </div>
    </div>
  );
}
