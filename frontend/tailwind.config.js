/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        display: ['"Outfit"', '"Plus Jakarta Sans"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        sans: ['"Plus Jakarta Sans"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
      colors: {
        brand: {
          orange: 'var(--color-brand-orange)',
          'orange-dark': 'var(--color-brand-orange-dark)',
          'orange-soft': 'var(--color-brand-orange-soft)',
          coral: 'var(--color-brand-coral)',
          'coral-soft': 'var(--color-brand-coral-soft)',
          purple: 'var(--color-brand-purple)',
          'purple-soft': 'var(--color-brand-purple-soft)',
        },
        warm: {
          canvas: 'var(--color-bg-canvas)',
          card: 'var(--color-bg-card)',
          muted: 'var(--color-bg-muted)',
          border: 'var(--color-border-warm)',
        },
        ink: {
          primary: 'var(--color-ink-primary)',
          secondary: 'var(--color-ink-secondary)',
          muted: 'var(--color-ink-muted)',
        },
        // Backwards-compatible alias
        tomato: {
          50: '#fff4ee',
          100: '#ffe4d6',
          500: '#ff5a1f',
          600: '#ea4810',
          700: '#c93808',
        },
      },
      borderRadius: {
        card: '1.25rem',
        control: '0.75rem',
      },
      boxShadow: {
        card: '0 2px 12px -2px rgba(24, 24, 27, 0.06), 0 1px 3px rgba(24, 24, 27, 0.04)',
        'card-hover': '0 12px 28px -6px rgba(255, 90, 31, 0.14), 0 4px 10px -2px rgba(24, 24, 27, 0.05)',
        button: '0 4px 14px -3px rgba(255, 90, 31, 0.42)',
      },
      transitionTimingFunction: {
        brand: 'cubic-bezier(0.22, 1, 0.36, 1)',
      },
    },
  },
  plugins: [],
};
