import type { HelpArticle } from '../../types';
import { Btn, Em, H2, H3, Link, Note, OL, P, Path, Role, SeeAlso, Steps, Strong, Term, UL, Warn } from '../../prose';

export const article: HelpArticle = {
  slug: 'rfqs-and-quotes',
  title: 'Requests for quote, quotes and awards',
  group: 'sourcing',
  summary:
    'Putting parts out to quote, inviting suppliers, comparing what comes back and awarding a line.',
  keywords: [
    'rfq',
    'rfx',
    'tender',
    'bid',
    'quotation',
    'sourcing event',
    'award',
    'lowest price',
    'moq',
    'lead time',
  ],
  appRoutes: ['/rfqs', '/rfqs/:id'],
  body: () => (
    <>
      <P>
        A <Term word="request for quote">
          a numbered list of parts and quantities you want priced, sent to named suppliers
        </Term>{' '}
        is the unit of work here. It is numbered RFQ-10001 upwards, and it moves through five
        states: Draft, Sent, Closed, Awarded and Cancelled. Which state it is in decides what
        you can do to it, so most of the surprises on this screen come from that.
      </P>

      <H2>Building the request</H2>
      <Steps
        items={[
          {
            title: 'Choose New RFQ on the Requests for quote page',
            detail:
              'Title is required; description and a Quotes due date are optional. It is created as a Draft and you land on its page.',
          },
          {
            title: 'Add the parts with Add line',
            detail:
              'One line per part: search for the part, give a quantity, and optionally a target unit price and notes about finish, packaging or tolerances.',
          },
          {
            title: 'Invite the suppliers you want prices from',
            detail: 'The Suppliers invited card is at the foot of the page.',
          },
          {
            title: 'Send it',
            detail:
              'Send to suppliers moves it to Sent and stamps the sent date. That is the point at which invited suppliers can see it and quotes can be recorded.',
          },
        ]}
      />
      <P>
        Lines can only be added or removed while the request is a Draft. Once it is sent, both
        the <Btn>Add line</Btn> button and the per-line delete disappear, and the server
        refuses the change with <Em>RFQ RFQ-10001 is SENT — lines can only be edited in draft</Em>.
        The same applies to the header: <Btn>Edit</Btn> is a Draft-only action.
      </P>
      <P>
        A part can appear only once on a request. A second line for the same part is refused
        with <Em>Part is already on this RFQ</Em> — if you want two quantities priced, that is
        two requests, or a note on the one line.
      </P>
      <Warn>
        A request with no lines cannot be sent: <Em>Add at least one line before sending</Em>.
        The <Btn>Send to suppliers</Btn> button is disabled until there is at least one, with a
        tooltip saying so.
      </Warn>

      <H2>Inviting suppliers</H2>
      <P>
        The <Path>Suppliers invited</Path> card lists who has been asked, whether they can
        actually sign in, and whether they have responded. Pick a supplier from the dropdown
        and choose <Btn>Invite</Btn>. Only active suppliers are offered, and only those not
        already invited.
      </P>
      <UL
        items={[
          'Invitations can be added while the request is Draft or Sent. Once it is Closed, Awarded or Cancelled the server refuses with "…is CLOSED and cannot take new invitations".',
          'While the request is still a Draft the card carries a reminder that invited suppliers see it only once it is sent. Preparing the invitation list before sending is the normal way round.',
          'The Portal access column shows how many accounts that supplier has that can sign in. A "No portal account" tag means the invitation exists but nobody can act on it — add an account on the Suppliers page first.',
          'Responded flips to Quoted, with a date, the moment that supplier submits a price through the portal.',
        ]}
      />
      <Warn>
        An invitation cannot be withdrawn once that supplier has quoted:{' '}
        <Em>This supplier has already quoted — delete their quotes first</Em>. Removing it would
        leave the quote with nothing to say where it came from. Delete the quotes on the line
        first if you genuinely need to undo the invitation.
      </Warn>

      <H2>Collecting quotes</H2>
      <P>Prices reach the request one of two ways, and they mix freely.</P>
      <OL
        items={[
          <>
            <Strong>You record them.</Strong> Once the request is Sent, each line grows an{' '}
            <Btn>Add quote</Btn> action. Fill in the supplier, unit price, currency, and
            optionally lead time in days, minimum order quantity and notes. This is the path
            for a price that arrived by email or over the phone.
          </>,
          <>
            <Strong>The supplier enters it.</Strong> A supplier with a portal account signs in
            separately, sees only the requests they were invited to, and submits a price per
            line. Their submission lands as a normal quote on this page.
          </>,
        ]}
      />
      <P>
        Quotes cannot be recorded before the request is sent — the server answers{' '}
        <Em>Send the RFQ before recording quotes</Em> — and not at all once it is Cancelled.
      </P>
      <P>
        One quote per supplier per line. Recording a second internally is refused with{' '}
        <Em>This supplier has already quoted this line</Em>; if the price has moved, delete the
        old quote and record the new one. A supplier replacing their own quote through the
        portal is different and needs no intervention: their re-submission overwrites their
        previous price, which is the expected behaviour when a quote is revised.
      </P>
      <Note>
        <Btn>Close for quotes</Btn> moves a Sent request to Closed. That stops the portal
        accepting new or withdrawn quotes, but you can still record quotes internally and
        still award. Use it when the deadline has passed and you want the prices to stop
        moving underneath the comparison.
      </Note>

      <H2>Comparing what came back</H2>
      <P>
        The line table shows how many quotes each line has and its best price. Expand a line
        (the arrow at the start of the row, available once it has at least one quote) to get
        the comparison table: supplier, unit price, extended price for the line quantity, lead
        time, minimum order quantity and notes, ordered cheapest first.
      </P>
      <P>
        The cheapest quote on each line is highlighted and tagged <Strong>lowest</Strong>. Where two or
        more suppliers quote exactly the same unit price, <Strong>all</Strong> of them are tagged —
        nothing invents a winner. Extended price is simply unit price multiplied by the line
        quantity, so a low unit price with a punishing minimum order quantity still reads as
        cheap in that column; the MOQ and lead time columns are there because price alone
        rarely decides it.
      </P>

      <H2>Awarding</H2>
      <P>
        Award is per line, not per request. In the expanded comparison, <Btn>Award</Btn> next
        to a quote gives that line to that supplier and stamps the date. The line then shows a
        gold tag with the winning supplier's name.
      </P>
      <UL
        items={[
          'You can only award to a supplier that has actually quoted that line. Anything else is refused with "That supplier has not quoted this line".',
          'The request must be Sent or Closed to award. A Draft or Cancelled request cannot be awarded.',
          'When every line has been awarded, the request moves to Awarded on its own — and is stamped closed at the same time if it was still open.',
          'Awarding is not reversible from this screen: once a line is awarded, its Award and delete actions are gone.',
        ]}
      />
      <Warn>
        A quote cannot be deleted once its line is awarded:{' '}
        <Em>This line is already awarded — quotes are locked</Em>. The prices you compared are
        the evidence for the decision, so they are frozen with it.
      </Warn>

      <H3>Cancelling</H3>
      <P>
        <Btn>Cancel RFQ</Btn> is available from Draft, Sent or Closed and is final — a
        cancelled request cannot be sent, quoted or awarded, and cannot be moved back. Use it
        when the requirement goes away, not to correct a mistake in a draft.
      </P>

      <H2>Who can do what</H2>
      <P>
        Everything above needs at least <Role>ENGINEER</Role>. A <Role>VIEWER</Role> sees the
        request, its lines and the full comparison — including who was invited, who quoted and
        who won — but gets a read-only notice at the top of the page and no action buttons.
      </P>
      <P>
        Requests are listed on <Link to="/rfqs">the Requests for quote page</Link>, filterable
        by status, with the line and quote counts on each row.
      </P>

      <SeeAlso
        slugs={['suppliers-and-manufacturers', 'working-with-parts']}
      />
    </>
  ),
};
