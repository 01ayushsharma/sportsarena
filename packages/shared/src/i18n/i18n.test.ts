import { describe, expect, it } from 'vitest';
import { en } from './en';
import { hi } from './hi';
import { formatMessage, getMessages, isLocale, LOCALES, otherLocale } from './index';

type Tree = { [key: string]: string | Tree };

function leaves(tree: Tree, prefix = ''): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') out.set(path, value);
    else for (const [k, v] of leaves(value, path)) out.set(k, v);
  }
  return out;
}

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('message catalogues', () => {
  const enLeaves = leaves(en);
  const hiLeaves = leaves(hi);

  it('have identical keys', () => {
    expect([...hiLeaves.keys()].sort()).toEqual([...enLeaves.keys()].sort());
  });

  it('have no empty strings', () => {
    for (const [key, value] of [...enLeaves, ...hiLeaves]) {
      expect(value.trim(), key).not.toBe('');
    }
  });

  it('use the same placeholders in both languages', () => {
    for (const [key, value] of enLeaves) {
      expect(placeholders(hiLeaves.get(key) ?? ''), key).toEqual(placeholders(value));
    }
  });
});

describe('locale helpers', () => {
  it('recognises supported locales only', () => {
    expect(LOCALES.every(isLocale)).toBe(true);
    expect(isLocale('mr')).toBe(false);
    expect(isLocale(undefined)).toBe(false);
  });

  it('returns the matching catalogue', () => {
    expect(getMessages('hi')).toBe(hi);
    expect(getMessages('en')).toBe(en);
  });

  it('switches to the other locale', () => {
    expect(otherLocale('hi')).toBe('en');
    expect(otherLocale('en')).toBe('hi');
  });
});

describe('formatMessage', () => {
  it('fills placeholders and leaves unknown ones', () => {
    expect(formatMessage('Hi, {name}', { name: 'Asha' })).toBe('Hi, Asha');
    expect(formatMessage('{phone} पर भेजा गया', { phone: '+919876543210' })).toBe(
      '+919876543210 पर भेजा गया',
    );
    expect(formatMessage('Hi, {name}', {})).toBe('Hi, {name}');
  });
});
