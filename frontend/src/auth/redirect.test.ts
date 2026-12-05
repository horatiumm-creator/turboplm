import { describe, expect, it } from 'vitest';
import { getSafeRedirect } from './redirect';

describe('getSafeRedirect', () => {
  it('preserves an internal path and query string', () => {
    expect(getSafeRedirect({ from: { pathname: '/parts', search: '?page=2' } })).toBe(
      '/parts?page=2'
    );
  });

  it.each([
    { pathname: 'https://attacker.example/steal' },
    { pathname: '//attacker.example/steal' },
    { pathname: '/\\attacker.example/steal' },
    { pathname: '/parts', search: 'https://attacker.example' },
  ])('rejects unsafe redirect %#', (from) => {
    expect(getSafeRedirect({ from })).toBe('/');
  });

  it('falls back for malformed navigation state', () => {
    expect(getSafeRedirect(null)).toBe('/');
    expect(getSafeRedirect({ from: { pathname: 42 } })).toBe('/');
  });
});
