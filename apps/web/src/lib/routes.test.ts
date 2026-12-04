import { describe, expect, it } from 'vitest';
import {
  isProtectedPath,
  localizedPath,
  loginPathFor,
  preferredLocale,
  safeNextPath,
  splitLocale,
} from './routes';

describe('splitLocale', () => {
  it.each([
    ['/hi', { locale: 'hi', path: '/' }],
    ['/hi/', { locale: 'hi', path: '/' }],
    ['/en/account', { locale: 'en', path: '/account' }],
    ['/en/admin/courts', { locale: 'en', path: '/admin/courts' }],
    ['/account', { locale: null, path: '/account' }],
    ['/', { locale: null, path: '/' }],
    ['/fr/account', { locale: null, path: '/fr/account' }],
  ])('splits %s', (input, expected) => {
    expect(splitLocale(input)).toEqual(expected);
  });
});

describe('localizedPath', () => {
  it('prefixes the locale', () => {
    expect(localizedPath('hi', '/')).toBe('/hi');
    expect(localizedPath('en', '/login')).toBe('/en/login');
  });
});

describe('preferredLocale', () => {
  it('uses the remembered locale, else Hindi', () => {
    expect(preferredLocale('en')).toBe('en');
    expect(preferredLocale('hi')).toBe('hi');
    expect(preferredLocale(undefined)).toBe('hi');
    expect(preferredLocale('fr')).toBe('hi');
  });
});

describe('isProtectedPath', () => {
  it('protects account and admin areas', () => {
    expect(isProtectedPath('/account')).toBe(true);
    expect(isProtectedPath('/admin/pricing')).toBe(true);
    expect(isProtectedPath('/checkout/abc')).toBe(true);
    expect(isProtectedPath('/bookings')).toBe(true);
    expect(isProtectedPath('/staff')).toBe(true);
    expect(isProtectedPath('/book')).toBe(false);
    expect(isProtectedPath('/accounting')).toBe(false);
    expect(isProtectedPath('/login')).toBe(false);
    expect(isProtectedPath('/')).toBe(false);
  });
});

describe('safeNextPath', () => {
  it.each([
    ['/en/account', '/en/account'],
    ['/hi/admin/courts?day=2', '/hi/admin/courts?day=2'],
    ['/account', '/hi/account'],
  ])('keeps same-origin path %s', (input, expected) => {
    expect(safeNextPath(input, 'hi')).toBe(expected);
  });

  it.each([
    null,
    undefined,
    '',
    'https://evil.example',
    '//evil.example',
    '/\\evil.example',
    'javascript:alert(1)',
  ])('falls back for unsafe value %s', (input) => {
    expect(safeNextPath(input, 'en')).toBe('/en/account');
  });
});

describe('loginPathFor', () => {
  it('builds a localized login URL with an encoded next path', () => {
    expect(loginPathFor('hi', '/hi/admin?x=1')).toBe('/hi/login?next=%2Fhi%2Fadmin%3Fx%3D1');
  });
});
