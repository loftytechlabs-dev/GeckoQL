/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', '-apple-system', 'BlinkMacSystemFont', 'SF Pro Text', 'Segoe UI', 'sans-serif'],
        mono: ['JetBrains Mono', 'SF Mono', 'Menlo', 'Monaco', 'Consolas', 'monospace'],
      },
      colors: {
        geckoql: {
          bg: '#F7F6F3',
          surface: '#FFFFFF',
          subtle: '#F1F0EC',
          border: '#E5E4DF',
          ink: '#141413',
          muted: '#6E6D68',
          emerald: '#107E57',
          'emerald-bright': '#10B981',
        },
      },
    },
  },
  plugins: [],
};
