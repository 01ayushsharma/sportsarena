import { LOCALE_TAGS, type Locale } from './i18n';

const PAISE_PER_RUPEE = 100;

/** Formats integer paise as rupees, e.g. 30000 -> "₹300", 25050 -> "₹250.50". */
export function formatPaise(paise: number, locale: Locale = 'en'): string {
  if (!Number.isSafeInteger(paise)) throw new RangeError(`paise must be an integer: ${paise}`);
  const whole = paise % PAISE_PER_RUPEE === 0;
  return new Intl.NumberFormat(LOCALE_TAGS[locale], {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(paise / PAISE_PER_RUPEE);
}

/** Parses a rupee amount typed by an admin ("300", "250.5", "1,200.00") into integer paise. */
export function rupeesToPaise(input: string): number | null {
  const cleaned = input.trim().replace(/[₹,\s]/g, '');
  const match = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(cleaned);
  if (!match) return null;
  const rupees = Number(match[1]);
  const fraction = Number((match[2] ?? '').padEnd(2, '0'));
  return rupees * PAISE_PER_RUPEE + fraction;
}

/** Rupee string for form inputs (no symbol), e.g. 25050 -> "250.50", 30000 -> "300". */
export function paiseToRupeesInput(paise: number): string {
  const rupees = Math.trunc(paise / PAISE_PER_RUPEE);
  const fraction = paise % PAISE_PER_RUPEE;
  return fraction === 0 ? String(rupees) : `${rupees}.${String(fraction).padStart(2, '0')}`;
}
