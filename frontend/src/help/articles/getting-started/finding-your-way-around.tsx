import type { HelpArticle } from '../../types';
import { Btn, Field, H2, H3, Link, Note, P, Path, Role, SeeAlso, UL } from '../../prose';

/**
 * Sources: components/AppLayout.tsx (the menu items, SEARCH_GROUPS, the 30-second notification
 * poll, the breakpoint behaviour), pages/Dashboard.tsx and pages/MyWork.tsx for
 * the card titles, routes/stats.ts (scoped counts, rule X3), routes/search.ts (2-character
 * minimum, five hits per group, manufacturer hits routing to the parts list), routes/mywork.ts
 * and routes/notifications.ts.
 */
export const article: HelpArticle = {
  slug: 'finding-your-way-around',
  title: 'Finding your way around',
  group: 'getting-started',
  summary:
    'What the Dashboard, My Work, the search box and the bell are for, and how the left-hand rail is organised.',
  keywords: [
    'navigation',
    'menu',
    'sidebar',
    'nav',
    'home',
    'inbox',
    'notifications',
    'bell',
    'alerts',
    'search',
    'find',
    'tour',
    'orientation',
    'first day',
  ],
  appRoutes: ['/', '/my-work'],
  body: () => (
    <>
      <P>
        The app has the same frame on every screen: a navigation rail down the left, a header
        across the top with search, Sponsor, the theme switch, help, the notification bell and
        your avatar, and the page itself in the middle. This article is the first hour — enough to
        start the day without reading anything else.
      </P>

      <H2>Dashboard</H2>
      <P>
        <Link to="/">The Dashboard</Link> is the state of the workspace at a glance. Six counts
        across the top — <Path>Total parts</Path>, <Path>In Work</Path>, <Path>In Review</Path>,{' '}
        <Path>Released</Path>, <Path>Process plans</Path> and <Path>Open changes</Path> — then
        three tables: <Path>Recent parts</Path>, <Path>My in-work revisions</Path> and{' '}
        <Path>Recent changes</Path>. Part numbers and change numbers in those tables are links
        straight to the item.
      </P>
      <Note>
        Every number on this page counts only what you are allowed to see. Where individual
        parts have been restricted, two people can open the Dashboard side by side and read
        different totals. That is the access control working, not a stale figure.
      </Note>

      <H2>My Work</H2>
      <P>
        <Link to="/my-work">My Work</Link> is the page to start the day on. The Dashboard says
        what is happening in the workspace; this one says what is waiting on you, and everything
        on it is scoped to your account.
      </P>
      <UL
        items={[
          <>
            <Path>Workflow tasks waiting on you</Path> — steps of a running workflow assigned to
            you, with the change order and the step name. Only tasks on the step that is
            currently live appear, because those are the only ones you can act on.
          </>,
          <>
            <Path>Stage approvals waiting on you</Path> — parts that somebody has asked to move to
            another stage, where you are an approver. Shown only when there are any.
          </>,
          <>
            <Path>Reviews waiting on you</Path> — change orders that are in review, where you
            are a reviewer and have not yet given a decision.
          </>,
          <>
            <Path>My in-work revisions</Path> — revisions you created that are still in work,
            with the change order managing each one where there is one.
          </>,
          <>
            <Path>My open change requests</Path> — change requests you raised that are still
            open.
          </>,
          <>
            <Path>My active ECNs</Path> — change orders you created that are still moving:
            draft, in review or approved.
          </>,
        ]}
      />
      <P>
        The two cards at the top carry a count in their title, so an empty pair of them means
        nothing is blocked on you. The three lists below them show the 20 most recent rows each;
        for the whole set, use the list page for that type — <Path>Changes &rsaquo; Change
        Requests</Path> or <Path>Changes &rsaquo; Change Orders</Path>.
      </P>

      <H2>The search box</H2>
      <P>
        The <Field>Search parts, documents, changes…</Field> box in the header searches the
        whole workspace. Type two characters or more and results appear grouped by type:{' '}
        <Path>Parts</Path>, <Path>Documents</Path>, <Path>Changes</Path>, <Path>Requests</Path>,{' '}
        <Path>Manufacturers</Path> and <Path>Requirements</Path>. Picking one takes you to the
        item.
      </P>
      <UL
        items={[
          'It matches numbers and names — a part number or part name, a document number or title, a change number or title, a requirement number or title, a manufacturer name.',
          'At most five hits per group, so it is a jump-to, not a report. Where you want the whole set, go to the list page for that type and filter there.',
          'Manufacturers have no page of their own, so a manufacturer hit takes you to the parts list; the count beside the name is how many parts are linked to them.',
          'Anything you are not allowed to see never appears here.',
        ]}
      />

      <H2>The notification bell</H2>
      <P>
        The bell carries your unread count and refreshes itself every thirty seconds, so you do
        not need to reload the page to see something arrive. Notifications come from change
        work: being assigned as a reviewer or given a workflow task, a decision landing on a
        change order you raised, a change order being approved, rejected, released or cancelled,
        a change request being accepted or rejected, a quality record or a project assigned to
        you, and a comment on a markup.
      </P>
      <UL
        items={[
          'Clicking an item marks it read and takes you to whatever it is about.',
          <>
            <Btn>Mark all read</Btn> clears the count without opening anything.
          </>,
          <>
            <Btn>Refresh</Btn> re-reads the list immediately rather than waiting for the next
            poll.
          </>,
        ]}
      />
      <Note>
        The panel shows the most recent few. Notifications are personal — you only ever see your
        own — and a <Role>VIEWER</Role> gets them and can clear them like anyone else, which is
        what makes a read-only account workable for a reviewer.
      </Note>

      <H2>The navigation rail</H2>
      <P>
        <Path>Dashboard</Path> and <Path>My Work</Path> sit at the top on their own. Everything
        else is grouped, and the groups match the way the work divides:
      </P>
      <UL
        items={[
          <>
            <Path>Product</Path> — Parts, Documents, Requirements, Materials, Substances, Risks
            (FMEA), BOM Compare, Baselines, Configurator.
          </>,
          <>
            <Path>Changes</Path> — Change Requests and Change Orders.
          </>,
          <>
            <Path>Manufacturing</Path> — Build Units, Traceability, Quality, Waivers, Service.
          </>,
          <>
            <Path>Sourcing</Path> — Suppliers, Qualifications, RFQs, Catalog Import,
            Obsolescence, ERP Exchange.
          </>,
          <>
            <Path>Projects</Path> — on its own, not inside a group.
          </>,
          <>
            <Path>Insights</Path> — Analytics and Activity.
          </>,
          <>
            <Path>Admin</Path> — Users, Access Groups, Attributes, Workflows, Signatures, Email,
            Catalog Mappings, Integration. The group only appears for an <Role>ADMIN</Role>, and
            typing one of its addresses as a non-admin returns you to the Dashboard.
          </>,
        ]}
      />
      <P>
        The group holding the page you are on opens itself, including when you arrive from
        search or from a link, so the rail always shows where you are. Closing a group stays
        your decision.
      </P>

      <H3>On a narrow screen</H3>
      <P>
        Below a tablet width the rail collapses to a column of icons, and choosing a destination
        collapses it again so the page gets the width back. The control at the foot of the rail
        expands and collapses it by hand. In the header the search field narrows and your name
        is dropped — the avatar beside it opens the same menu.
      </P>

      <SeeAlso
        slugs={['signing-in-and-your-account', 'using-help']}
      />
    </>
  ),
};
