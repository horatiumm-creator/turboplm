import type { HelpArticle } from '../../types';
import { Btn, Field, H2, H3, Note, P, Path, SeeAlso, Term, UL, Warn, Link } from '../../prose';

export const article: HelpArticle = {
  slug: 'lifecycle-and-the-edit-gate',
  title: 'Lifecycle, and why a revision stops being editable',
  group: 'concepts',
  summary:
    'The four states a revision moves through, what each one allows, and the checks that can refuse a release.',
  keywords: [
    'in work',
    'in review',
    'released',
    'obsolete',
    'state',
    'status',
    'submit',
    'approve',
    'reject',
    'read-only',
    'locked',
    'frozen',
    'cannot be modified',
    '409',
    'conflict',
    'wip',
  ],
  appRoutes: ['/parts/:id', '/ecns/:id'],
  body: () => (
    <>
      <P>
        A lifecycle state belongs to a revision, not to a part. One part can hold a Released rev A,
        an Obsolete rev B and an In Work rev C at the same time, and the tag beside the{' '}
        <Field>Revision</Field> selector always refers to the revision you have selected.
      </P>

      <H2>The four states</H2>
      <UL
        items={[
          <>
            <Term word="In Work">the design is being changed.</Term> This is the only state in
            which the eBOM, the process plan and the change note can be edited.
          </>,
          <>
            <Term word="In Review">it has been handed over for a decision.</Term> Editing is
            already closed. The revision either goes forward to Released or back to In Work.
          </>,
          <>
            <Term word="Released">this is the design of record.</Term> It is what other BOMs
            resolve to, what production is built against, and it cannot be edited again.
          </>,
          <>
            <Term word="Obsolete">superseded, and kept.</Term> Nothing is deleted; the revision
            simply stops being the one other BOMs pick up.
          </>,
        ]}
      />
      <P>
        The buttons that move between them sit to the right of the <Field>Revision</Field> selector
        and change with the state: <Btn>Submit for review</Btn> in In Work,{' '}
        <Btn>Approve &amp; release</Btn> and <Btn>Reject</Btn> in In Review,{' '}
        <Btn>Mark obsolete</Btn> once Released. Reject sends the revision back to In Work with
        nothing lost. Changing a Released design means a new revision; the one exception is
        recalling a release that should not have happened, described in{' '}
        <Link to="/help/managing-a-release">Managing a release</Link>.
      </P>
      <P>
        These states describe one revision. Where the part itself is in its life, from prototype
        to retirement, is its stage: see <Link to="/help/part-stages">Part stages</Link>.
      </P>

      <H2>The edit gate</H2>
      <P>
        The moment a revision leaves In Work, everything that describes the design of that version
        becomes read-only:
      </P>
      <UL
        items={[
          'eBOM lines — adding, editing, removing, and the alternates hanging off a line.',
          'The change note on the Overview tab.',
          'The process plan: the plan itself, its operations, and the materials each operation consumes.',
        ]}
      />
      <P>
        Attempting any of them anyway answers "Revision B is RELEASED and cannot be modified",
        quoting the revision and the state it is actually in. Seeing that message usually means the
        page was open while somebody else advanced the revision — reload, and the buttons will be
        gone.
      </P>
      <Note>
        Part-level information is not gated: the part name, description, category, unit of measure,
        unit cost, attributes, documents and the approved manufacturer list stay editable no matter
        what state any revision is in. They describe the part, not one version of its design.
      </Note>

      <H2>What can refuse a release</H2>

      <H3>Child parts without a released revision</H3>
      <P>
        <Btn>Approve &amp; release</Btn> is refused when any component on the revision's eBOM has no
        Released revision of its own: "Cannot release: child parts without a released revision:
        P-10004, P-10007". The message names the offenders, and the same parts carry an amber
        warning triangle in the <Path>Rev</Path> column of the eBOM.
      </P>
      <P>There are two ways out, and which one you want depends on the change:</P>
      <UL
        items={[
          'Release the children first, bottom up, then release the parent.',
          'Put the parent and the children on the same change order. A change order releases every affected revision in one transaction, so a child released in the same batch satisfies the gate.',
        ]}
      />

      <H3>Outstanding signatures</H3>
      <P>
        Where an administrator has configured signature requirements, releasing a revision is also
        refused until they hold valid signatures: "Cannot release: signatures outstanding for:
        APPROVED". With no requirements configured, nothing is gated and this never appears.
      </P>

      <H3>Somebody got there first</H3>
      <P>
        Every transition is written conditionally on the state it expected to find. Two people
        pressing at once produce "Cannot approve: revision B was changed concurrently — reload and
        try again" for the loser, rather than two transitions both appearing to succeed.
      </P>

      <H2>Revisions driven by a change order</H2>
      <P>
        When a revision is the target of an active change order, the part page shows a banner
        reading "This revision is managed by ECN-10021 (In Review) — progress the change through
        the ECN", linking to the change order, and the submit, approve, reject and obsolete buttons
        are hidden.
      </P>
      <P>
        This is not a display trick. The transition is refused underneath too, with "Revision is
        managed by ECN-10021 (IN_REVIEW) — progress the change through the ECN". The change order
        owns the timing: it is what releases every affected revision together, and letting one of
        them be released on its own beforehand would defeat that.
      </P>
      <Warn>
        Editing is a separate question from transitioning. A managed revision that is still In Work
        can have its eBOM and process plan edited normally — that is the work the change order
        exists to carry. Only the lifecycle buttons move to the change order.
      </Warn>

      <H2>Obsolete is not delete</H2>
      <P>
        <Btn>Mark obsolete</Btn> is available on a Released revision and is how a design is
        withdrawn. The revision, its eBOM, its process plan and its release date all stay. Other
        BOMs stop resolving to it, because they prefer the latest Released revision — so obsoleting
        the only released revision of a part will make every parent that uses it fail its own
        release gate until a newer revision is released.
      </P>

      <SeeAlso slugs={['parts-and-revisions', 'electronic-signatures', 'ebom-mbom-and-cbom']} />
    </>
  ),
};
