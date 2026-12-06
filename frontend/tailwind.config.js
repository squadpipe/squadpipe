/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      borderRadius: {
        DEFAULT: '0.25rem', // 4px (inline tags)
        md: '0.375rem',     // 6px (chips, tabs, icon boxes)
        lg: '0.5rem',       // 8px (buttons, inputs, selects, nav items)
        xl: '0.75rem',      // 12px (cards, tables, modals)
        '2xl': '1rem',      // 16px (large panels)
      },
      fontFamily: {
        sans: [
          '-apple-system',
          'BlinkMacSystemFont',
          '"SF Pro Text"',
          '"SF Pro Display"',
          '"Inter Variable"',
          '"Inter"',
          'system-ui',
          '"Segoe UI"',
          'Roboto',
          'sans-serif',
        ],
        mono: [
          '-apple-system',
          'BlinkMacSystemFont',
          '"SF Pro Text"',
          '"SF Pro Display"',
          '"Inter Variable"',
          '"Inter"',
          'system-ui',
          '"Segoe UI"',
          'Roboto',
          'sans-serif',
        ],
      },
      fontSize: {
        xs: ['0.8125rem', { lineHeight: '1.25rem' }],
        sm: ['0.875rem', { lineHeight: '1.35rem' }],
        base: ['1rem', { lineHeight: '1.5rem' }],
        lg: ['1.25rem', { lineHeight: '1.75rem' }],
        xl: ['1.375rem', { lineHeight: '1.875rem' }],
        '2xl': ['1.5rem', { lineHeight: '2rem' }],
      },
      colors: {
        slate: {
          50: '#f5f4f0',
          100: '#eeede7',
          200: '#e8e7e2',
          300: '#d5d4ce',
          400: '#a8aba9',
          500: '#7c817f',
          600: '#555958',
          700: '#373a39',
          800: '#1c1f1e',
          900: '#0e100f',
          950: '#060707',
        },
        brand: {
          50: '#F0F7F5',
          100: '#DCECE7',
          200: '#B8D9CF',
          300: '#8ABFB1',
          400: '#4DA89C',
          500: '#17756D',
          600: '#0F5C56', // Deep Spruce Pine primary accent
          700: '#0B4641',
          800: '#093632',
          900: '#082A27',
          950: '#041816'
        },
        sidebar: {
          DEFAULT: '#060707',
          dark: '#060707',
          active: '#141716',
          hover: 'rgba(255, 255, 255, 0.05)',
          border: 'rgba(255, 255, 255, 0.09)'
        }
      }
    },
  },
  plugins: [],
}

