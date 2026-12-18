import type { HelpArticle } from '../../types';
import {
  Btn,
  Em,
  Field,
  H2,
  H3,
  Link,
  Msg,
  Note,
  P,
  Path,
  Role,
  SeeAlso,
  Steps,
  Strong,
  Term,
  UL,
  Warn,
} from '../../prose';

export const article: HelpArticle = {
  slug: 'waivers',
  title: 'Waivers',
  group: 'manufacturing',
  summary:
    'Bounded permission, granted in advance by a named person, to ship something that does not match its released design — and how that differs from a deviation report.',
  keywords: [
    'waiver',
    'concession',
    'deviation',
    'deviation permit',
    'exception',
    'departure',
    'ship as is',
    'use as is',
    'allowance',
    'quantity limit',
    'expiry',
    'expires',
    'retrospective',
    'self approval',
    'segregation of duties',
    'separation of duties',
    'wvr',
  ],
  appRoutes: ['/waivers'],
  body: () => (
    <>
      <P>
        <Term word="waiver">bounded permission, granted in advance by a named person, to ship
        something that does not match its released design</Term>. It names the part, says why the
        departure is acceptable, and — this is the part that makes it a waiver rather than a note
        — says over how much production: a quantity, a date, or both.
      </P>
      <P>
        It is <Em>not</Em> a deviation report. The <Path>As-built vs as-designed</Path> card on a
        build unit compares what was actually consumed against the eBOM it was meant to be built
        to. That is an observation, after the fact, and it carries no approval and no authority —
        nobody signed it, and it permits nothing. A waiver is the opposite kind of document: a
        decision taken <Strong>before</Strong> the units ship, by somebody other than the person
        asking, for a measured amount of production.
      </P>
      <Warn>
        The two must never be read for each other. A deviation on a unit tells you something
        happened; it does not tell you anybody agreed to it. A pile of deviations with no waiver
        behind them is not a set of approved departures, it is a set of unapproved ones that
        nobody has decided about yet.
      </Warn>
      <P>
        The register is at <Path>Manufacturing &rsaquo; Waivers</Path>. Waivers are numbered{' '}
        <Field>WVR-10001</Field> upward from your organisation&rsquo;s own sequence.
      </P>

      <H2>Who can do what</H2>
      <P>
        A waiver is not one of the access-controlled item types; the <Em>part</Em> it waives is.
        Requesting, approving, rejecting, closing and recording usage are all treated as writing
        that part&rsquo;s engineering record, because granting or consuming permission to depart
        from a design is exactly that. So the gate is the part&rsquo;s own write access: a part you
        cannot read answers 404 as though the waiver were not there, and one you can read but not
        change answers 403.
      </P>
      <P>
        A <Role>VIEWER</Role> can read the register and open any waiver, but sees none of the
        action buttons — no <Btn>Request a waiver</Btn>, no <Btn>Approve</Btn>, no{' '}
        <Btn>Record a usage</Btn>.
      </P>

      <H2>Requesting one</H2>
      <Steps
        items={[
          {
            title: 'Press Request a waiver',
            detail: 'Top right of the register.',
          },
          {
            title: 'Say what departure is being permitted',
            detail:
              'Title is the one-line version. Justification is why this departure is acceptable and over what production — it is the field an auditor reads first, and it survives a rejection.',
          },
          {
            title: 'Pick the part',
            detail:
              'Search by part number or name. This cannot be changed afterwards, so get it right now.',
          },
          {
            title: 'Link an ECN if there is one',
            detail:
              'Optional. Use it when the waiver covers production while a change is in flight.',
          },
          {
            title: 'Set the bound — a quantity, a date, or both',
            detail:
              'Quantity limit is a positive whole number of units. Expires at is a date and time. At least one is required.',
          },
          {
            title: 'Press Create',
            detail:
              'The waiver is created as a Draft and its detail opens. A draft permits nothing yet.',
          },
        ]}
      />

      <H3>Why it has to be bounded</H3>
      <P>
        Both bounds are optional and at least one is required. Submit neither and the server
        refuses with <Msg>A waiver must be bounded: set a quantityLimit, an expiresAt, or both</Msg>.
      </P>
      <P>
        That is not form validation being fussy. A waiver with no quantity and no date is permanent,
        unmeasured permission to ship something that does not match its drawing — which is not a
        waiver at all, it is a quiet amendment to the design that never went through a change order.
        The bound is the whole difference between &ldquo;we accepted forty of these&rdquo; and
        &ldquo;we stopped building to the drawing&rdquo;.
      </P>
      <P>
        A quantity that is not a positive whole number is refused with{' '}
        <Msg>quantityLimit must be a positive whole number of units</Msg>. Both bounds are also
        enforced by the database; the route checks them first so that a plain bad request comes back
        as one rather than as a server fault.
      </P>
      <Note>
        On an edit, the bound is re-checked against the <Em>merged</Em> result, not just the fields
        you sent. Clearing <Field>Quantity limit</Field> on a waiver that has no date is therefore
        refused with the same sentence — the edit would have left it unbounded.
      </Note>

      <H3>A past expiry date is accepted on purpose</H3>
      <P>
        Nothing stops you setting <Field>Expires at</Field> to a date that has already gone, and
        there is no warning. A retrospective waiver is a real document: it records that a departure
        which already happened was reviewed and accepted. Refusing to let anyone write that down
        would not make the departure go away, it would just leave it undocumented.
      </P>
      <P>
        What a retrospective waiver cannot do is permit a future shipment, and it does not — it
        reports as <Field>Expired</Field> the moment it is approved, and recording a usage against
        it is refused.
      </P>

      <H2>The lifecycle</H2>
      <P>
        Draft &rarr; Pending &rarr; Approved, with Rejected and Closed as the two ends, and Expired
        computed rather than chosen.
      </P>
      <UL
        items={[
          <>
            <Strong>Draft</Strong> — yours to edit or delete. <Btn>Submit for approval</Btn> moves
            it on. A draft permits nothing: recording a usage against it is refused with{' '}
            <Msg>Waiver WVR-10001 is DRAFT and permits nothing until it is approved</Msg>.
          </>,
          <>
            <Strong>Pending</Strong> — somebody has been asked to decide. Still editable, and{' '}
            <Btn>Approve</Btn> and <Btn>Reject</Btn> both appear.
          </>,
          <>
            <Strong>Approved</Strong> — the only state that permits anything. Usage can be recorded
            against it, and <Btn>Close</Btn> ends it early.
          </>,
          <>
            <Strong>Rejected</Strong> and <Strong>Closed</Strong> — terminal. Neither permits
            anything, and the refusal names which it is: <Msg>Waiver WVR-10001 was rejected</Msg>{' '}
            or <Msg>Waiver WVR-10001 was closed on 14 Oct 2026</Msg>.
          </>,
        ]}
      />
      <P>
        Every action checks the state it expects and says what it found:{' '}
        <Msg>Cannot approve: waiver WVR-10001 is DRAFT (requires PENDING)</Msg>. Only a Draft can
        be deleted — once submitted, the waiver is a record, and an approved one has units recorded
        against it whose rows would go with it, deleting the answer to &ldquo;what shipped under
        this exception&rdquo; along with the exception.
      </P>
      <Warn>
        The part cannot be re-pointed after creation. <Field>Part</Field> is disabled on an edit,
        and sending it anyway is refused with{' '}
        <Msg>A waiver&rsquo;s part cannot be changed — raise a waiver against the other part instead</Msg>.
        Re-pointing would carry this waiver&rsquo;s number, its justification and its place in
        somebody&rsquo;s approval queue onto a different design.
      </Warn>

      <H3>You cannot approve your own</H3>
      <P>
        If you requested it, <Btn>Approve</Btn> is refused with{' '}
        <Msg>You requested waiver WVR-10001, so you cannot approve it — a waiver must be approved
        by somebody other than the requester</Msg>. A bounded exception somebody granted themselves
        is not a control, it is a note to file; this record&rsquo;s entire value is that a second
        person looked at the departure and accepted it.
      </P>
      <P>
        An <Role>ADMIN</Role> is exempt, and that is deliberate rather than an oversight. A great
        many installations are one or two people, and they would otherwise have no way to approve any
        waiver at all — the practical alternative is not better separation of duties, it is somebody
        editing the row in the database, where nothing records who did it. The control the exemption
        keeps is <Strong>attribution</Strong>: the approver is stamped with the admin&rsquo;s own
        identity, the request is audited, and the register shows plainly in{' '}
        <Field>Requested by</Field> and <Field>Approved by</Field> that the same person asked and
        granted.
      </P>
      <P>
        Approving a waiver whose window has already closed is refused, naming the date:{' '}
        <Msg>Cannot approve waiver WVR-10001: it expired on 14 Oct 2026. Re-date it before
        approving.</Msg> Writing Approved onto a permission that permits nothing would leave a row
        in the register reading as live until somebody tried to use it.
      </P>

      <H3>A rejection keeps its reason</H3>
      <P>
        <Btn>Reject</Btn> asks for a <Field>Reason</Field> and will not proceed without one. The
        reason is <Strong>appended to the waiver&rsquo;s notes</Strong> with its author and date —{' '}
        <Msg>Rejected by Dana Ruiz on 14 Oct 2026: the clearance is load-bearing on this
        bracket</Msg> — and the notes are shown on the detail drawer.
      </P>
      <P>
        There is no separate rejection-reason field, and that is the point: why a bounded exception
        was refused is the one fact a rejected waiver has to keep. It is what stops the same request
        coming back next week, and it is what an auditor asks for. Appended rather than overwritten,
        so the justification the requester wrote survives beside the answer.
      </P>

      <H2>Recording what shipped under it</H2>
      <P>
        An approved waiver permits a measured amount of production, and the measurement is the list
        of units. <Btn>Record a usage</Btn> on the detail drawer adds one, under{' '}
        <Path>Units shipped under this waiver</Path>.
      </P>
      <Steps
        items={[
          {
            title: 'Press Record a usage',
            detail: 'Beside the Units shipped under this waiver heading.',
          },
          {
            title: 'Find the build unit',
            detail:
              'Search by serial or lot identifier. The list shows each unit with its part number and status.',
          },
          {
            title: 'Add a note if it helps',
            detail: 'Optional, and the place to say which batch or work order this was.',
          },
          {
            title: 'Press Record',
            detail: 'Used goes up by one and Remaining comes down by one.',
          },
        ]}
      />
      <P>One unit per waiver, and the unit has to be the right kind of unit. The refusals are:</P>
      <UL
        items={[
          <>
            <Msg>SN-0042 is already recorded against waiver WVR-10001</Msg> — one unit cannot spend
            the allowance twice, and two rows would double it in anything that counts them.
          </>,
          <>
            <Msg>SN-0042 is a unit of BRK-220, which neither is nor uses BRK-114 — waiver WVR-10001
            can only be consumed by a unit of that part or of an assembly that uses it</Msg>. The
            check walks upward through the structure; the unit&rsquo;s part is named only if you may
            see it, and if the walk hit its depth cap the message says so rather than claiming a
            structural conclusion it cannot support.
          </>,
          <>
            <Msg>Waiver WVR-10001 expired on 14 Oct 2026</Msg> or{' '}
            <Msg>Waiver WVR-10001 is fully consumed: all 50 units of its allowance have already
            been recorded</Msg> — each branch names the specific bound that stopped it, because
            &ldquo;cannot be used&rdquo; tells a planner nothing they can act on.
          </>,
        ]}
      />

      <H3>Remaining is computed, never stored</H3>
      <P>
        <Field>Remaining</Field> is the quantity limit minus the number of usage rows, worked out
        on every read. There is no counter column anywhere — one drifts the first time a row is
        deleted or two requests race, and the question actually asked when a unit comes back from
        the field, <Em>which units went out under this waiver</Em>, is one a counter cannot answer
        at all.
      </P>
      <Note>
        Because it is computed, a usage recorded in error can be undone. <Btn>Delete</Btn> on a
        usage row gives the allowance back: a fully consumed waiver that was reporting Expired goes
        back to Approved with one unit left. A stored terminal status would have made that
        unrecoverable, which is why it is not stored.
      </Note>
      <P>
        A waiver with no quantity bound shows <Field>&mdash;</Field> under Limit and Remaining,
        never <Field>0</Field> — zero reads as fully consumed, and no bound is not the same thing.
      </P>
      <P>
        <Field>Used</Field> and <Field>Remaining</Field> count <Em>every</Em> usage row, including
        ones whose build unit you may not read. A unit nobody here can name still spent a unit of
        the allowance.
      </P>

      <H2>Expiry bites with nobody acting</H2>
      <P>
        There is no background job in this product, and no refusal depends on one having run. Every
        read works out what the waiver <Em>is</Em> from its expiry date against the clock, and the
        consumption check does the same inside the transaction that would have written the row. The
        register is truthful the moment you open it, not the moment some overnight task last
        succeeded.
      </P>
      <P>
        Expiry overrides <Strong>Approved only</Strong>. Approved is the only state that permits
        anything, so it is the only one where a passed date changes what the record means. A Draft
        whose date has slipped stays a Draft — collapsing it to Expired would be actively harmful,
        because only a Draft or a Pending waiver can be edited, so the one repair it needs (re-date
        it) would be the one thing refused.
      </P>

      <H2>Reading the register</H2>
      <H3>Status is what the waiver is, not what the column says</H3>
      <P>
        The <Field>Status</Field> column shows the effective status — what the waiver is right now.
        An approved waiver whose date has passed, or whose allowance is spent, reads{' '}
        <Field>Expired</Field>. Where that differs from the value stored on the row, the stored one
        is shown quietly beside it as <Field>recorded: Approved</Field>, so the screen is not hiding
        a fact either. When a waiver cannot take one more unit, the reason appears under its status
        — the same sentence the refusal would give you.
      </P>
      <H3>The status filter applies expiry but not the quantity</H3>
      <P>
        Filtering by <Field>Approved</Field> can still return a fully consumed waiver, and the text
        beside the filter says so: <Em>Expiry is applied by this filter; a spent quantity is
        not.</Em> Deciding otherwise would need a count for every row, which the query cannot
        express, and filtering afterwards would make the total a lie. <Field>Remaining</Field> and
        the note under each status answer it exactly, per row.
      </P>
      <H3>A restricted row stays, and still counts</H3>
      <Warn>
        A waiver against a part you have no access to is redacted in place — shown as{' '}
        <Field>Restricted</Field> — and still counted. It is never dropped. A register that
        silently dropped the rows you hold no grant for would answer &ldquo;no outstanding
        exceptions&rdquo; when there are three, which is a dangerous situation reported as a safe
        one. The same applies to a restricted ECN on a waiver, and to a usage row whose build unit
        you cannot read.
      </Warn>
      <P>
        The count under the table is the number of waivers <Em>matching the filter</Em>, not the
        number of rows on the page, so a short page is never mistaken for a short register. Paging
        and redaction answer different questions: a redacted row still occupies its place in the
        total, which is what stops &ldquo;no outstanding exceptions&rdquo; being inferred from a
        page that simply ended.
      </P>
      <P>
        Open the <Link to="/waivers">waiver register</Link> to see where your organisation stands.
        A live waiver also surfaces as an advisory when somebody checks whether a revision of that
        part is ready to release — the person about to release it is the right person to be reminded
        that a departure is permitted and to check it still describes what they are releasing.
      </P>

      <SeeAlso
        slugs={[
          'build-units-genealogy-and-recall',
          'quality-ncrs-and-capas',
          'releasing-an-assembly',
          'access-groups-and-item-access',
        ]}
      />
    </>
  ),
};
