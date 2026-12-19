/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        background: '#F8F5EF',
        primary: '#173F35',
        secondary: '#DCE9DF',
        accent: '#E99A45',
        warning: '#FFF0DC',
        danger: '#A43D32',
        text: '#242A27',
        muted: '#66716B',
        surface: '#FFFFFF',
        border: '#E5E8E2',
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'sans-serif'],
        heading: ['"Plus Jakarta Sans"', 'system-ui', '-apple-system', 'sans-serif'],
      },
      borderRadius: {
        sm: '8px',
        md: '12px',
        lg: '16px',
      },
      spacing: {
        1: '4px',
        2: '8px',
        3: '12px',
        4: '16px',
        5: '20px',
        6: '24px',
      },
    },
  },
  plugins: [],
};
