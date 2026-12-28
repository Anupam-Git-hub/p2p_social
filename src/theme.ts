import { MATERIAL_PALETTES, type MaterialPalette } from './types';

export const DEFAULT_CUSTOM_COLOR = '#B45309';

export const M3_TOKEN_NAMES = [
  '--m3-surface',
  '--m3-surface-low',
  '--m3-surface-card',
  '--m3-surface-container',
  '--m3-surface-high',
  '--m3-surface-highest',
  '--m3-on-surface',
  '--m3-on-surface-variant',
  '--m3-outline',
  '--m3-outline-variant',
  '--m3-primary',
  '--m3-primary-hover',
  '--m3-on-primary',
  '--m3-primary-container',
  '--m3-on-primary-container',
  '--m3-secondary-container',
  '--m3-on-secondary-container',
  '--m3-tertiary-container',
  '--m3-on-tertiary-container',
  '--m3-shadow-tint',
] as const;

type Rgb = { r: number; g: number; b: number };
type Hsl = { h: number; s: number; l: number };

const HEX_SHORT_RE = /^#?([0-9a-f]{3})$/i;
const HEX_FULL_RE = /^#?([0-9a-f]{6})$/i;

export function normalizeHexColor(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  const shortMatch = HEX_SHORT_RE.exec(trimmed);
  if (shortMatch) {
    const [r, g, b] = shortMatch[1].toUpperCase();
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  const fullMatch = HEX_FULL_RE.exec(trimmed);
  if (fullMatch) {
    return `#${fullMatch[1].toUpperCase()}`;
  }
  return null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function hexToRgb(hex: string): Rgb {
  const clean = hex.slice(1);
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

function rgbToHex({ r, g, b }: Rgb): string {
  const toHex = (n: number) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

function rgbToHsl({ r, g, b }: Rgb): Hsl {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;

  if (delta !== 0) {
    s = delta / (1 - Math.abs(2 * l - 1));
    switch (max) {
      case rn:
        h = ((gn - bn) / delta) % 6;
        break;
      case gn:
        h = (bn - rn) / delta + 2;
        break;
      default:
        h = (rn - gn) / delta + 4;
        break;
    }
    h *= 60;
    if (h < 0) h += 360;
  }

  return { h, s: s * 100, l: l * 100 };
}

function hslToRgb({ h, s, l }: Hsl): Rgb {
  const hn = ((h % 360) + 360) % 360;
  const sn = clamp(s, 0, 100) / 100;
  const ln = clamp(l, 0, 100) / 100;
  const c = (1 - Math.abs(2 * ln - 1)) * sn;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = ln - c / 2;

  let rn = 0;
  let gn = 0;
  let bn = 0;
  if (hn < 60) {
    rn = c;
    gn = x;
  } else if (hn < 120) {
    rn = x;
    gn = c;
  } else if (hn < 180) {
    gn = c;
    bn = x;
  } else if (hn < 240) {
    gn = x;
    bn = c;
  } else if (hn < 300) {
    rn = x;
    bn = c;
  } else {
    rn = c;
    bn = x;
  }

  return {
    r: (rn + m) * 255,
    g: (gn + m) * 255,
    b: (bn + m) * 255,
  };
}

function hslHex(h: number, s: number, l: number): string {
  return rgbToHex(hslToRgb({ h, s, l }));
}

function relativeLuminance(rgb: Rgb): number {
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(rgb.r) + 0.7152 * lin(rgb.g) + 0.0722 * lin(rgb.b);
}

function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexToRgb(hexA));
  const l2 = relativeLuminance(hexToRgb(hexB));
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function ensureContrast(
  h: number,
  s: number,
  startL: number,
  againstHex: string,
  minRatio: number,
  direction: 'darker' | 'lighter',
): string {
  let l = startL;
  let hex = hslHex(h, s, l);
  for (let i = 0; i < 40; i++) {
    if (contrastRatio(hex, againstHex) >= minRatio) return hex;
    l = direction === 'darker' ? Math.max(6, l - 2) : Math.min(94, l + 2);
    hex = hslHex(h, s, l);
    if (l === 6 || l === 94) break;
  }
  return hex;
}

export function generateCustomM3Tokens(
  seedHex: string,
  dark: boolean,
): Record<(typeof M3_TOKEN_NAMES)[number], string> {
  const safeHex = normalizeHexColor(seedHex) || DEFAULT_CUSTOM_COLOR;
  const { h, s } = rgbToHsl(hexToRgb(safeHex));
  const isNeutral = s < 8;

  const primarySat = isNeutral ? clamp(s, 0, 12) : clamp(s, 42, 78);
  const neutralSat = isNeutral ? clamp(s, 0, 6) : clamp(s * 0.28, 10, 22);
  const containerSat = isNeutral ? clamp(s, 0, 10) : clamp(s * 0.78, 38, 86);
  const secondarySat = isNeutral ? clamp(s, 0, 8) : clamp(s * 0.36, 16, 36);
  const tertiaryHue = (h + 62) % 360;
  const tertiarySat = isNeutral ? 14 : clamp(s * 0.6, 34, 72);

  if (!dark) {
    const surfaceCard = '#FFFFFF';
    const primary = ensureContrast(h, primarySat, 42, '#FFFFFF', 4.6, 'darker');
    const primaryL = rgbToHsl(hexToRgb(primary)).l;
    const primaryHover = hslHex(h, primarySat, Math.max(10, primaryL - 7));
    const onPrimary =
      contrastRatio(primary, '#FFFFFF') >= contrastRatio(primary, '#111827')
        ? '#FFFFFF'
        : '#111827';
    const primaryContainer = hslHex(h, containerSat, 90);
    const onPrimaryContainer = ensureContrast(h, primarySat, 20, primaryContainer, 7, 'darker');
    const secondaryContainer = hslHex(h, secondarySat, 90);
    const onSecondaryContainer = ensureContrast(h, secondarySat, 20, secondaryContainer, 7, 'darker');
    const tertiaryContainer = hslHex(tertiaryHue, tertiarySat, 90);
    const onTertiaryContainer = ensureContrast(
      tertiaryHue,
      tertiarySat,
      20,
      tertiaryContainer,
      7,
      'darker',
    );
    const shadowRgb = hslToRgb({ h, s: clamp(primarySat, 18, 65), l: 26 });

    return {
      '--m3-surface': hslHex(h, neutralSat, 97.5),
      '--m3-surface-low': hslHex(h, neutralSat, 94.8),
      '--m3-surface-card': surfaceCard,
      '--m3-surface-container': hslHex(h, neutralSat, 92.2),
      '--m3-surface-high': hslHex(h, neutralSat, 89.2),
      '--m3-surface-highest': hslHex(h, neutralSat, 85.8),
      '--m3-on-surface': hslHex(h, clamp(neutralSat, 8, 24), 12),
      '--m3-on-surface-variant': ensureContrast(
        h,
        clamp(neutralSat, 8, 22),
        34,
        surfaceCard,
        5.5,
        'darker',
      ),
      '--m3-outline': hslHex(h, clamp(neutralSat, 6, 18), 52),
      '--m3-outline-variant': hslHex(h, clamp(neutralSat, 8, 22), 84.5),
      '--m3-primary': primary,
      '--m3-primary-hover': primaryHover,
      '--m3-on-primary': onPrimary,
      '--m3-primary-container': primaryContainer,
      '--m3-on-primary-container': onPrimaryContainer,
      '--m3-secondary-container': secondaryContainer,
      '--m3-on-secondary-container': onSecondaryContainer,
      '--m3-tertiary-container': tertiaryContainer,
      '--m3-on-tertiary-container': onTertiaryContainer,
      '--m3-shadow-tint': `rgba(${Math.round(shadowRgb.r)}, ${Math.round(shadowRgb.g)}, ${Math.round(shadowRgb.b)}, 0.14)`,
    };
  }

  const surfaceCard = hslHex(h, neutralSat, 12.5);
  const primary = ensureContrast(h, clamp(primarySat + 6, 0, 88), 76, surfaceCard, 5.8, 'lighter');
  const primaryL = rgbToHsl(hexToRgb(primary)).l;
  const primaryHover = hslHex(h, clamp(primarySat + 6, 0, 88), Math.min(92, primaryL + 6));
  const onPrimary = ensureContrast(h, clamp(primarySat, 0, 75), 18, primary, 5.5, 'darker');
  const primaryContainer = hslHex(h, clamp(containerSat * 0.8, 0, 62), 27);
  const onPrimaryContainer = ensureContrast(
    h,
    clamp(containerSat, 0, 86),
    91,
    primaryContainer,
    7,
    'lighter',
  );
  const secondaryContainer = hslHex(h, clamp(secondarySat, 0, 30), 23);
  const onSecondaryContainer = ensureContrast(
    h,
    clamp(secondarySat, 0, 34),
    88,
    secondaryContainer,
    7,
    'lighter',
  );
  const tertiaryContainer = hslHex(tertiaryHue, clamp(tertiarySat * 0.72, 0, 52), 25);
  const onTertiaryContainer = ensureContrast(
    tertiaryHue,
    clamp(tertiarySat, 0, 72),
    90,
    tertiaryContainer,
    7,
    'lighter',
  );

  return {
    '--m3-surface': hslHex(h, neutralSat, 8.2),
    '--m3-surface-low': hslHex(h, neutralSat, 10.6),
    '--m3-surface-card': surfaceCard,
    '--m3-surface-container': hslHex(h, neutralSat, 14.8),
    '--m3-surface-high': hslHex(h, neutralSat, 18.2),
    '--m3-surface-highest': hslHex(h, neutralSat, 22.0),
    '--m3-on-surface': hslHex(h, clamp(neutralSat, 6, 20), 94),
    '--m3-on-surface-variant': ensureContrast(
      h,
      clamp(neutralSat, 6, 18),
      74,
      surfaceCard,
      4.8,
      'lighter',
    ),
    '--m3-outline': hslHex(h, clamp(neutralSat, 6, 18), 55),
    '--m3-outline-variant': hslHex(h, clamp(neutralSat, 6, 20), 23.5),
    '--m3-primary': primary,
    '--m3-primary-hover': primaryHover,
    '--m3-on-primary': onPrimary,
    '--m3-primary-container': primaryContainer,
    '--m3-on-primary-container': onPrimaryContainer,
    '--m3-secondary-container': secondaryContainer,
    '--m3-on-secondary-container': onSecondaryContainer,
    '--m3-tertiary-container': tertiaryContainer,
    '--m3-on-tertiary-container': onTertiaryContainer,
    '--m3-shadow-tint': 'rgba(0, 0, 0, 0.45)',
  };
}

export function getActiveThemeHex(
  palette: MaterialPalette,
  dark: boolean,
  customColor?: string,
): string {
  if (palette === 'custom') {
    return generateCustomM3Tokens(customColor || DEFAULT_CUSTOM_COLOR, dark)['--m3-primary'];
  }
  return MATERIAL_PALETTES.find((p) => p.id === palette)?.swatch || '#3949AB';
}

export function applyPaletteToDocument(
  palette: MaterialPalette,
  dark: boolean,
  customColor?: string,
): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.classList.toggle('dark', dark);
  root.dataset.palette = palette;

  if (palette === 'custom') {
    const tokens = generateCustomM3Tokens(customColor || DEFAULT_CUSTOM_COLOR, dark);
    for (const name of M3_TOKEN_NAMES) {
      root.style.setProperty(name, tokens[name]);
    }
  } else {
    for (const name of M3_TOKEN_NAMES) {
      root.style.removeProperty(name);
    }
  }

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', getActiveThemeHex(palette, dark, customColor));
  }
}
