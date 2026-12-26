import React from 'react';

interface EmptyStateProps {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
  accentClassName?: string;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  accentClassName = 'bg-brand-orange-soft text-brand-orange',
}: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center rounded-card border border-dashed border-warm-border bg-warm-card/70 px-6 py-12 text-center">
      <div
        className={`mb-4 flex h-14 w-14 items-center justify-center rounded-2xl ${accentClassName}`}
      >
        {icon}
      </div>
      <h3 className="text-base font-bold text-ink-primary">{title}</h3>
      <p className="mt-1.5 max-w-md text-sm text-ink-secondary">{description}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
