/*
 * Cafe colour themes for the guest-facing site.
 *
 * Each palette starts from one real-world reference (named in `inspiration`) and every
 * text/background pair was checked for WCAG AA contrast (≥ 4.5:1). `accent` is used for
 * decorative fills only; `accentDeep` is the readable version of it for text.
 */
export const THEMES = Object.freeze([
  {
    id: 'roastery',
    name: 'Roastery',
    // The espresso colours below dress the staff screens; guests see GUEST_LIGHT_COLORS
    inspiration: 'Near-black on warm white for guests, espresso and steamed milk for staff',
    colors: {
      background: '#F7F2EC',
      secondary: '#F1E4D3',
      warning: '#FBEEDB',
      primary: '#3B2A20',
      text: '#2A1E17',
      accent: '#A47864',
      accentDeep: '#7B5A4B',
      muted: '#75665B',
      border: '#E9DFD4',
    },
  },
  {
    id: 'matcha',
    name: 'Matcha',
    inspiration: 'Uji matcha powder on washi rice paper',
    colors: {
      background: '#F4F3EA',
      secondary: '#E3E8D2',
      warning: '#F6EFD8',
      primary: '#2E4A2F',
      text: '#1F2A1E',
      accent: '#8DA35C',
      accentDeep: '#536530',
      muted: '#5F6B5A',
      border: '#DDE0CF',
    },
  },
  {
    id: 'masala-chai',
    name: 'Masala chai',
    inspiration: 'Cinnamon bark, saffron threads and milky chai',
    colors: {
      background: '#FBF4EA',
      secondary: '#F6E2C9',
      warning: '#FCEBD0',
      primary: '#5A2A16',
      text: '#33190D',
      accent: '#D9822B',
      accentDeep: '#8F4E12',
      muted: '#755C4D',
      border: '#EEDCC8',
    },
  },
  {
    id: 'indigo',
    name: 'Indigo print',
    inspiration: 'Natural indigo dye on hand block-printed cotton',
    colors: {
      background: '#F3F4F8',
      secondary: '#DFE3F0',
      warning: '#FBF1DC',
      primary: '#23305A',
      text: '#1A2034',
      accent: '#6B7FB8',
      accentDeep: '#44568F',
      muted: '#5B6175',
      border: '#DADDE8',
    },
  },
  {
    id: 'charcoal-brass',
    name: 'Charcoal & brass',
    inspiration: 'Bistro counters: blackened steel, aged brass and linen',
    colors: {
      background: '#F5F3EF',
      secondary: '#E8E2D6',
      warning: '#F7EED9',
      primary: '#2B2B2B',
      text: '#1E1E1E',
      accent: '#B08D57',
      accentDeep: '#76592D',
      muted: '#63605A',
      border: '#E2DDD3',
    },
  },
  {
    id: 'rosewater',
    name: 'Rosewater',
    inspiration: 'Pantone 13-1520 Rose Quartz with raspberry patisserie',
    colors: {
      background: '#FBF5F4',
      secondary: '#F7E1DF',
      warning: '#FCEFDF',
      primary: '#5B2333',
      text: '#2E1A1F',
      accent: '#E3A5A8',
      accentDeep: '#934450',
      muted: '#755E62',
      border: '#F0DCDA',
    },
  },
]);

export const DEFAULT_THEME_ID = 'roastery';

/**
 * What guests see at cafes that keep the default theme: near-black on warm white, so the food
 * photos carry the colour. Staff screens keep the Roastery palette above.
 */
export const GUEST_LIGHT_COLORS = Object.freeze({
  background: '#FBFAF5',
  secondary: '#F0EFE9',
  warning: '#FBEEDB',
  primary: '#111111',
  text: '#111111',
  accent: '#9A9A9A',
  accentDeep: '#5F5F5F',
  muted: '#6B6B6B',
  border: '#E7E6E0',
});

// ─── colour maths (sRGB, WCAG 2.x) ───────────────────────────────────────────

export function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex([r, g, b]) {
  return `#${[r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

function luminance(rgb) {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(hexA, hexB) {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  if (!a || !b) return 1;
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

function mix(hexA, hexB, weightA) {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  return rgbToHex(a.map((v, i) => v * weightA + b[i] * (1 - weightA)));
}

/** Darkens a colour step by step until it reaches `target` contrast against `against`. */
function darkenUntil(hex, against, target) {
  let current = hex;
  for (let i = 0; i < 40 && contrastRatio(current, against) < target; i += 1) {
    current = mix(current, '#000000', 0.92);
  }
  return current;
}

/**
 * Builds a full palette from a cafe's own brand colours. The brand colour is darkened only
 * as much as needed for readable white button text (4.5:1); neutrals are light tints of the
 * accent so the site still feels like the cafe's own.
 */
export function buildCustomTheme({ primary, accent } = {}) {
  const base = hexToRgb(primary) ? primary.toUpperCase() : THEMES[0].colors.primary;
  const acc = hexToRgb(accent) ? accent.toUpperCase() : mix(base, '#FFFFFF', 0.55);
  // A very pale accent can't tint the page visibly, so tints then come from the brand colour
  const tintSource = luminance(hexToRgb(acc)) > 0.7 ? base : acc;
  const background = mix(tintSource, '#FFFFFF', 0.05);
  const secondary = mix(tintSource, '#FFFFFF', 0.16);
  const border = mix(tintSource, '#FFFFFF', 0.13);
  // Readable white button text and readable on the soft "selected" fill
  let safePrimary = darkenUntil(base, '#FFFFFF', 4.6);
  safePrimary = darkenUntil(safePrimary, secondary, 4.6);
  return {
    background,
    secondary,
    warning: '#FBEEDB',
    primary: safePrimary,
    text: darkenUntil(mix(safePrimary, '#000000', 0.55), background, 12),
    accent: acc,
    accentDeep: darkenUntil(tintSource === base ? base : acc, background, 4.6),
    muted: darkenUntil(mix(safePrimary, '#8A8A8A', 0.35), background, 4.6),
    border,
  };
}

export function resolveThemeColors(branding) {
  if (branding?.themeId === 'custom') {
    return buildCustomTheme(branding.customColors || {});
  }
  return (THEMES.find((t) => t.id === branding?.themeId) || THEMES[0]).colors;
}

/** Guest pages: the light look for the default theme, the cafe's own colours for any other. */
export function resolveGuestThemeColors(branding) {
  const colors = resolveThemeColors(branding);
  return colors === THEMES[0].colors ? GUEST_LIGHT_COLORS : colors;
}

const VAR_NAMES = {
  background: '--c-background',
  secondary: '--c-secondary',
  warning: '--c-warning',
  primary: '--c-primary',
  text: '--c-text',
  accent: '--c-accent',
  accentDeep: '--c-accent-deep',
  muted: '--c-muted',
  border: '--c-border',
};

/** CSS custom properties ("R G B" triplets) for Tailwind's rgb(var(--x) / <alpha>) colours. */
export function themeToCssVars(colors) {
  const vars = {};
  for (const [key, name] of Object.entries(VAR_NAMES)) {
    const rgb = hexToRgb(colors[key]);
    if (rgb) vars[name] = rgb.join(' ');
  }
  return vars;
}

/** Applies a theme to the whole document (also reaches portals such as bottom sheets). */
export function applyThemeToDocument(colors) {
  const root = document.documentElement;
  const vars = themeToCssVars(colors);
  for (const [name, value] of Object.entries(vars)) root.style.setProperty(name, value);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', colors.background);
}

export function resetDocumentTheme() {
  const root = document.documentElement;
  for (const name of Object.values(VAR_NAMES)) root.style.removeProperty(name);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', THEMES[0].colors.background);
}
