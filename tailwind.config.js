import defaultTheme from 'tailwindcss/defaultTheme.js';

export default {
  content: ['./index.html', './src/**/*.js'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Plus Jakarta Sans Variable', 'Inter Variable', ...defaultTheme.fontFamily.sans],
      },
      boxShadow: {
        '2xs': '0 1px 2px rgba(15, 23, 42, 0.04)',
        xs: '0 1px 3px rgba(15, 23, 42, 0.08)',
        soft: '0 2px 12px -2px rgba(15, 23, 42, 0.04), 0 1px 3px 0 rgba(15, 23, 42, 0.02)',
        dropdown: '0 16px 40px -8px rgba(15, 23, 42, 0.12), 0 4px 12px -2px rgba(15, 23, 42, 0.04)',
      },
    },
  },
};
