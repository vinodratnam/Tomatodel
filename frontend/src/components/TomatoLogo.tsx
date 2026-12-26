import { useId } from 'react';

export type TomatoLogoSize = 'sm' | 'md' | 'lg';
export type TomatoLogoVariant = 'color' | 'white';

interface TomatoLogoProps {
  size?: TomatoLogoSize;
  variant?: TomatoLogoVariant;
  showWordmark?: boolean;
  className?: string;
}

const ICON_SIZES: Record<TomatoLogoSize, string> = {
  sm: 'h-7 w-7',
  md: 'h-9 w-9',
  lg: 'h-12 w-12',
};

const TEXT_SIZES: Record<TomatoLogoSize, string> = {
  sm: 'text-base',
  md: 'text-xl',
  lg: 'text-3xl',
};

export function TomatoLogo({
  size = 'md',
  variant = 'color',
  showWordmark = true,
  className = '',
}: TomatoLogoProps) {
  const uid = useId().replace(/:/g, '');
  const bodyGradId = `tomato-body-${uid}`;
  const leafGradId = `tomato-leaf-${uid}`;
  const isWhite = variant === 'white';

  return (
    <span className={`inline-flex items-center gap-2.5 select-none ${className}`}>
      <svg
        viewBox="0 0 64 64"
        fill="none"
        aria-hidden="true"
        className={`${ICON_SIZES[size]} shrink-0 drop-shadow-sm`}
      >
        <defs>
          <linearGradient id={bodyGradId} x1="12" y1="16" x2="52" y2="56" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#ff6b35" />
            <stop offset="52%" stopColor="#ff3b5c" />
            <stop offset="100%" stopColor="#dd2476" />
          </linearGradient>
          <linearGradient id={leafGradId} x1="22" y1="6" x2="42" y2="20" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#4ade80" />
            <stop offset="100%" stopColor="#16a34a" />
          </linearGradient>
        </defs>

        <path
          d="M32 18C18.2 18 8 26.8 8 38.6C8 49.4 17.4 58 32 58C46.6 58 56 49.4 56 38.6C56 26.8 45.8 18 32 18Z"
          fill={isWhite ? '#ffffff' : `url(#${bodyGradId})`}
        />
        <path
          d="M17.5 34.5C18.5 28.5 23.2 24.5 28.5 23.5"
          stroke={isWhite ? '#ff3b5c' : '#ffffff'}
          strokeWidth="3.6"
          strokeLinecap="round"
          strokeOpacity={isWhite ? '0.28' : '0.48'}
        />
        <path
          d="M32 19C32 19 25.5 13 18.5 15.5C21.5 19.8 27 21.2 32 19Z"
          fill={isWhite ? '#ffffff' : `url(#${leafGradId})`}
          fillOpacity={isWhite ? '0.92' : '1'}
        />
        <path
          d="M32 19C32 19 38.5 13 45.5 15.5C42.5 19.8 37 21.2 32 19Z"
          fill={isWhite ? '#ffffff' : `url(#${leafGradId})`}
          fillOpacity={isWhite ? '0.92' : '1'}
        />
        <path
          d="M32 19C31 13.5 32.8 9.2 35.8 7.5"
          stroke={isWhite ? '#ffffff' : '#15803d'}
          strokeWidth="3.6"
          strokeLinecap="round"
        />
      </svg>

      {showWordmark && (
        <span
          className={`font-display font-extrabold tracking-tight ${TEXT_SIZES[size]} ${
            isWhite ? 'text-white' : 'text-ink-primary'
          }`}
        >
          Tomato
          <span className={isWhite ? 'text-orange-200' : 'text-brand-gradient'}>.</span>
        </span>
      )}
    </span>
  );
}
