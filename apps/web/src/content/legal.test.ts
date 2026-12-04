import { describe, expect, it } from 'vitest';
import { formatMessage, LOCALES } from '@arena/shared';
import { LEGAL_DOCS, legalText } from './legal';

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('legal texts', () => {
  it('have the same sections and placeholders in every language', () => {
    for (const doc of LEGAL_DOCS) {
      const [en, hi] = LOCALES.map((locale) => legalText(locale, doc));
      expect(hi!.sections).toHaveLength(en!.sections.length);
      en!.sections.forEach((section, i) => {
        const other = hi!.sections[i]!;
        expect(other.body).toHaveLength(section.body.length);
        expect(placeholders(other.body.join(' '))).toEqual(placeholders(section.body.join(' ')));
      });
    }
  });

  it('fill every placeholder from settings', () => {
    const values = {
      cancelHours: 4,
      holdMinutes: 5,
      noShowThreshold: 3,
      noShowWindowDays: 30,
      noShowRestrictDays: 7,
    };
    for (const locale of LOCALES) {
      for (const doc of LEGAL_DOCS) {
        for (const section of legalText(locale, doc).sections) {
          for (const paragraph of section.body) {
            expect(formatMessage(paragraph, values)).not.toMatch(/\{\w+\}/);
          }
        }
      }
    }
  });
});
