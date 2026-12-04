import { describe, expect, it } from 'vitest';
import { brand, colors, contrastRatio } from './tokens';

const AA_TEXT = 4.5;

describe('contrastRatio', () => {
  it('matches the WCAG reference values', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 1);
    expect(contrastRatio('#FFFFFF', '#FFFFFF')).toBeCloseTo(1, 5);
  });
});

describe('brand colours meet WCAG AA for text', () => {
  it.each([
    ['body text on background', colors.foreground, colors.background],
    ['secondary text on background', colors.mutedForeground, colors.background],
    ['secondary text on muted surface', colors.mutedForeground, colors.muted],
    ['text on primary (navy)', colors.primaryForeground, colors.primary],
    ['text on CTA (lime)', colors.ctaForeground, colors.cta],
    ['error text on background', colors.dangerText, colors.background],
  ])('%s', (_label, text, surface) => {
    expect(contrastRatio(text, surface)).toBeGreaterThanOrEqual(AA_TEXT);
  });

  it('alert red meets the 3:1 non-text (UI component) minimum on white', () => {
    expect(contrastRatio(colors.danger, colors.background)).toBeGreaterThanOrEqual(3);
  });

  it('lime is not usable as text on white', () => {
    expect(contrastRatio(brand.lime, brand.white)).toBeLessThan(AA_TEXT);
  });
});
