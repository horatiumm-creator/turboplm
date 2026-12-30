import type { HelpArticle } from '../../types';
import {
  Btn,
  Field,
  H2,
  H3,
  Link,
  Em,
  Note,
  OL,
  P,
  Path,
  Role,
  SeeAlso,
  Steps,
  Term,
  UL,
  Warn,
} from '../../prose';

/**
 * Sources for every claim below:
 *   backend/src/routes/ecns.ts       — numbering, edit gates, one-active-ECN, start change,
 *                                      the transition machine, the atomic release gate
 *   backend/src/routes/parts.ts      — the managed-revision refusal (rule E7)
 *   frontend/src/pages/EcnList.tsx   — "New ECN" modal fields
 *   frontend/src/pages/EcnDetail.tsx — every button label and card title used here
 *   frontend/src/pages/EcnReport.tsx — what the printable notice actually contains
 */
export const article: HelpArticle = {
  slug: 'change-orders',
  title: 'Change orders: affected items, effectivity and release',
  group: 'changes',
  summary:
    'The record that moves a design from one released revision to the next, and releases every part it touches at the same moment.',
  keywords: [
    'ecn',
    'ecn-10001',
    'eco',
    'engineering change notice',
    'engineering change order',
    'start change',
    'disposition',
    'scrap',
    'rework',
    'obsolete',
    'cut-in',
  ],
  // '/ecns/:id/report' is intentionally absent: the printable report renders outside
  // AppLayout, so the header help button is not on that screen and the entry could never fire.
  appRoutes: ['/ecns', '/ecns/:id'],
  body: () => (
    <>
      <P>
        A change order is the thing that actually moves a design forward. It collects the parts
        being changed, it creates the working revision for each of them, it carries the reason
        and the manufacturing instructions, and when it is released every one of those revisions
        becomes Released in the same instant. Nothing half-releases: either the whole change goes
        out or none of it does.
      </P>
      <P>
        Change orders live under <Path>Changes &rsaquo; Change Orders</Path>, listed with the
        heading "Engineering Changes". Numbers run from <Term word="ECN-10001" /> upwards and are
        allocated when the record is created.
      </P>

      <H2>Creating one</H2>
      <P>
        <Btn>New ECN</Btn> on the list opens the "New engineering change" dialog. Only{' '}
        <Field>Title</Field> is required (at most 200 characters); the other four fields can be
        filled in later, while the change order is still in Draft.
      </P>
      <UL
        items={[
          <>
            <Field>Priority</Field> — Low, Medium, High or Critical. Medium by default. It is a
            signal to reviewers, not a rule the tool enforces.
          </>,
          <>
            <Field>Effectivity date</Field> — when the change takes effect in manufacturing. Leave
            it empty and the release date is stamped in when the change order is released.
          </>,
          <>
            <Field>Reason for change</Field> — why this is being done: root cause, customer
            request, cost down. It prints on the change notice.
          </>,
          <>
            <Field>Description</Field> — a summary of the change itself.
          </>,
        ]}
      />
      <P>
        A change order can also arrive already populated: accepting a change request creates one,
        and so does <Btn>Raise ECN from this NCR</Btn> on a nonconformance. See{' '}
        <Link to="/help/change-requests">Change requests</Link>.
      </P>

      <Note>
        Those four header fields, plus the title, can be edited only while the change order is in
        Draft. The <Btn>Edit</Btn> button disappears once it is submitted, and the server refuses
        the write with "ECN ECN-10001 is IN_REVIEW and cannot be modified". Get the reason and the
        effectivity right before submitting, or reject the change order back to Draft to fix them.
      </Note>

      <H2>Affected parts</H2>
      <P>
        The <Path>Affected parts</Path> card is the substance of the change order. Each row is
        one part, the revision it is changing from, the revision it is changing to, what changes,
        and what happens to stock that has already been made.
      </P>
      <Steps
        items={[
          {
            title: (
              <>
                Click <Btn>Add part</Btn>
              </>
            ),
            detail:
              'Only available while the change order is in Draft. Search by part number or name.',
          },
          {
            title: (
              <>
                Write the <Field>Change description</Field>
              </>
            ),
            detail:
              'What changes on this specific part. It appears in the affected items table on the printed notice, so it is what the shop reads.',
          },
          {
            title: (
              <>
                Set <Field>Disposition of existing stock</Field>
              </>
            ),
            detail:
              'Use as is, Rework, Scrap or Return to vendor. Use as is unless you choose otherwise. This is a record of the decision — the tool does not act on it.',
          },
        ]}
      />
      <P>
        The "From rev" column fills itself in with the part's latest released revision at the
        moment you add it, or stays empty for a part that has never been released. The change
        description and disposition stay editable in Draft and In Review, so a reviewer's comment
        can be absorbed without sending the change back. Removing a part is Draft-only.
      </P>

      <Warn>
        A part can be on only one active change order at a time — active meaning Draft, In Review
        or Approved. Adding a part that is already on another one is refused with "Part P-10004 is
        already on active ECN ECN-10007". Two change orders editing the same part would each
        produce a next revision, and the second to release would quietly discard the first. Open
        ECN-10007 and either add your change there, or wait for it to release and then start
        yours.
      </Warn>

      <H2>Start change — where the new revision comes from</H2>
      <P>
        Adding a part to a change order does not yet change anything. <Btn>Start change</Btn> on
        the row is what produces the revision people will actually edit. It is available while the
        change order is in Draft or In Review, and it does one of two things depending on the
        part's latest revision:
      </P>
      <UL
        items={[
          'If the latest revision is already In Work, it is adopted as the "to" revision rather than a second one being made. Work that had already started is not orphaned.',
          'If the latest revision is Released or Obsolete, the next revision letter is created — A becomes B — as In Work, with the previous revision\'s BOM lines copied across (including their alternates and any variant option conditions) and its process plan copied with every operation and operation material.',
        ]}
      />
      <P>
        Either way the row's "To rev" column fills in, and <Btn>Open revision</Btn> takes you
        straight to it. Where both a from and a to revision exist, <Btn>Compare</Btn> opens the
        BOM comparison between them — the quickest way to show a reviewer exactly what moved.
      </P>
      <P>
        Two refusals are worth knowing. If the part's latest revision is In Review, you get
        "Latest revision of P-10004 is in review — resolve it first": approve or reject that
        revision, then start the change. If the part has no revisions at all, "Part has no
        revisions to change" — create the first revision on the part itself.
      </P>

      <Note>
        Once a revision belongs to an active change order, the part page stops offering its own
        lifecycle buttons and shows "This revision is managed by ECN-10001 (Draft) — progress the
        change through the ECN" instead. Editing the BOM and the process plan of an In Work
        revision carries on as normal; it is only submit, approve, reject and obsolete that move
        to the change order. That is the point of the change order: one release decision covering
        every part in it.
      </Note>

      <H2>The lifecycle</H2>
      <OL
        items={[
          'Draft — the change order is being assembled. Header and items are editable, parts can be added and removed.',
          'In Review — reviewers or an approval workflow are looking at it. Item details stay editable; the header does not.',
          'Approved — the decision is made and the change is waiting to go out.',
          'Released — every affected revision is Released and the change order is closed.',
        ]}
      />
      <P>
        <Btn>Submit for review</Btn> moves Draft to In Review, <Btn>Approve</Btn> moves In Review
        to Approved, <Btn>Release changes</Btn> moves Approved to Released. <Btn>Reject</Btn>{' '}
        sends it back to Draft, keeping everything on it. <Btn>Cancel ECN</Btn> is offered in
        Draft, In Review and Approved; a cancelled change order is finished, and the working
        revisions it created stay behind as ordinary In Work revisions that another change order
        can adopt.
      </P>
      <P>Two gates sit on the way through:</P>
      <UL
        items={[
          'Submit needs at least one affected part — "Add at least one affected part before submitting".',
          'Approve needs every affected part to have a working revision — "Cannot approve: no working revision for: P-10004, P-10009". Use Start change on the rows that are still showing "not started".',
        ]}
      />
      <P>
        Approve can also be refused because of who has not signed off yet — see{' '}
        <Link to="/help/reviews-and-approval-workflows">Reviews and approval workflows</Link> —
        or, where an administrator has configured electronic signature requirements for change
        orders, with "Cannot approve: signatures outstanding for: …".
      </P>

      <H2>Release</H2>
      <P>
        <Btn>Release changes</Btn> is one step and it is all-or-nothing. The confirmation lists
        every revision that is about to go out, from rev to to rev, and the effectivity date that
        will be stamped. In a single transaction every "to" revision becomes Released, the change
        order becomes Released, and the effectivity date is stamped with the release date if you
        never set one — unless the change order cuts in from a serial number instead, in which
        case it is left empty.
      </P>
      <Warn>
        Release is refused when an affected revision has a child part with no released revision:
        "Cannot release: child parts without a released revision: P-10021". Releasing an assembly
        whose child has never been released would ship a parts list nobody can build to. Either
        release that child first, or add it to this same change order — a child that is itself an
        affected item releases in the same transaction and no longer blocks the parent.
      </Warn>
      <P>
        Two smaller refusals come from the same gate: a "to" revision that is no longer In Work or
        In Review (someone released or obsoleted it another way), and a concurrent edit, which
        answers "a revision was changed concurrently — reload and try again". Nothing is
        half-applied in either case.
      </P>

      <H3>Effectivity</H3>
      <P>
        <Field>Effectivity date</Field> is the cut-in: the date from which manufacturing should
        build to the new revisions. Releasing the change order writes it onto every revision it
        releases, as that revision's effective date, so the two always say the same thing.
      </P>
      <P>
        A date in the future phases the change in. The revisions release now — they show as
        Released, and the change order is closed — but an assembly that uses the part keeps
        listing the revision this one replaces until the date arrives. On the date the new
        revision takes over on its own, with nobody pressing anything. A date today or in the
        past, or no date at all, means the new revisions are current the moment they release.
      </P>
      <P>
        The part's own page still opens on the new revision, tagged{' '}
        <Em>Released, in force from</Em> that date, so what is waiting is visible rather than
        hidden. It is the bills of materials above it that stay put.
      </P>
      <Note>
        A phase-in postpones a replacement, not an introduction. A part being released for the
        first time has no earlier revision to fall back on, so it is current straight away
        whatever date the change order carries — the alternative would be an assembly listing a
        part with no revision at all, which is a dead line rather than a cautious one.
      </Note>
      <P>
        Where a parent and its child are released by the same change order, the parent is pinned
        to the child released beside it, not to the revision this change order replaced — a
        change approved as one piece of work phases in as one piece of work.
      </P>
      <P>
        What the date does not do is police the shop floor: nothing stops a unit being built to
        either side of it. It decides which revision the system shows as current, and it is a
        record for the people downstream.
      </P>
      <P>
        A change order cuts in either by date or from a serial number, never both — a record
        claiming both leaves nobody able to say which units carry the change, so the tool refuses
        it. The serial cut-in is held on the change order and set through the API; the change
        order screen and the printed notice show the date.
      </P>

      <H2>Change impact</H2>
      <P>
        The <Path>Change impact — where the affected parts are used</Path> card answers the
        question nobody remembers to ask: what else does this touch. For each affected part it
        lists every parent assembly that uses it, with the parent revision and the quantity. Use
        it before submitting to work out who needs to review the change, and after approval to
        work out who needs telling.
      </P>

      <H2>The printed notice</H2>
      <P>
        <Btn>Print notice</Btn> opens a clean printable page with no app furniture: the number,
        title, status, priority, effectivity, reason and description; the affected items table
        with from and to revisions, change descriptions and dispositions; the approvals table with
        each reviewer's decision, comment and date; the where-used impact; and, where electronic
        signatures are configured, a signature block with printed name, role, date, method and the
        signed content fingerprint. <Btn>Print</Btn> sends it to the printer or a PDF.
      </P>

      <H2>Deleting</H2>
      <P>
        <Btn>Delete</Btn> appears only on a Draft change order where no item has had its change
        started; anything else is refused with "This ECN has started changes (working revisions
        attached) and cannot be deleted". Once work exists the record has to survive as evidence
        of it — cancel the change order instead. Deleting is not undoable.
      </P>

      <H2>When something is refused</H2>
      <UL
        items={[
          '409 "ECN … is IN_REVIEW and cannot be modified" — header edits are Draft-only. Reject it back to Draft, or change the item fields instead, which stay editable.',
          '409 "Part … is already on active ECN …" — one active change order per part. Work through the change order that already has it.',
          '409 "Latest revision of … is in review — resolve it first" — finish the revision\'s own review on the part page, then Start change.',
          '409 "Cannot approve: no working revision for: …" — the named parts still need Start change.',
          '409 "Cannot release: child parts without a released revision: …" — release those children first or add them to this change order.',
          '409 "Cannot submit: ECN … is APPROVED (requires DRAFT)" — someone else moved it while your page was open. Reload.',
          '403 "Viewers have read-only access" — a VIEWER can read a change order but not act on it.',
        ]}
      />
      <P>
        A part shown as "Restricted" in the affected items or the impact list is one you have no
        access to. It is deliberately still counted rather than hidden, so the scope of the change
        is never understated to you; ask an <Role>ADMIN</Role> if you need to see it.
      </P>

      <SeeAlso slugs={['change-requests', 'reviews-and-approval-workflows']} />
    </>
  ),
};
