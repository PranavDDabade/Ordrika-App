/** @type {import('tailwindcss').Config} */

/*
 * Ordrika "Roastery" palette.
 *
 * Not generated: every value is anchored to a real-world reference.
 *  - Brand hue: Pantone 17-1230 "Mocha Mousse" (#A47864, Pantone Color of the Year 2025).
 *  - Espresso (primary) and milk/crema neutrals are shades and tints of that coffee family.
 *  - Diet marks follow India's FSSAI convention: green = vegetarian, brown = non-vegetarian,
 *    plus an amber egg dot used widely on Indian menus.
 * All text pairings meet WCAG AA (≥ 4.5:1). Mocha itself is reserved for highlights and
 * decorative fills because white text on it is only 3.85:1.
 */
const palette = {
  milk: '#F7F2EC', // page background – steamed milk
  crema: '#F1E4D3', // selected / soft fills – espresso crema
  foam: '#FBEEDB', // notices – milk foam
  espresso: '#3B2A20', // primary actions & brand text
  roast: '#2A1E17', // body text – dark roast
  mocha: '#A47864', // Pantone 17-1230 Mocha Mousse – highlights
  mochaDeep: '#7B5A4B', // Mocha Mousse at 75% lightness – accessible mocha text
  grounds: '#75665B', // secondary text – coffee grounds
  paper: '#E9DFD4', // hairlines – filter paper
  chili: '#A63A2B', // errors / destructive
  veg: '#2F7D32', // FSSAI vegetarian mark
  nonVeg: '#8B4513', // FSSAI non-vegetarian mark
  egg: '#B07800', // egg dot
};

export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      // Themeable colours read CSS variables ("R G B") so each cafe's palette
      // (src/theme/themes.js) can recolour the guest site; defaults live in index.css.
      colors: {
        background: 'rgb(var(--c-background) / <alpha-value>)',
        primary: 'rgb(var(--c-primary) / <alpha-value>)',
        secondary: 'rgb(var(--c-secondary) / <alpha-value>)',
        accent: 'rgb(var(--c-accent) / <alpha-value>)',
        warning: 'rgb(var(--c-warning) / <alpha-value>)',
        danger: palette.chili,
        text: 'rgb(var(--c-text) / <alpha-value>)',
        muted: 'rgb(var(--c-muted) / <alpha-value>)',
        surface: '#FFFFFF',
        border: 'rgb(var(--c-border) / <alpha-value>)',
        success: palette.veg,
        mocha: {
          DEFAULT: 'rgb(var(--c-accent) / <alpha-value>)',
          deep: 'rgb(var(--c-accent-deep) / <alpha-value>)',
        },
        diet: { veg: palette.veg, nonveg: palette.nonVeg, egg: palette.egg },
      },
      fontFamily: {
        // Devanagari fallbacks render Hindi / Marathi with matching weight
        sans: ['Inter', '"Noto Sans Devanagari"', 'system-ui', '-apple-system', 'sans-serif'],
        heading: ['"Plus Jakarta Sans"', '"Noto Sans Devanagari"', 'system-ui', '-apple-system', 'sans-serif'],
        display: ['var(--font-display)'],
      },
      borderRadius: {
        sm: '8px',
        md: '12px',
        lg: '16px',
        xl: '22px',
      },
      spacing: {
        1: '4px',
        2: '8px',
        3: '12px',
        4: '16px',
        5: '20px',
        6: '24px',
      },
      boxShadow: {
        card: '0 1px 2px rgba(42, 30, 23, 0.04), 0 4px 14px rgba(42, 30, 23, 0.06)',
        lift: '0 10px 30px rgba(42, 30, 23, 0.14)',
        plate: '0 2px 6px rgba(42, 30, 23, 0.05), 0 18px 44px rgba(42, 30, 23, 0.13)',
        bar: '0 -6px 24px rgba(42, 30, 23, 0.08)',
      },
      keyframes: {
        steam: {
          '0%': { transform: 'translateY(4px) scaleX(1)', opacity: '0' },
          '40%': { opacity: '0.7' },
          '100%': { transform: 'translateY(-10px) scaleX(1.25)', opacity: '0' },
        },
        shimmer: {
          '0%': { backgroundPosition: '-200% 0' },
          '100%': { backgroundPosition: '200% 0' },
        },
        pulseRing: {
          '0%': { transform: 'scale(0.9)', opacity: '0.6' },
          '100%': { transform: 'scale(1.8)', opacity: '0' },
        },
      },
      animation: {
        steam: 'steam 2.4s ease-out infinite',
        shimmer: 'shimmer 1.6s linear infinite',
        'pulse-ring': 'pulseRing 1.6s ease-out infinite',
      },
    },
  },
  plugins: [],
};
