import { ArrowLeft, CheckCircle2, Mail, Send, Sparkles } from 'lucide-react';
import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { TomatoLogo } from '../components/TomatoLogo';
import { Button, Card, Input } from '../components/ui';
import { extractApiErrorMessage } from '../services/api';
import { forgotPasswordRequest, ForgotPasswordResponse } from '../services/auth.service';

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ForgotPasswordResponse | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const response = await forgotPasswordRequest(email.trim());
      setResult(response);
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
            Forgot password?
          </h1>
          <p className="mt-1.5 text-sm text-ink-secondary">
            Enter your account email and we&apos;ll send a secure single-use reset link.
          </p>
        </div>

        <Card padding="lg">
          {result ? (
            <div className="space-y-4">
              <div className="flex items-start gap-3 rounded-control border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
                <div>
                  <p className="font-bold">Check your inbox</p>
                  <p className="mt-1 text-emerald-800">{result.message}</p>
                </div>
              </div>

              {result.devResetUrl && (
                <div className="space-y-2.5 rounded-control border border-brand-orange/30 bg-brand-orange-soft/60 p-4">
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-brand-orange">
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>Development Preview Only</span>
                  </div>
                  <p className="text-xs text-ink-secondary">
                    SMTP is not configured locally. Use this single-use link to test password
                    recovery (disabled in production):
                  </p>
                  <a
                    href={result.devResetUrl}
                    className="block break-all rounded-lg border border-warm-border bg-white px-3 py-2 text-xs font-semibold text-brand-orange transition hover:border-brand-orange/50 hover:underline"
                  >
                    {result.devResetUrl}
                  </a>
                  <a href={result.devResetUrl} className="block pt-1">
                    <Button variant="primary" size="sm" className="w-full">
                      Open reset link
                    </Button>
                  </a>
                </div>
              )}

              <Link to="/login" className="block pt-2">
                <Button variant="outline" size="md" className="w-full" leftIcon={<ArrowLeft className="h-4 w-4" />}>
                  Back to sign in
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
                id="forgot-email"
                label="Email address"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                leftIcon={<Mail className="h-4 w-4" />}
                placeholder="you@example.com"
              />

              <Button
                type="submit"
                size="lg"
                loading={submitting}
                rightIcon={<Send className="h-4 w-4" />}
                className="w-full"
              >
                Send reset link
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
