import { Loader2 } from 'lucide-react';

interface LoadingSpinnerProps {
  label?: string;
  fullPage?: boolean;
}

export function LoadingSpinner({ label = 'Loading...', fullPage = false }: LoadingSpinnerProps) {
  const inner = (
    <div className="flex flex-col items-center gap-3 text-sm font-medium text-ink-secondary">
      <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-brand-orange-soft text-brand-orange shadow-sm">
        <Loader2 className="h-5 w-5 animate-spin" />
      </div>
      <span>{label}</span>
    </div>
  );

  if (fullPage) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-warm-canvas px-4">
        {inner}
      </div>
    );
  }

  return <div className="flex items-center justify-center py-10">{inner}</div>;
}
