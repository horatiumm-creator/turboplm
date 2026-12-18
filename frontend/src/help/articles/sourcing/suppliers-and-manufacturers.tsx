import type { HelpArticle } from '../../types';
import { Btn, Em, Field, H2, H3, Link, Note, P, Path, Role, SeeAlso, Steps, Strong, Term, UL, Warn } from '../../prose';

export const article: HelpArticle = {
  slug: 'suppliers-and-manufacturers',
  title: 'Suppliers and manufacturers: two different lists',
  group: 'sourcing',
  summary:
    'Who you buy from is kept apart from who makes the part, and each lives on its own screen.',
  keywords: [
    'aml',
    'approved manufacturer list',
    'avl',
    'vendor',
    'mpn',
    'supplier portal',
    'portal account',
    'invitation',
    'preferred',
    'second source',
  ],
  appRoutes: ['/suppliers', '/parts/:id'],
  body: () => (
    <>
      <P>
        TurboPLM keeps two lists that are easy to confuse, because in conversation both get
        called "the vendor".
      </P>
      <UL
        items={[
          <>
            <Term word="Supplier">
              a company you buy from and that quotes you. It has a code, a contact and a
              running count of the quotes it has given. Suppliers live on{' '}
              <Link to="/suppliers">the Suppliers page</Link> and are what a request for quote
              is sent to.
            </Term>
          </>,
          <>
            <Term word="Manufacturer">
              the company whose part number you are specifying. It has no contact details and
              no quotes. Manufacturers are recorded against a part, on the part's Sourcing
              tab.
            </Term>
          </>,
        ]}
      />
      <P>
        The same company can appear in both lists — a distributor who quotes you, and a
        manufacturer whose part number you have approved — and that is normal. They are
        separate records because they answer separate questions: who will sell it to me, and
        what am I allowed to buy.
      </P>

      <H2>The supplier list</H2>
      <P>
        <Path>Sourcing &rsaquo; Suppliers</Path> is one flat table: <Field>Code</Field>,{' '}
        <Field>Supplier</Field>, <Field>Contact</Field>, <Field>Email</Field>, the number of
        quotes they have given, and a status of Active or Inactive. There is no paging and no
        search — the list is meant to stay short enough to read.
      </P>
      <P>
        <Btn>Add supplier</Btn> asks for a code and a name; contact, contact email and notes
        are optional. The code is 2 to 20 letters, digits or hyphens, is stored in upper case,
        and <Strong>cannot be changed afterwards</Strong> — it is what identifies the supplier on
        quotes, so the field is disabled once the supplier exists. A code already in use is
        refused with <Em>Supplier code ACME-MFG already exists</Em>.
      </P>
      <P>
        The pencil icon reopens the supplier for editing, and only then does an{' '}
        <Field>Active</Field> switch appear. Turning it off is how a supplier leaves the
        picture: an inactive supplier still shows on every quote it has already given, but is
        no longer offered when you record a quote or invite someone to a request for quote.
      </P>
      <Note>
        There is no way to delete a supplier, deliberately. A supplier that has quoted is part
        of the commercial record of a decision, and deleting it would leave quotes and awards
        pointing at nothing. Deactivate instead.
      </Note>
      <P>
        Everything on this page is read-only for a <Role>VIEWER</Role>: the buttons are not
        rendered, and the server refuses the write as well.
      </P>

      <H2>Manufacturers and the approved manufacturer list</H2>
      <P>
        Open a part and choose the <Path>Sourcing</Path> tab. What you see there is that
        part's <Term word="approved manufacturer list">
          the manufacturer part numbers that are acceptable for this part
        </Term>{' '}
        — commonly shortened to AML — plus the part's unit cost, which you can edit in place
        from the same tab.
      </P>
      <P>
        <Btn>Add manufacturer part</Btn> records one entry:
      </P>
      <UL
        items={[
          <>
            <Field>Manufacturer</Field> — type to search the existing manufacturers. If the
            company is not there yet, type the name into the box at the foot of the dropdown
            and use <Btn>New manufacturer</Btn>. Manufacturer names are unique across the
            workspace, so a name that already exists is refused rather than duplicated.
          </>,
          <>
            <Field>Manufacturer part number</Field> — the manufacturer's own number, at most
            80 characters. Required.
          </>,
          <>
            <Field>Status</Field> — Preferred, Approved, Alternate or Obsolete. New entries
            default to Approved.
          </>,
          <>
            <Field>Description</Field> — optional, for the detail that distinguishes one entry
            from another (packaging, tolerance grade, finish).
          </>,
        ]}
      />
      <P>
        The list is sorted with Preferred first, then Approved, Alternate and Obsolete, and
        alphabetically by part number inside each group. That ordering is the point of the
        status field: whoever is buying reads down the list and stops at the first line they
        can get.
      </P>
      <P>
        The same manufacturer part number cannot be recorded twice against one part. A repeat
        is refused with <Em>This manufacturer part is already listed for the part</Em>. The same
        manufacturer appearing twice with two <Em>different</Em> part numbers is fine, and is
        how a second source is usually recorded.
      </P>
      <P>
        Changing an entry lets you edit the part number, status and description, but not the
        manufacturer — to move a part number to a different company, remove the entry and add
        it again. Removing an entry asks for confirmation and takes it off the list; it does
        not touch the manufacturer record itself, which stays available to every other part.
      </P>

      <H2>Giving a supplier access to their own quotes</H2>
      <P>
        A supplier can enter their own prices instead of emailing them to you, without getting
        anywhere near the PLM. That is what a <Term word="portal account" /> is for.
      </P>
      <Steps
        items={[
          {
            title: 'Open the supplier row on the Suppliers page',
            detail:
              'The people icon at the end of the row opens the Portal accounts dialog for that supplier.',
          },
          {
            title: 'Enter a contact name and email, then choose Invite',
            detail:
              'One account per named person, not one per company — the email address must be unique across all portal accounts, and a repeat is refused with "…already has a portal account".',
          },
          {
            title: 'Copy the invitation link and send it to your contact',
            detail:
              'The link appears in a green panel with a Copy button. It is single-use and valid for fourteen days.',
          },
          {
            title: 'They set a password and sign in',
            detail:
              'The link opens Set your password on the supplier portal. Passwords must be at least 12 characters. After that they sign in at the portal, not at the PLM.',
          },
        ]}
      />
      <Warn>
        The invitation link is shown exactly once. Close the dialog and it is gone — no later
        screen and no API response will show it again. If you lose it, use <Btn>Reissue</Btn>{' '}
        on that row, which issues a fresh link and <Strong>invalidates the previous one</Strong>. Reissue
        also clears any password already set, so it doubles as the way back in for a supplier
        who is locked out — but it does log them out of the account until they accept again.
      </Warn>
      <P>
        The status column reads Invited (with the expiry date in its tooltip) until the
        invitation is accepted, then Active, and Disabled once the Enabled switch is turned
        off. As with suppliers themselves, deactivate rather than delete: a person who has
        submitted a quote is part of the record of that quote.
      </P>

      <H3>What that account can and cannot see</H3>
      <P>
        This is the part worth being sure about before you invite anyone. A portal account is
        not a limited PLM login — it is a different kind of account altogether, and the
        separation is enforced in the server's middleware rather than screen by screen.
      </P>
      <UL
        items={[
          'They sign in on a separate Supplier Portal page with a separate session. A portal session cannot reach any PLM screen or endpoint, and a PLM session — including an administrator’s — cannot reach the portal. The two can be open in the same browser at once without interfering.',
          'They see only the requests for quote they were invited to, and only once those have been sent. A draft request is invisible to them even after the invitation exists, so you can line the invitations up before you are ready to send.',
          'A request they were not invited to reports "Request for quote not found" rather than refusing them — the portal does not confirm that it exists.',
          'On a request they can see, they see the lines, the quantities and their own prices. Competitors’ prices, how many quotes have come in, and which quote is lowest are all withheld.',
          'They are never told who won. A line awarded to someone else shows as awarded with no supplier named; a line awarded to them says so.',
        ]}
      />
      <P>
        A supplier submits or updates their price while the request is Sent. Re-submitting
        replaces their previous price rather than adding a second one, and they can withdraw
        their own quote up until the request stops accepting changes or the line is awarded.
      </P>
      <Note>
        An invitation and a portal account are two different things. Inviting a supplier to a
        request for quote does not create a login, and the Suppliers invited card on the
        request shows a <Strong>No portal account</Strong> tag when nobody at that company can actually
        sign in. Add the account here first, then invite.
      </Note>

      <SeeAlso slugs={['rfqs-and-quotes', 'working-with-parts']} />
    </>
  ),
};
