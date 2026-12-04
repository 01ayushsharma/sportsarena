/** Brand palette (README §20 Q1). */
export const brand = {
  navy: '#0B1F3A',
  lime: '#B6F23A',
  white: '#FFFFFF',
  slate: '#5B6B80',
  alertRed: '#E5484D',
} as const;

/**
 * Semantic colours shared by web (CSS variables) and mobile (StyleSheet).
 * Lime must never carry text or icons on white (1.3:1); always pair it with navy.
 */
export const colors = {
  primary: brand.navy,
  primaryForeground: brand.white,
  cta: brand.lime,
  ctaForeground: brand.navy,
  background: brand.white,
  foreground: brand.navy,
  mutedForeground: brand.slate,
  // Light tints of slate for surfaces and borders (not part of the core palette).
  muted: '#F1F4F8',
  border: '#DCE2EA',
  danger: brand.alertRed,
  // Alert red is 3.9:1 on white (fine for fills/icons); small error text needs this darker shade.
  dangerText: '#CE2C31',
  slotFree: brand.lime,
  slotBooked: brand.alertRed,
  slotHeld: '#C3CCD8',
  slotBlocked: '#DCE2EA',
} as const;

export const spacing = { xs: 4, sm: 8, md: 16, lg: 24, xl: 32 } as const;

export const radius = { sm: 6, md: 10, lg: 16 } as const;

export const fontSize = { sm: 14, md: 16, lg: 20, xl: 28 } as const;

function relativeLuminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** WCAG 2.x contrast ratio between two #RRGGBB colours (1 to 21). */
export function contrastRatio(a: string, b: string): number {
  const [lighter, darker] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (lighter! + 0.05) / (darker! + 0.05);
}
