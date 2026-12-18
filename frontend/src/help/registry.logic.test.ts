import { describe, it, expect } from 'vitest';
import { articlesForRoute } from './registry';

/**
 * The help button's whole claim is "Help for THIS page".
 *
 * It is worth a test because the claim is easy to break silently: `:param` segments match any
 * single segment, so every article that claims `/parts/:id` also matches `/parts/duplicates`.
 * That turned a one-item menu into a twenty-one item index under a heading that said it was
 * about the page you were on — and nobody would see it unless they opened the menu on that
 * one route.
 */
describe('articlesForRoute', () => {
  it('offers exactly the article a page claims by its literal path', () => {
    expect(articlesForRoute('/waivers').map((a) => a.slug)).toEqual(['waivers']);
    expect(articlesForRoute('/qualifications').map((a) => a.slug)).toEqual(['supplier-qualification']);
  });

  it('does not let /parts/:id flood a literal path that sits under /parts', () => {
    const slugs = articlesForRoute('/parts/duplicates').map((a) => a.slug);
    expect(slugs).toEqual(['finding-duplicate-parts']);
  });

  it('still offers every wildcard match where nothing literal claims the route', () => {
    // A real part page genuinely relates to all of them, and there is no literal '/parts/42'.
    const slugs = articlesForRoute('/parts/42').map((a) => a.slug);
    expect(slugs).toContain('building-the-ebom');
    expect(slugs.length).toBeGreaterThan(1);
  });

  it('offers nothing rather than guessing on a route no article claims', () => {
    expect(articlesForRoute('/no-such-page')).toEqual([]);
  });

  it('every page that lost its explanatory prose still has an article to send people to', () => {
    // These are the routes whose on-page prose was removed in favour of contextual help. If
    // one of them ever stops matching, the explanation is gone from both places at once.
    for (const route of [
      '/waivers',
      '/qualifications',
      '/risks',
      '/obsolescence',
      '/substances',
      '/admin/access-groups',
      '/parts/duplicates',
    ]) {
      expect(articlesForRoute(route), `no help article for ${route}`).not.toHaveLength(0);
    }
  });
});
