import colors from 'tailwindcss/colors'

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Instrument Sans"', '"Segoe UI"', 'system-ui', 'sans-serif'],
        display: ['"Bricolage Grotesque"', '"Instrument Sans"', 'system-ui', 'sans-serif'],
      },
      colors: {
        surface: '#0d0f14',
        panel: '#151821',
        raised: '#1c202b',
        border: '#272c39',
        accent: '#ff0033',
        // lifted secondary text so small labels pass AA on panel/surface
        gray: { ...colors.gray, 500: '#8b93a6', 600: '#6e768a' },
      },
      boxShadow: {
        pop: '0 12px 32px -8px rgb(0 0 0 / 0.55), 0 0 0 1px rgb(255 255 255 / 0.04)',
      },
    },
  },
  plugins: [],
}
