/** @type {import('tailwindcss').Config} */
const token = (name) => `rgb(var(--${name}) / <alpha-value>)`;
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        canvas: token('canvas'), surface: token('surface'), 'surface-2': token('surface-2'), border: token('border'),
        ink: token('ink'), muted: token('muted'), primary: token('primary'), 'primary-ink': token('primary-ink'),
        'primary-soft': token('primary-soft'), danger: token('danger'), success: token('success'), warning: token('warning'),
        sidebar: token('sidebar'), 'sidebar-ink': token('sidebar-ink'), 'sidebar-muted': token('sidebar-muted'),
        'sidebar-hover': token('sidebar-hover'), 'sidebar-active': token('sidebar-active'), tricolor: token('tricolor'),
      },
      fontFamily: { sans: ['"Inter Variable"', 'Inter', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'] },
      boxShadow: {
        card: '0 1px 2px rgb(16 24 40 / 0.04), 0 1px 3px rgb(16 24 40 / 0.06)',
        pop: '0 12px 32px -8px rgb(16 24 40 / 0.22), 0 4px 8px -4px rgb(16 24 40 / 0.08)',
      },
      borderRadius: { xl: '0.875rem' },
    },
  },
  plugins: [],
};
