import React from 'react';

export type BadgeVariant = 'orange' | 'coral' | 'purple' | 'emerald' | 'sky' | 'amber' | 'slate';

interface BadgeProps {
  variant?: BadgeVariant;
  icon?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

const VARIANT_CLASSES: Record<BadgeVariant, string> = {
  orange: 'bg-brand-orange-soft text-brand-orange-dark ring-brand-orange/20',
  coral: 'bg-brand-coral-soft text-brand-coral ring-brand-coral/20',
  purple: 'bg-brand-purple-soft text-brand-purple ring-brand-purple/20',
  emerald: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  sky: 'bg-sky-50 text-sky-700 ring-sky-200',
  amber: 'bg-amber-50 text-amber-700 ring-amber-200',
  slate: 'bg-warm-muted text-ink-secondary ring-warm-border',
};

export function Badge({ variant = 'slate', icon, children, className = '' }: BadgeProps) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${VARIANT_CLASSES[variant]} ${className}`}
    >
      {icon}
      <span>{children}</span>
    </span>
  );
}
