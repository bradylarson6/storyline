/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: 'var(--bg)',
        elev: 'var(--bg-elev)',
        surface: 'var(--surface)',
        'surface-hi': 'var(--surface-hover)',
        line: 'var(--border)',
        'line-hi': 'var(--border-strong)',
        ink: 'var(--text)',
        'ink-2': 'var(--text-2)',
        'ink-3': 'var(--text-3)',
        accent: 'var(--accent)',
        'accent-hi': 'var(--accent-hover)',
        progress: 'var(--progress)',
        done: 'var(--done)',
      },
      fontFamily: { sans: ['Inter var', 'Inter', 'system-ui', '-apple-system', 'sans-serif'] },
      borderRadius: { xl: '14px', '2xl': '18px' },
      boxShadow: { lift: '0 12px 40px -12px rgba(0,0,0,0.7)' },
      transitionTimingFunction: { out: 'cubic-bezier(0.16, 1, 0.3, 1)' },
    },
  },
  plugins: [],
}
