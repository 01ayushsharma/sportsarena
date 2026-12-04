import { describe, expect, it } from 'vitest';
import { formatPaise, paiseToRupeesInput, rupeesToPaise } from './money';

describe('formatPaise', () => {
  it('formats whole and fractional rupees', () => {
    expect(formatPaise(30000)).toBe('₹300');
    expect(formatPaise(25050)).toBe('₹250.50');
    expect(formatPaise(180000)).toBe('₹1,800');
    expect(formatPaise(0)).toBe('₹0');
  });

  it('uses Indian digit grouping', () => {
    expect(formatPaise(1_800_000_00)).toBe('₹18,00,000');
  });

  it('rejects non-integer paise', () => {
    expect(() => formatPaise(10.5)).toThrow(RangeError);
  });
});

describe('rupeesToPaise', () => {
  it.each([
    ['300', 30000],
    ['250.5', 25050],
    ['250.05', 25005],
    ['₹1,200.00', 120000],
    [' 0 ', 0],
  ])('parses %s', (input, expected) => {
    expect(rupeesToPaise(input)).toBe(expected);
  });

  it.each(['', 'abc', '-5', '1.234', '1e3', '12345678'])('rejects %s', (input) => {
    expect(rupeesToPaise(input)).toBeNull();
  });

  it('never introduces floating-point error', () => {
    expect(rupeesToPaise('0.29')).toBe(29);
    expect(rupeesToPaise('1.10')).toBe(110);
  });
});

describe('paiseToRupeesInput', () => {
  it('round-trips with rupeesToPaise', () => {
    for (const paise of [0, 5, 29, 110, 25050, 30000, 9999999]) {
      expect(rupeesToPaise(paiseToRupeesInput(paise))).toBe(paise);
    }
  });
});
