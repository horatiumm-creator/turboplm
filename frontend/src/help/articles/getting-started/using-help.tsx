import type { HelpArticle } from '../../types';
import { Btn, H2, Note, P, Steps, UL } from '../../prose';

/**
 * The seed article.
 *
 * It exists so the registry has something to render before the real articles land, and it
 * documents the one thing the shell can describe with certainty: itself. Every claim below
 * is about HelpCentre.tsx and HelpButton.tsx in this same directory.
 */
export const article: HelpArticle = {
  slug: 'using-help',
  title: 'Using this help',
  group: 'getting-started',
  summary: 'How the help centre is organised, and how to find the page you need from inside the app.',
  keywords: ['help', 'documentation', 'docs', 'manual', 'support', 'search'],
  appRoutes: ['/help', '/help/:slug'],
  body: () => (
    <>
      <P>
        Help opens from the question-mark button in the header, on every screen. The button
        knows which page you are on: where an article covers that page it offers it by name,
        and <Btn>All help articles</Btn> underneath opens the centre.
      </P>

      <H2>Finding an article</H2>
      <Steps
        items={[
          {
            title: 'Open help from the header',
            detail:
              'The question-mark button sits beside the theme switch and the notification bell.',
          },
          {
            title: 'Search, or browse the groups',
            detail:
              'The search box matches article titles, summaries and keywords. Every word you type has to appear somewhere in the article, so adding a word narrows the list.',
          },
          {
            title: 'Follow See also at the foot of an article',
            detail: 'Related articles are listed there rather than scattered through the text.',
          },
        ]}
      />

      <H2>How it is organised</H2>
      <P>
        The groups match the navigation rail down the left of the app, so help for a screen is
        filed under the same word you clicked to reach it:
      </P>
      <UL
        items={[
          'Getting started and Concepts — the vocabulary, and a first pass through the tool.',
          'Product, Changes, Manufacturing, Sourcing, Insights — one group per menu.',
          'Admin — workspace settings, for whoever runs the workspace.',
        ]}
      />

      <Note>
        Every article has its own address: /help/ plus the article name. Links to a specific
        article keep working, so they are safe to paste into a ticket or a message.
      </Note>
    </>
  ),
};
