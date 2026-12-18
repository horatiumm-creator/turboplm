/**
 * The shape of one help article.
 *
 * This file is the frozen contract between the help shell and the people writing articles.
 * The shell (registry, search, the /help page, the header button) only ever reads these
 * fields, so an article is a plain data object with a render function hanging off it — no
 * component to mount, no route to register, nothing to wire up beyond one line in the
 * registry.
 */

/**
 * Which section of the help centre an article belongs to.
 *
 * These deliberately mirror the navigation rail in AppLayout — Product, Changes,
 * Manufacturing, Sourcing, Insights, Admin — plus two that have no menu of their own:
 * `getting-started` for a first day in the tool, and `concepts` for the vocabulary
 * (what THIS product means by a revision, an eBOM, an mBOM). Someone looking for help on
 * a page should find it filed under the same word they clicked to get there.
 */
export type HelpGroup =
  | 'getting-started'
  | 'concepts'
  | 'product'
  | 'changes'
  | 'manufacturing'
  | 'sourcing'
  | 'insights'
  | 'admin';

export interface HelpArticle {
  /** Unique, kebab-case. This is the URL: /help/<slug>. Changing it breaks saved links. */
  slug: string;
  title: string;
  group: HelpGroup;
  /** One sentence, shown in search results and on the index. Not a repeat of the title. */
  summary: string;
  /**
   * Extra search terms a reader might type: synonyms, the name another PLM system uses,
   * the old name for a screen. The title and summary are already searched, so these are
   * for the words that are NOT on the page.
   */
  keywords: string[];
  /**
   * App paths this article helps with, e.g. ['/parts', '/parts/:id'].
   *
   * `:param` segments match any single segment, so '/parts/:id' covers '/parts/42'. The
   * help button in the header uses these to offer the right article for wherever the
   * reader currently is.
   */
  appRoutes: string[];
  /**
   * The article body, rendered lazily — the registry imports every article at startup, so
   * holding the JSX behind a function keeps that to a list of small objects rather than a
   * tree of elements nobody has asked to see yet.
   */
  body: () => JSX.Element;
}
