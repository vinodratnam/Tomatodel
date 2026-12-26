import React from 'react';
import { Loader2 } from 'lucide-react';

export type ButtonVariant = 'primary' | 'secondary' | 'accent' | 'outline' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-brand-cta text-white shadow-button hover:brightness-105 active:scale-[0.99] focus-visible:ring-brand-orange',
  secondary:
    'bg-brand-coral text-white shadow-sm hover:brightness-105 active:scale-[0.99] focus-visible:ring-brand-coral',
  accent:
    'bg-brand-purple text-white shadow-sm hover:brightness-110 active:scale-[0.99] focus-visible:ring-brand-purple',
  outline:
    'border border-warm-border bg-white text-ink-primary hover:border-brand-orange/40 hover:bg-brand-orange-soft/50 focus-visible:ring-brand-orange',
  ghost:
    'bg-transparent text-ink-secondary hover:bg-warm-muted hover:text-ink-primary focus-visible:ring-brand-orange',
  danger:
    'bg-rose-600 text-white shadow-sm hover:bg-rose-700 active:scale-[0.99] focus-visible:ring-rose-500',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-xs gap-1.5 rounded-lg',
  md: 'h-10 px-4 text-sm gap-2 rounded-control',
  lg: 'h-12 px-6 text-base gap-2 rounded-control',
};

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled,
  leftIcon,
  rightIcon,
  className = '',
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center font-semibold transition-all duration-200 ease-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`}
      {...props}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : leftIcon}
      <span>{children}</span>
      {!loading && rightIcon}
    </button>
  );
}
